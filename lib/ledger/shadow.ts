import type { JournalMode, Prisma } from "@/lib/generated/prisma/client";
import { JournalError, periodOf } from "./post";
import { activeEntryFor, reverseJournal } from "./reverse";
import { postRule } from "./rules/post-rule";
import { loaderFor, makeLoadCtx } from "./load";
import { firstOpenDate, isPeriodClosedRow } from "./periods";
import { getSettings } from "@/modules/settings/service";
import type { Fill, LoadCtx, SourceType } from "./source";

// ---------------------------------------------------------------------------
// The one way a business row reaches the journal (books 2d). Services call
// these at the end of their own transaction; the history replay calls the same
// ones. In SHADOW mode the work runs in a savepoint: any failure rolls back to
// it and leaves a JournalFailure row, and the business action still commits.
// A closed period is the exception and always aborts the action.
// ---------------------------------------------------------------------------

export type PostOpts = {
  createdById?: string | null;
  /** The replay forces SHADOW whatever the stored mode is. */
  force?: "SHADOW";
  /** The replay's load context; live posting builds its own. */
  ctx?: LoadCtx;
};

export type PostResult = {
  status: "OFF" | "POSTED" | "EMPTY" | "FAILED";
  entryId?: string;
  fills?: Fill[];
  error?: { code: string; message: string };
};

type Action = "POST" | "REVERSE" | "REPOST";

const SAVEPOINT = "journal_post";

export function isPeriodClosed(e: unknown): boolean {
  if (e instanceof JournalError && e.code === "PERIOD_CLOSED") return true;
  return e instanceof Error && /JOURNAL_PERIOD_CLOSED/.test(e.message);
}

/**
 * An edit that moves a document's date into a closed month is refused, just as
 * a new document dated there is (books 3c, I2). Call it before writing the row.
 * Keeping the date (or a date in the same month) is a correction of an older
 * document and passes: its repost lands in the first open month. With the
 * journal OFF nothing posts, so nothing is refused, as for a new document.
 */
export async function refuseDateIntoClosedMonth(tx: Prisma.TransactionClient, from: Date, to: Date): Promise<void> {
  if ((await modeOf(tx)) === "OFF") return;
  const { timezone } = await getSettings();
  const target = periodOf(to, timezone);
  if (target === periodOf(from, timezone)) return;
  if (await isPeriodClosedRow(tx, target)) throw new JournalError("PERIOD_CLOSED", `${target} is closed`);
}

async function modeOf(tx: Prisma.TransactionClient): Promise<JournalMode> {
  const s = await tx.appSettings.findUnique({ where: { id: "app" }, select: { journalMode: true } });
  return s?.journalMode ?? "OFF";
}

function describe(e: unknown): { code: string; message: string } {
  const code =
    e && typeof e === "object" && "code" in e && typeof (e as { code: unknown }).code === "string"
      ? (e as { code: string }).code
      : "ERROR";
  const message = e instanceof Error ? e.message : String(e);
  return { code, message: message.slice(0, 500) };
}

async function resolveFailures(tx: Prisma.TransactionClient, sourceType: string, sourceId: string, entryId: string) {
  await tx.journalFailure.updateMany({
    where: { sourceType, sourceId, resolvedAt: null },
    data: { resolvedAt: new Date(), resolvedById: entryId },
  });
}

async function guarded(
  tx: Prisma.TransactionClient,
  sourceType: SourceType,
  sourceId: string,
  action: Action,
  opts: PostOpts,
  work: () => Promise<PostResult>,
): Promise<PostResult> {
  const mode = opts.force ?? (await modeOf(tx));
  if (mode === "OFF") return { status: "OFF" };

  if (mode === "LIVE") {
    const r = await work();
    if (r.status === "POSTED" && r.entryId) await resolveFailures(tx, sourceType, sourceId, r.entryId);
    return r;
  }

  await tx.$executeRawUnsafe(`SAVEPOINT ${SAVEPOINT}`);
  try {
    const r = await work();
    await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${SAVEPOINT}`);
    if (r.status === "POSTED" && r.entryId) await resolveFailures(tx, sourceType, sourceId, r.entryId);
    return r;
  } catch (e) {
    if (isPeriodClosed(e)) throw e;
    await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${SAVEPOINT}`);
    await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${SAVEPOINT}`);
    const error = describe(e);
    await tx.journalFailure.create({ data: { sourceType, sourceId, action, ...error } });
    return { status: "FAILED", error };
  }
}

/**
 * Books 3c, Decision 6: a repost (a rate correction or an edit) and a late
 * discount are dated the first open day when their own date falls in a closed
 * month. A plain post of any other source keeps its date, so a new document in
 * a closed month is refused.
 */
async function post(
  tx: Prisma.TransactionClient,
  sourceType: SourceType,
  sourceId: string,
  action: Action,
  opts: PostOpts,
): Promise<PostResult> {
  const loader = loaderFor(sourceType);
  if (!loader) throw new Error(`NO_LOADER ${sourceType}`);
  const { entry, fills } = await loader(tx, sourceId, opts.ctx ?? makeLoadCtx(tx));
  if (entry.lines.length === 0) return { status: "EMPTY", fills };
  const movable = action === "REPOST" || sourceType === "INVOICE_DISCOUNT";
  const date = movable ? await firstOpenDate(tx, entry.date) : entry.date;
  const posted = await postRule(tx, { ...entry, date }, { createdById: opts.createdById });
  return { status: "POSTED", entryId: posted.id, fills };
}

async function unpost(
  tx: Prisma.TransactionClient,
  sourceType: SourceType,
  sourceId: string,
  args: { date: Date; reason: string } & PostOpts,
): Promise<PostResult> {
  const active = await activeEntryFor(tx, sourceType, sourceId);
  if (!active) return { status: "EMPTY" };
  // Every undo path lands here; a reversal never goes into a closed month (Decision 6).
  const date = await firstOpenDate(tx, args.date);
  const r = await reverseJournal(tx, { entryId: active, date, reason: args.reason, createdById: args.createdById });
  return { status: "POSTED", entryId: r.id };
}

/** Loads the source's rows, runs its rule and posts the entry. */
export function postSource(
  tx: Prisma.TransactionClient,
  sourceType: SourceType,
  sourceId: string,
  opts: PostOpts = {},
): Promise<PostResult> {
  return guarded(tx, sourceType, sourceId, "POST", opts, () => post(tx, sourceType, sourceId, "POST", opts));
}

/** Reverses the source's active entry, if it has one. */
export function unpostSource(
  tx: Prisma.TransactionClient,
  sourceType: SourceType,
  sourceId: string,
  args: { date: Date; reason: string } & PostOpts,
): Promise<PostResult> {
  return guarded(tx, sourceType, sourceId, "REVERSE", args, () => unpost(tx, sourceType, sourceId, args));
}

/** Reverses the source's active entry, then posts it again from its rows as they now stand. */
export function repostSource(
  tx: Prisma.TransactionClient,
  sourceType: SourceType,
  sourceId: string,
  args: { date: Date; reason: string } & PostOpts,
): Promise<PostResult> {
  return guarded(tx, sourceType, sourceId, "REPOST", args, async () => {
    await unpost(tx, sourceType, sourceId, args);
    return post(tx, sourceType, sourceId, "REPOST", args);
  });
}

/**
 * Reposts a source only if it already has an active entry, keeping that
 * entry's date (books 2d, Decision 11: rate corrections). A source never
 * posted (a draft, or written while the mode was OFF) is left alone.
 */
export async function repostIfPosted(
  tx: Prisma.TransactionClient,
  sourceType: SourceType,
  sourceId: string,
  args: { reason: string } & PostOpts,
): Promise<PostResult | null> {
  const active = await activeEntryFor(tx, sourceType, sourceId);
  if (!active) return null;
  const { date } = await tx.journalEntry.findUniqueOrThrow({ where: { id: active }, select: { date: true } });
  return repostSource(tx, sourceType, sourceId, { ...args, date });
}
