import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { offset, type ListParams } from "@/lib/list-params";
import { enforce } from "@/lib/rbac/enforce";
import { command, type CommandCtx } from "@/lib/command";
import { diff } from "@/lib/audit";
import type { ThirdPartyInput } from "./schema";
import {
  ARABIC_DIGITS_FROM,
  ARABIC_DIGITS_TO,
  MIN_PHONE_DIGITS,
  contains,
  phoneSearchTerms,
  searchWhere,
} from "@/lib/search";
import { matchedKinds, type DupeKind } from "@/lib/dupe-keys";
import { partyDupeKeys } from "./dedupe";
import { netByCurrency } from "./net";
import { getSettings } from "@/modules/settings/service";

export class ThirdPartyError extends Error {
  constructor(
    public readonly code:
      | "WALK_IN_IMMUTABLE" // the counter's customer is not an editable account
      | "WALK_IN_PERMANENT", // …nor an archivable one
  ) {
    super(code);
    this.name = "ThirdPartyError";
  }
}

// Columns the list may be sorted by (see the sort allowlist contract in §8).
export const THIRD_PARTY_SORTABLE = ["code", "name", "city", "createdAt"] as const;

/** The fixed code the counter's customer is created under. */
const WALK_IN_CODE = "C0000";

/**
 * The one party every counter sale is booked against, created on first use.
 *
 * Get-or-create rather than seed-and-hope: a database restored from a dump
 * predating this feature, or one where the seed was never run, must still be
 * able to take money over the counter. The unique index makes the race safe —
 * a concurrent create loses and re-reads.
 *
 * `C0000` sits below every generated code (`nextCode` starts at T0001), so it
 * never collides with a real party however many are created.
 */
export async function ensureWalkInParty() {
  const existing = await prisma.thirdParty.findFirst({ where: { isWalkIn: true } });
  if (existing) return existing;
  try {
    return await prisma.thirdParty.create({
      data: {
        code: WALK_IN_CODE,
        kind: "COMPANY",
        name: "زبون نقدي",
        displayName: "Cash customer",
        isCustomer: true,
        isWalkIn: true,
      },
    });
  } catch {
    // Lost the race, or the code is taken by an older row: whichever it was,
    // the row now exists and is the one to use.
    return prisma.thirdParty.findFirstOrThrow({ where: { isWalkIn: true } });
  }
}

export type ThirdPartyTypeFilter = "customer" | "vendor" | undefined;
export type ThirdPartyStatusFilter = "active" | "archived";

export type ListThirdPartiesParams = ListParams & {
  type?: ThirdPartyTypeFilter;
  status?: ThirdPartyStatusFilter;
  /** A chip on the list — see `thirdPartyViewWhere`. Narrows on top of `type`. */
  view?: ThirdPartyView;
};

/**
 * The address book's chips (2026-09-22 redesign): who owes us, who we owe, and
 * who is LATE paying us — the dashboard's rule for late, unpaid past its due
 * date by more than the grace period.
 */
export const THIRD_PARTY_VIEWS = ["owesUs", "weOwe", "late"] as const;
export type ThirdPartyView = (typeof THIRD_PARTY_VIEWS)[number];

const DAY_MS = 86_400_000;

async function lateCutoff() {
  const settings = await getSettings();
  return new Date(Date.now() - settings.overdueInvoiceAlertDays * DAY_MS);
}

const lateSaleInvoice = (cutoff: Date): Prisma.InvoiceWhereInput => ({
  direction: "SALE",
  type: "INVOICE",
  status: { in: ["VALIDATED", "PARTIALLY_PAID"] },
  dueDate: { lt: cutoff },
});

async function thirdPartyViewWhere(view: ThirdPartyView): Promise<Prisma.ThirdPartyWhereInput> {
  switch (view) {
    case "owesUs":
      return { creditBalances: { some: { direction: "RECEIVABLE", balance: { gt: 0 } } } };
    case "weOwe":
      return { creditBalances: { some: { direction: "PAYABLE", balance: { gt: 0 } } } };
    case "late":
      return { invoices: { some: lateSaleInvoice(await lateCutoff()) } };
  }
}

function baseWhere(params: Pick<ListThirdPartiesParams, "type" | "status">): Prisma.ThirdPartyWhereInput {
  return {
    status: params.status === "archived" ? "ARCHIVED" : "ACTIVE",
    isWalkIn: false,
    ...(params.type === "customer" && { isCustomer: true }),
    ...(params.type === "vendor" && { isVendor: true }),
  };
}

/** How many parties each chip would show, within the role and status chosen. */
export async function countThirdPartyViews(
  params: Pick<ListThirdPartiesParams, "type" | "status">,
): Promise<Record<ThirdPartyView, number>> {
  await enforce("third-parties:read");
  const base = baseWhere(params);
  const counts = await Promise.all(
    THIRD_PARTY_VIEWS.map(async (v) => prisma.thirdParty.count({ where: { ...base, ...(await thirdPartyViewWhere(v)) } })),
  );
  return Object.fromEntries(THIRD_PARTY_VIEWS.map((v, i) => [v, counts[i]])) as Record<ThirdPartyView, number>;
}

export type PartyFigures = {
  /** Open balances per currency — what they owe us, and what we owe them. */
  receivable: { currency: string; balance: string }[];
  payable: { currency: string; balance: string }[];
  /** Their sale invoices past due beyond the grace period. */
  late: { count: number; oldestDue: Date } | null;
  /** The last invoice either way, validated or later. */
  lastInvoiceAt: Date | null;
};

/**
 * The money beside each row of the address book, for the rows on screen.
 * Balances are credit-ledger data and late/last are invoice data, each behind
 * its own grant — the caller says which it may read, and gets empty figures for
 * the rest rather than a refusal.
 */
export async function listPartyFigures(
  ids: string[],
  access: { balances: boolean; invoices: boolean },
): Promise<Map<string, PartyFigures>> {
  await enforce("third-parties:read");
  const out = new Map<string, PartyFigures>(
    ids.map((id) => [id, { receivable: [], payable: [], late: null, lastInvoiceAt: null }]),
  );
  if (ids.length === 0) return out;

  const [balances, late, last] = await Promise.all([
    access.balances
      ? prisma.creditBalance.findMany({
          where: { counterpartyId: { in: ids }, balance: { gt: 0 } },
          select: { counterpartyId: true, currency: true, direction: true, balance: true },
          orderBy: { currency: "asc" },
        })
      : [],
    access.invoices
      ? prisma.invoice.groupBy({
          by: ["customerId"],
          where: { customerId: { in: ids }, ...lateSaleInvoice(await lateCutoff()) },
          _count: { _all: true },
          _min: { dueDate: true },
        })
      : [],
    access.invoices
      ? prisma.invoice.groupBy({
          by: ["customerId"],
          where: { customerId: { in: ids }, status: { notIn: ["DRAFT", "CANCELLED"] } },
          _max: { date: true },
        })
      : [],
  ]);

  // The COMBINED statement layout states one position per currency, and the
  // list beside it must agree with it.
  const combined = (await getSettings()).statementLayout === "COMBINED";
  const byParty = new Map<string, typeof balances>();
  for (const b of balances) byParty.set(b.counterpartyId, [...(byParty.get(b.counterpartyId) ?? []), b]);
  const shown = combined
    ? [...byParty].flatMap(([counterpartyId, rows]) =>
        netByCurrency(rows).map((net) => ({ ...net, counterpartyId })),
      )
    : balances;

  for (const b of shown) {
    const row = out.get(b.counterpartyId)!;
    (b.direction === "RECEIVABLE" ? row.receivable : row.payable).push({
      currency: b.currency,
      balance: b.balance.toString(),
    });
  }
  for (const l of late) {
    if (l._min.dueDate) out.get(l.customerId)!.late = { count: l._count._all, oldestDue: l._min.dueDate };
  }
  for (const l of last) out.get(l.customerId)!.lastInvoiceAt = l._max.date;
  return out;
}

// The authoritative read/write path. Business logic + RBAC live here; queries,
// actions and pages are thin wrappers over it. Each function starts with
// `enforce("third-parties:<action>")` so access can't be bypassed.

/**
 * Which parties each number-shaped search word matches, by phone or mobile,
 * ignoring how either side writes the number. The normalisation rule itself
 * lives in lib/search.ts, shared with the invoice list.
 *
 * Done as its own query rather than folded into the Prisma `where` because the
 * comparison happens on a normalised form of the column that only the database
 * can compute — `contains` matches the stored characters, and the stored
 * characters are exactly what differs between one clerk and the next.
 */
export async function matchPartiesByDigits(q: string | undefined): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>();
  const terms = phoneSearchTerms(q);
  if (terms.length === 0) return result;

  await Promise.all(
    terms.map(async ({ term, digits }) => {
      const rows = await prisma.$queryRaw<{ id: string }[]>`
        SELECT DISTINCT t.id
        FROM "ThirdParty" t,
        LATERAL (VALUES (t.phone), (t.mobile)) AS n(raw),
        LATERAL (
          -- '[^0-9]' rather than '\D': this is a tagged template, and a lone
          -- backslash does not survive one.
          SELECT regexp_replace(
            regexp_replace(
              -- Fold Arabic-Indic digits BEFORE stripping: '[^0-9]' would
              -- delete them, and a number typed on an Arabic keyboard would
              -- normalise to '' and be dropped by the d <> '' guard below.
              translate(COALESCE(n.raw, ''), ${ARABIC_DIGITS_FROM}, ${ARABIC_DIGITS_TO}),
              '[^0-9]', '', 'g'
            ), '^0+', ''
          ) AS d
        ) AS norm
        WHERE norm.d <> ''
          AND (
            -- What was typed is in the number as stored…
            norm.d LIKE '%' || ${digits} || '%'
            -- …or the number as stored is the tail of what was typed, which is
            -- the case where the party was saved locally and searched for with
            -- a country code in front.
            OR (length(norm.d) >= ${MIN_PHONE_DIGITS} AND ${digits} LIKE '%' || norm.d)
          )
      `;
      result.set(
        term,
        rows.map((r) => r.id),
      );
    }),
  );
  return result;
}

export async function listThirdParties(params: ListThirdPartiesParams) {
  await enforce("third-parties:read");
  // `isWalkIn: false`: the counter's customer is a bucket, not a relationship.
  // It has no address to keep, no balance to read and nothing to open its
  // detail page for, and sitting at the top of the address book it would only
  // ever be clicked by mistake. Its sales are found through the invoice list.
  const where: Prisma.ThirdPartyWhereInput = baseWhere(params);
  if (params.view) Object.assign(where, await thirdPartyViewWhere(params.view));

  // Phone numbers are free text, so the same mobile lives in the database as
  // "0912345678", "091-234 5678" and "+218 91 234 5678" depending on who typed
  // it. A substring match finds a number only when the searcher happens to
  // punctuate it the way the clerk did, which is why "search by phone" felt
  // broken even though the column was already in the OR list below. This
  // resolves the digits of the query against the digits of the stored numbers,
  // ignoring every separator on both sides.
  const digitMatches = await matchPartiesByDigits(params.q);

  const search = searchWhere(params.q, (t) => [
    { name: contains(t) },
    { displayName: contains(t) },
    { firstName: contains(t) },
    { lastName: contains(t) },
    { code: contains(t) },
    { email: contains(t) },
    { phone: contains(t) },
    { mobile: contains(t) },
    { website: contains(t) },
    { city: contains(t) },
    ...(digitMatches.get(t)?.length ? [{ id: { in: digitMatches.get(t)! } }] : []),
  ]);
  if (search) where.AND = search.AND;

  const orderBy: Prisma.ThirdPartyOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { createdAt: "desc" };

  const [rows, total] = await Promise.all([
    prisma.thirdParty.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
    }),
    prisma.thirdParty.count({ where }),
  ]);

  return { rows, total };
}

export async function getThirdParty(id: string) {
  await enforce("third-parties:read");
  return prisma.thirdParty.findUnique({ where: { id } });
}

// Summary counts for the dashboard.
export async function getThirdPartyStats() {
  await enforce("third-parties:read");
  const [total, customers, vendors, archived] = await Promise.all([
    prisma.thirdParty.count({ where: { status: "ACTIVE" } }),
    prisma.thirdParty.count({ where: { status: "ACTIVE", isCustomer: true } }),
    prisma.thirdParty.count({ where: { status: "ACTIVE", isVendor: true } }),
    prisma.thirdParty.count({ where: { status: "ARCHIVED" } }),
  ]);
  return { total, customers, vendors, archived };
}

export async function getRecentThirdParties(take = 5) {
  await enforce("third-parties:read");
  return prisma.thirdParty.findMany({
    where: { status: "ACTIVE" },
    orderBy: { createdAt: "desc" },
    take,
  });
}

// ---------------------------------------------------------------------------
// Mutations. This module is the reference implementation of the command
// envelope (lib/command.ts, spec §3.6): permission → transaction → handler →
// audit row in the same transaction → post-commit events.
//
// Each command is paired with a thin shim keeping the original signature, so
// actions.ts and every existing caller are unchanged. `command()` takes exactly
// one input value, which is the only reason the shims exist; they cost a line
// and they keep the migration diff inside this file.
// ---------------------------------------------------------------------------

const createThirdPartyCmd = command({
  permission: "third-parties:create",
  audit: { action: "third-party.create", entityType: "ThirdParty" },
  async handler(
    ctx,
    { input, duplicateOverride }: { input: ThirdPartyInput; duplicateOverride: string[] },
  ) {
    const code = await nextCode(ctx.tx);
    const created = await ctx.tx.thirdParty.create({
      data: { code, ...toData(input) },
    });

    // Recorded ONLY when there was something to override. An ordinary create
    // carries no marker, so "show me the parties somebody knowingly created a
    // second copy of" is a query rather than a reading exercise.
    if (duplicateOverride.length > 0) {
      ctx.audit({ meta: { duplicateOverride } });
    }

    // A creation has no pre-image; recording the row as `after` gives the
    // Activity tab something to show for "created" instead of an empty diff.
    ctx.audit({
      entityId: created.id,
      entityRef: created.code,
      after: created,
    });
    ctx.emit({
      type: "third-party.created",
      entityType: "ThirdParty",
      entityId: created.id,
      entityRef: created.code,
    });
    return created;
  },
});

/**
 * @param duplicateOverride ids of the parties that matched and were knowingly
 * ignored. Empty for an ordinary create; the action fills it in after the
 * person has seen the warning (see `createThirdPartyAction`).
 */
export function createThirdParty(input: ThirdPartyInput, duplicateOverride: string[] = []) {
  return createThirdPartyCmd({ input, duplicateOverride });
}

const updateThirdPartyCmd = command({
  permission: "third-parties:update",
  audit: { action: "third-party.update", entityType: "ThirdParty" },
  async handler(ctx, { id, input }: { id: string; input: ThirdPartyInput }) {
    const before = await ctx.tx.thirdParty.findUniqueOrThrow({ where: { id } });
    // Editing it is the quiet way to break the counter: clear `isCustomer` and
    // every sale stops finding a party to book against, with no error anybody
    // could connect back to this form.
    if (before.isWalkIn) throw new ThirdPartyError("WALK_IN_IMMUTABLE");
    const after = await ctx.tx.thirdParty.update({
      where: { id },
      data: toData(input),
    });

    // `diff` returns null when the form was saved unchanged — the audit row
    // still records that someone saved, with no before/after noise.
    ctx.audit({ entityId: id, entityRef: after.code, ...(diff(before, after) ?? {}) });
    ctx.emit({
      type: "third-party.updated",
      entityType: "ThirdParty",
      entityId: id,
      entityRef: after.code,
    });
    return after;
  },
});

export function updateThirdParty(id: string, input: ThirdPartyInput) {
  return updateThirdPartyCmd({ id, input });
}

// Archive and restore are the same write with a different target status, but
// they stay two commands: they are two different things to a reader of the
// audit log, and collapsing them would make "who archived this customer"
// unanswerable without opening the diff.
const archiveThirdPartyCmd = command({
  permission: "third-parties:archive",
  audit: { action: "third-party.archive", entityType: "ThirdParty" },
  handler: (ctx, id: string) => setStatus(ctx, id, "ARCHIVED", "third-party.archived"),
});

export function archiveThirdParty(id: string) {
  return archiveThirdPartyCmd(id);
}

const restoreThirdPartyCmd = command({
  permission: "third-parties:archive",
  audit: { action: "third-party.restore", entityType: "ThirdParty" },
  handler: (ctx, id: string) => setStatus(ctx, id, "ACTIVE", "third-party.restored"),
});

export function restoreThirdParty(id: string) {
  return restoreThirdPartyCmd(id);
}

// Shared by the two commands above. Extracted as a plain function taking `ctx`
// rather than having one command call the other: a command inside a command
// would open a nested transaction (lib/command.ts).
async function setStatus(
  ctx: CommandCtx,
  id: string,
  status: "ACTIVE" | "ARCHIVED",
  event: string,
) {
  const before = await ctx.tx.thirdParty.findUniqueOrThrow({
    where: { id },
    select: { status: true, isWalkIn: true },
  });
  // Archiving the counter's customer takes the counter offline. It is not a
  // party anyone has a relationship with, so there is nothing to archive.
  if (before.isWalkIn) throw new ThirdPartyError("WALK_IN_PERMANENT");
  const after = await ctx.tx.thirdParty.update({ where: { id }, data: { status } });

  ctx.audit({
    entityId: id,
    entityRef: after.code,
    before: { status: before.status },
    after: { status: after.status },
  });
  ctx.emit({ type: event, entityType: "ThirdParty", entityId: id, entityRef: after.code });
  return after;
}

// Maps validated input to the persisted row. `name` is derived from the person's
// name for individuals; undefined optionals become explicit null so edits clear.
// --- Duplicate detection ----------------------------------------------------

/** How many matches a warning shows. A list longer than this is not a warning. */
const DUPLICATE_LIMIT = 5;

export type PartyDuplicate = {
  id: string;
  code: string;
  name: string;
  status: "ACTIVE" | "ARCHIVED";
  /** Which kinds of field matched, so the warning can say why. */
  matchedOn: DupeKind[];
};

/**
 * Parties that look like the one being created. ADVISORY — nothing here
 * refuses a write, and the caller is free to ignore the answer (see
 * `createThirdPartyAction`). Two real customers can share a name, and a check
 * that blocked would be wrong more often than the duplicates it caught.
 *
 * Archived parties are included on purpose: re-creating a customer somebody
 * archived splits their receivable across two accounts, and the fix is to
 * restore the old row — which nobody can choose without being told it exists.
 *
 * No `enforce` here. It runs as part of a create the caller is already
 * permitted to make, and requiring `third-parties:read` on top would turn a
 * warning into a hard failure for a create-only role.
 */
export async function findPartyDuplicates(
  input: ThirdPartyInput,
): Promise<PartyDuplicate[]> {
  const keys = partyDupeKeys({
    name: partyNameOf(input),
    phone: input.phone,
    mobile: input.mobile,
    email: input.email,
  });
  // Nothing identifying was submitted. Postgres `&&` against an empty array
  // matches no rows, so this is an optimization rather than a correctness
  // guard — it saves a query that could only ever return nothing.
  if (keys.length === 0) return [];

  const rows = await prisma.thirdParty.findMany({
    // The counter's customer is hidden from the address book everywhere else;
    // offering it here would invite someone to merge it into a real account.
    where: { isWalkIn: false, dupeKeys: { hasSome: keys } },
    select: { id: true, code: true, name: true, status: true, dupeKeys: true },
    orderBy: { createdAt: "asc" },
    take: DUPLICATE_LIMIT,
  });

  const submitted = new Set(keys);
  return rows.map((row) => ({
    id: row.id,
    code: row.code,
    name: row.name,
    status: row.status,
    matchedOn: matchedKinds(row.dupeKeys, submitted),
  }));
}

/**
 * The stored `name` for a submission. An INDIVIDUAL has no name box — the form
 * asks for first and last — so the column is composed here.
 *
 * Exported because the duplicate check has to key the SAME string this writes.
 * Two copies of this join is how the check quietly stops finding individuals.
 */
export function partyNameOf(input: ThirdPartyInput): string {
  return input.kind === "INDIVIDUAL"
    ? [input.firstName, input.lastName].filter(Boolean).join(" ")
    : (input.name ?? "");
}

function toData(input: ThirdPartyInput) {
  const name = partyNameOf(input);

  return {
    kind: input.kind,
    name,
    // Derived, never submitted: rebuilt on every write so an edited phone
    // number cannot leave a stale key behind that matches the old number.
    dupeKeys: partyDupeKeys({
      name,
      phone: input.phone,
      mobile: input.mobile,
      email: input.email,
    }),
    firstName: input.firstName ?? null,
    lastName: input.lastName ?? null,
    displayName: input.displayName ?? null,
    isCustomer: input.isCustomer,
    isVendor: input.isVendor,
    email: input.email ?? null,
    phone: input.phone ?? null,
    mobile: input.mobile ?? null,
    website: input.website ?? null,
    addressLine1: input.addressLine1 ?? null,
    addressLine2: input.addressLine2 ?? null,
    city: input.city ?? null,
    state: input.state ?? null,
    postalCode: input.postalCode ?? null,
    country: input.country?.toUpperCase() ?? null,
    // Already narrowed to the Currency enum by the schema — no toUpperCase()
    // needed now that a lowercase code is rejected rather than repaired.
    currency: input.currency ?? null,
    paymentTermsDays: input.paymentTermsDays ?? null,
    notePublic: input.notePublic ?? null,
    notePrivate: input.notePrivate ?? null,
  } satisfies Prisma.ThirdPartyUncheckedCreateInput | Prisma.ThirdPartyUpdateInput;
}

// Sequential human code (T0001, T0002, …). Codes are zero-padded to 4 so a
// lexicographic max equals the numeric max. Runs inside the create transaction;
// the `@unique` on `code` is the backstop against a race.
async function nextCode(tx: Prisma.TransactionClient): Promise<string> {
  const last = await tx.thirdParty.findFirst({
    orderBy: { code: "desc" },
    select: { code: true },
  });
  const n = last ? parseInt(last.code.replace(/\D/g, ""), 10) || 0 : 0;
  return `T${String(n + 1).padStart(4, "0")}`;
}
