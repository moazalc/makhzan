import "server-only";
import { z } from "zod";
import type { Prisma } from "@/lib/generated/prisma/client";
import { command } from "@/lib/command";
import { prisma } from "@/lib/prisma";
import { enforce, ForbiddenError } from "@/lib/rbac/enforce";
import { currentPeriod, latestClosedPeriod, nextPeriod, prevPeriod } from "@/lib/ledger/periods";
import { computeRevaluation, postRevaluation, type RevaluationLine } from "@/lib/ledger/revaluation";
import { JOURNAL_CHECKS } from "@/lib/reconcile/journal";
import { runChecks } from "@/lib/reconcile/run";
import { getSettings } from "@/modules/settings/service";
import { BooksError, type BooksErrorCode } from "./accounts";

// ---------------------------------------------------------------------------
// Closing and reopening accounting months (books 3c, Decisions 1, 3, 4, 11).
// One checklist function serves the review screen and the real close, so the
// two can never disagree: the close runs it inside its own transaction and
// throws the first failing item's code, in the order of Decision 3.
// ---------------------------------------------------------------------------

/** One checklist item. `code` is what a close refuses with when it fails, for the screen to translate. */
export type CheckItem = {
  key: "mode" | "ended" | "order" | "failures" | "checks" | "rates";
  ok: boolean;
  code?: BooksErrorCode;
  detail?: string;
};

type Revaluation = Awaited<ReturnType<typeof computeRevaluation>>;

/** Who a revaluation line is about, for the review screen: the party, else the employee, else the bank account. */
export type RevaluationTag = { kind: "counterparty" | "employee" | "bankAccount"; id: string; name: string; nameEn: string | null };
export type ReviewLine = RevaluationLine & { tag: RevaluationTag | null };
export type ReviewRevaluation = Omit<Revaluation, "lines"> & { lines: ReviewLine[] };

const periodSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, { message: "INVALID_PERIOD" });
/** The journal checks and the revaluation read a lot; the review and the close both get this long. */
const CLOSE_TX_TIMEOUT = 60_000;

const reopenSchema = z.object({ reason: z.string().trim().min(1, { message: "REQUIRED" }) });

/** The smallest JournalEntry.period, or null for an empty journal. */
async function firstJournalPeriod(db: Prisma.TransactionClient | typeof prisma): Promise<string | null> {
  const first = await db.journalEntry.findFirst({ orderBy: { period: "asc" }, select: { period: true } });
  return first?.period ?? null;
}

/**
 * Decision 3 (a)-(g), every item evaluated. Each item carries the code a close
 * refuses with. (c) "already closed" and (d) "an earlier month is open" share
 * the "order" item, which keeps the throw order a..g.
 */
async function evaluateClose(
  tx: Prisma.TransactionClient,
  period: string,
): Promise<{ items: (CheckItem & { code: BooksErrorCode })[]; revaluation: Revaluation }> {
  const { timezone } = await getSettings();
  const items: (CheckItem & { code: BooksErrorCode })[] = [];

  // (a) The journal is on.
  const settings = await tx.appSettings.findUnique({ where: { id: "app" }, select: { journalMode: true } });
  const mode = settings?.journalMode ?? "OFF";
  items.push({ key: "mode", code: "JOURNAL_OFF", ok: mode !== "OFF", ...(mode === "OFF" ? { detail: mode } : {}) });

  // (b) The month has ended.
  const now = currentPeriod(new Date(), timezone);
  const ended = period < now;
  items.push({ key: "ended", code: "PERIOD_NOT_ENDED", ok: ended, ...(ended ? {} : { detail: now }) });

  // (c) Not already closed, then (d) every earlier journal month closed. A
  // month counts as closed when it is the latest closed month or before it,
  // with or without its own row (the same rule postJournal refuses by).
  const latest = await latestClosedPeriod(tx);
  if (latest !== null && period <= latest) {
    items.push({ key: "order", code: "ALREADY_CLOSED", ok: false, detail: "already closed" });
  } else {
    const first = (await firstJournalPeriod(tx)) ?? period;
    const open: string[] = [];
    for (let p = first; p < period; p = nextPeriod(p)) if (latest === null || p > latest) open.push(p);
    items.push({ key: "order", code: "EARLIER_OPEN", ok: open.length === 0, ...(open.length ? { detail: open.join(", ") } : {}) });
  }

  // (e) No unresolved journal failure, of any date.
  const failures = await tx.journalFailure.count({ where: { resolvedAt: null } });
  items.push({ key: "failures", code: "OPEN_FAILURES", ok: failures === 0, ...(failures ? { detail: String(failures) } : {}) });

  // (f) The journal checks, run live.
  const failed = (await runChecks(tx, JOURNAL_CHECKS)).filter((c) => !c.ok);
  items.push({
    key: "checks",
    code: "CHECKS_FAILED",
    ok: failed.length === 0,
    ...(failed.length ? { detail: failed.map((c) => `${c.title} (${c.failures.length})`).join("; ") } : {}),
  });

  // (g) A rate at month end for every currency the revaluation needs. The same
  // computation postRevaluation refuses on, so the two cannot disagree.
  const revaluation = await computeRevaluation(tx, period);
  const missing = revaluation.missingRates;
  items.push({ key: "rates", code: "NO_RATE", ok: missing.length === 0, ...(missing.length ? { detail: missing.join(", ") } : {}) });

  return { items, revaluation };
}

/** The names behind the lines' tags, looked up once per kind. */
async function tagLines(lines: RevaluationLine[]): Promise<ReviewLine[]> {
  const ids = (pick: (l: RevaluationLine) => string | null) => [...new Set(lines.map(pick).filter((v): v is string => !!v))];
  const [parties, employees, banks] = await Promise.all([
    prisma.thirdParty.findMany({ where: { id: { in: ids((l) => l.counterpartyId) } }, select: { id: true, name: true } }),
    prisma.employee.findMany({ where: { id: { in: ids((l) => l.employeeId) } }, select: { id: true, name: true, nameEn: true } }),
    prisma.bankAccount.findMany({ where: { id: { in: ids((l) => l.bankAccountId) } }, select: { id: true, name: true, nameEn: true } }),
  ]);
  const party = new Map(parties.map((r) => [r.id, r]));
  const employee = new Map(employees.map((r) => [r.id, r]));
  const bank = new Map(banks.map((r) => [r.id, r]));
  return lines.map((l) => {
    let tag: RevaluationTag | null = null;
    const p = l.counterpartyId ? party.get(l.counterpartyId) : undefined;
    const e = l.employeeId ? employee.get(l.employeeId) : undefined;
    const b = l.bankAccountId ? bank.get(l.bankAccountId) : undefined;
    if (p) tag = { kind: "counterparty", id: p.id, name: p.name, nameEn: null };
    else if (e) tag = { kind: "employee", id: e.id, name: e.name, nameEn: e.nameEn };
    else if (b) tag = { kind: "bankAccount", id: b.id, name: b.name, nameEn: b.nameEn };
    return { ...l, tag };
  });
}

/** What closing `period` would check and post. Writes nothing. */
export async function reviewClose(period: string): Promise<{ checks: CheckItem[]; revaluation: ReviewRevaluation }> {
  await enforce("books:read");
  const p = periodSchema.parse(period);
  const { items, revaluation } = await prisma.$transaction((tx) => evaluateClose(tx, p), { timeout: CLOSE_TX_TIMEOUT });
  return {
    checks: items.map(({ key, ok, code, detail }) => ({ key, ok, ...(ok ? {} : { code }), ...(detail ? { detail } : {}) })),
    revaluation: { ...revaluation, lines: await tagLines(revaluation.lines) },
  };
}

const closeCmd = command({
  permission: "books:close",
  audit: { action: "accounting-period.close", entityType: "AccountingPeriod" },
  txOptions: { timeout: CLOSE_TX_TIMEOUT },
  async handler(ctx, period: string) {
    const { tx } = ctx;
    // One close at a time: two closes racing could both see "earlier closed".
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('period-close'))`;

    const { items } = await evaluateClose(tx, period);
    const failing = items.find((i) => !i.ok);
    if (failing) throw new BooksError(failing.code, failing.detail);

    const posted = await postRevaluation(tx, period, ctx.user.id);
    const closedAt = new Date();
    await tx.accountingPeriod.upsert({
      where: { period },
      create: { period, closedAt, closedById: ctx.user.id },
      update: { closedAt, closedById: ctx.user.id },
    });
    ctx.audit({
      entityId: period,
      entityRef: period,
      after: { closedAt, revaluationEntryId: posted?.entryId ?? null, reversalId: posted?.reversalId ?? null },
    });
    return { revaluationEntryId: posted?.entryId ?? null };
  },
});

/** Closes `period`: every check must pass; posts its revaluation and freezes the month. */
export async function closePeriod(period: string): Promise<{ revaluationEntryId: string | null }> {
  return closeCmd(periodSchema.parse(period));
}

const reopenCmd = command({
  permission: "books:close",
  audit: { action: "accounting-period.reopen", entityType: "AccountingPeriod" },
  async handler(ctx, input: { period: string; reason: string }) {
    const { tx } = ctx;
    if (!ctx.user.isSuperAdmin) throw new ForbiddenError("books:close");
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('period-close'))`;

    const row = await tx.accountingPeriod.findUnique({ where: { period: input.period } });
    if (!row?.closedAt) throw new BooksError("NOT_CLOSED");
    const later = await tx.accountingPeriod.count({ where: { period: { gt: input.period }, closedAt: { not: null } } });
    if (later > 0) throw new BooksError("NOT_LATEST_CLOSED");

    await tx.accountingPeriod.update({ where: { period: input.period }, data: { closedAt: null, closedById: null } });
    ctx.audit({
      entityId: input.period,
      entityRef: input.period,
      before: { closedAt: row.closedAt, closedById: row.closedById },
      after: { closedAt: null },
      meta: { reason: input.reason },
    });
  },
});

/** Reopens the latest closed month. Super admin only, with a reason. */
export async function reopenPeriod(period: string, input: { reason: string }): Promise<void> {
  const p = periodSchema.parse(period);
  const { reason } = reopenSchema.parse(input);
  await reopenCmd({ period: p, reason });
}

export type PeriodRow = {
  period: string;
  /** Closed by the rule postJournal uses: the latest closed month or any month before it. */
  closed: boolean;
  closedAt: Date | null;
  closedBy: string | null;
  revaluationEntry: { id: string; number: string } | null;
  canClose: boolean;
  canReopen: boolean;
};

/**
 * One row per month from the first journal period to the previous month.
 * canClose marks the earliest open month, canReopen the latest closed one;
 * whether the viewer may act on them is the page's call.
 */
export async function listPeriods(): Promise<PeriodRow[]> {
  await enforce("books:read");
  const first = await firstJournalPeriod(prisma);
  if (!first) return [];
  const { timezone } = await getSettings();
  const last = prevPeriod(currentPeriod(new Date(), timezone));
  if (first > last) return [];

  const [rows, revaluations, latest] = await Promise.all([
    prisma.accountingPeriod.findMany({
      where: { period: { gte: first, lte: last } },
      select: { period: true, closedAt: true, closedBy: { select: { name: true } } },
    }),
    prisma.journalEntry.findMany({
      where: { kind: "REVALUATION", sourceType: "REVALUATION", sourceId: { gte: first, lte: last } },
      orderBy: { createdAt: "asc" },
      select: { id: true, number: true, sourceId: true },
    }),
    latestClosedPeriod(prisma),
  ]);
  const byPeriod = new Map(rows.map((r) => [r.period, r]));
  // Ascending, so the most recent entry per month wins.
  const revalBy = new Map(revaluations.map((e) => [e.sourceId, { id: e.id, number: e.number }]));

  const out: PeriodRow[] = [];
  for (let p = first; p <= last; p = nextPeriod(p)) {
    const row = byPeriod.get(p);
    const closedAt = row?.closedAt ?? null;
    out.push({
      period: p,
      closed: latest !== null && p <= latest,
      closedAt,
      closedBy: closedAt ? (row?.closedBy?.name ?? null) : null,
      revaluationEntry: revalBy.get(p) ?? null,
      canClose: false,
      canReopen: false,
    });
  }
  const earliestOpen = out.find((r) => !r.closed);
  if (earliestOpen) earliestOpen.canClose = true;
  // Only a month with its own closed row can be reopened: the latest one.
  const latestClosed = out.find((r) => r.period === latest);
  if (latestClosed) latestClosed.canReopen = true;
  return out;
}
