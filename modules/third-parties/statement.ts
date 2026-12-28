import "server-only";
import {
  Prisma,
  type CreditDirection,
  type CreditEntryType,
  type Currency,
  type StatementLayout,
} from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { enforce } from "@/lib/rbac/enforce";
import { getMainCurrency, perMainRateOn, money } from "@/lib/fx";
import { perMainOf } from "@/lib/measure";
import { getSettings } from "@/modules/settings/service";
import { countAttachmentsAcross } from "@/modules/attachments/rollup";
import { netByCurrency } from "./net";

/**
 * Statement of account (كشف حساب) for one third party.
 *
 * The shape follows from Phase 3.5's holdings rule: an obligation is a POSITION,
 * so the statement is one block per (currency, direction) with its own running
 * balance, and those balances are NEVER totalled into a single figure. The one
 * cross-currency number — the indicative base total in `summary` — is display
 * only, carries the rate and the date it used, and is never persisted.
 *
 * The ledger keeps RECEIVABLE and PAYABLE apart even for a party that is both
 * customer and vendor: offsetting one against the other is مقاصة, a business
 * act with its own settlement document. How the statement SHOWS them is the
 * `statementLayout` setting. SPLIT draws one block per (currency, direction).
 * COMBINED (the default) draws one block per currency with direction "NET": the
 * two sides interleaved by date under one signed running balance, positive when
 * they owe us and negative when we owe them. That is display only — nothing is
 * offset in the ledger — and it is the كشف حساب a client used to a single
 * debit/credit table expects: a vendor we paid an advance to reads as "you owe
 * 12,806", not as 15,000 owed to us beside 27,806 we owe.
 *
 * ## Why this does not read `CreditEntry.balanceAfter`
 *
 * `balanceAfter` is computed by `postCreditEntry` in INSERTION order, against
 * the live `CreditBalance`. A statement is ordered by `valueDate` — the date the
 * business says the thing happened — and callers genuinely pass their own
 * (`modules/banking/service.ts:1500`, an invoice's issue date). Re-sorting rows
 * by `valueDate` and printing the stored `balanceAfter` would produce a balance
 * column that jumps around. So the running balance is ACCUMULATED here from the
 * opening balance, in `valueDate` order, and the totals row reconciles with the
 * closing balance by construction.
 */

// ---------------------------------------------------------------------------
// Debit / credit
// ---------------------------------------------------------------------------

/**
 * Which column a signed `amountDelta` lands in. This flips with direction and
 * that flip is the one thing in the statement most likely to be silently wrong,
 * so it is a pure function with its own test rather than a ternary in a cell.
 *
 * A RECEIVABLE is an asset: billing the customer (delta > 0) is a DEBIT, and
 * their payment (delta < 0) is a CREDIT. A PAYABLE is a liability, so it is the
 * mirror — a purchase invoice CREDITS it, our payment DEBITS it.
 *
 * `amountDelta` is signed but the balance is an obligation MAGNITUDE, so a
 * PAYABLE block reads 5,000 → 3,000 as we pay it down. Never negate it for
 * display.
 *
 * It no longer goes negative. `postCreditEntry` lands a bucket on exactly zero
 * and opens the remainder on the OPPOSITE side, so the credit-note case that
 * used to run 5,600 → 0 → −560 → 0 in one block now runs 5,600 → 0 there and
 * 560 → 0 in the other — the same facts, on the side that names them correctly.
 *
 * The function still handles a negative faithfully rather than clamping it:
 * rows written before that rule existed are read by this code, and a statement
 * that quietly hid them would be worse than one that shows what is on disk.
 */
export function splitDebitCredit(
  direction: CreditDirection,
  amountDelta: Prisma.Decimal,
): { debit: Prisma.Decimal | null; credit: Prisma.Decimal | null } {
  const increases = amountDelta.greaterThan(0);
  const magnitude = amountDelta.abs();
  if (amountDelta.isZero()) return { debit: null, credit: null };
  const isDebit = direction === "RECEIVABLE" ? increases : !increases;
  return isDebit ? { debit: magnitude, credit: null } : { debit: null, credit: magnitude };
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * Where the cash for a settled line actually landed — the answer to "we know
 * they paid, but into which account, and when did it clear?".
 *
 * A statement is a DEBT ledger: most of its rows are obligations that have not
 * moved as money. The ones that HAVE carry `CreditEntry.cashTxnId`, and this is
 * that pointer resolved. Null on everything else, which includes both the
 * obligation rows (an invoice, an opening balance) and the settlements that
 * genuinely moved no cash — a حوالة / مقاصة posts both legs with a null
 * `cashTxnId` on purpose, and reading a bank account onto one would be a lie.
 *
 * `ref` is the VOUCHER number (RV-/PV-). It is nullable only because rows
 * written before vouchers were numbered exist; it is the handle that ties this
 * line to the piece of paper someone is holding, so it leads the cell.
 */
export type StatementSettlement = {
  ref: string | null;
  accountId: string;
  accountName: string;
  accountNameEn: string | null;
};

/** A block's side: one ledger direction, or both netted into one table. */
export type StatementSide = CreditDirection | "NET";

export type StatementLine = {
  id: string;
  valueDate: Date;
  /**
   * The ledger side this entry sits on. Equal to its block's on a SPLIT
   * statement; on a COMBINED one it is what tells an invoice we sent from a
   * bill we received, since both sides share the table.
   */
  direction: CreditDirection;
  /** The source document's own reference ("INV-2026-0001", "L0001"), if any. */
  ref: string | null;
  /** Link to the source document, when the statement can address one. */
  href: string | null;
  type: CreditEntryType;
  /**
   * What produced the entry ("INVOICE", "LOAN", …) — the loose polymorphic
   * link on CreditEntry. Lets the screen say "Invoice" or "Credit note" where
   * the entry type alone says only that the balance went up or down.
   */
  sourceType: string | null;
  description: string | null;
  /**
   * The free-text note behind the row, shown only when asked: what was typed on
   * the payment for a settled row, the source document's own note otherwise.
   * Null when there is none or when it only repeats `description`.
   */
  note: string | null;
  debit: Prisma.Decimal | null;
  credit: Prisma.Decimal | null;
  /**
   * Accumulated from the opening balance in valueDate order — see the note
   * above. On a NET block it is signed: positive they owe us, negative we owe
   * them.
   */
  balance: Prisma.Decimal;
  /**
   * The rate frozen on this entry ("1 main = N"), and its main-currency value.
   * Null when no rate was in force. Shown only when asked.
   */
  perMain: Prisma.Decimal | null;
  amountMain: Prisma.Decimal | null;
  /** The cash movement that settled this line, if one did. Shown only when asked. */
  settledVia: StatementSettlement | null;
  /**
   * How many files hang off this line — counting BOTH the entry itself and the
   * cash transaction that settled it, because a receipt's deposit slip is filed
   * against the money while an opening balance's reconciliation is filed
   * against the obligation. Zero for most rows. Shown only when asked.
   */
  documentCount: number;
};

export type StatementBlock = {
  currency: Currency;
  direction: StatementSide;
  /** Signed on a NET block, like `StatementLine.balance`. */
  opening: Prisma.Decimal;
  closing: Prisma.Decimal;
  totalDebit: Prisma.Decimal;
  totalCredit: Prisma.Decimal;
  lines: StatementLine[];
};

export type StatementPosition = {
  currency: Currency;
  balance: Prisma.Decimal;
  /** Null when no rate is on file for this currency — the figure is omitted, not guessed. */
  rate: Prisma.Decimal | null;
  main: Prisma.Decimal | null;
};

export type StatementSummary = {
  mainCurrency: Currency;
  /** The date the indicative rates were read at — printed on the face of it. */
  asOf: Date;
  receivable: StatementPosition[];
  payable: StatementPosition[];
  /** Sum of the positions that HAD a rate. Never nets receivable against payable. */
  receivableMain: Prisma.Decimal;
  payableMain: Prisma.Decimal;
  /** Currencies left out of the totals above, so the UI can say so out loud. */
  missingRates: Currency[];
};

export type PartyStatement = {
  from: Date | null;
  to: Date;
  blocks: StatementBlock[];
  summary: StatementSummary;
  /**
   * Every currency this party has ever moved, IGNORING the current filters —
   * it populates the currency dropdown, which must not collapse to a single
   * option the moment you pick one.
   */
  currencies: Currency[];
};

export type PartyStatementParams = {
  partyId: string;
  /** Inclusive. Null means "from the beginning" — then opening is always zero. */
  from?: Date | null;
  /** Inclusive; the whole of this day is included. Defaults to today. */
  to?: Date | null;
  /** Restrict to these currencies. Empty/absent means all of them. */
  currency?: Currency[];
  /** Restrict to one side of the ledger. Absent means both. */
  direction?: CreditDirection | null;
  /**
   * Drop blocks whose closing balance is zero — the "nothing outstanding here"
   * view. Distinct from the always-on suppression of blocks that are zero AND
   * had no activity in range: a bucket that WAS settled during the period is
   * exactly what someone auditing the period wants to see, so it is only hidden
   * when explicitly asked for.
   */
  hideSettled?: boolean;
  /** One table per currency, or one per side. Defaults to the company setting. */
  layout?: StatementLayout;
};

const ZERO = new Prisma.Decimal(0);

/**
 * A statement line flattened for the spreadsheet: the block's currency and
 * direction come along as columns, since a sheet has no per-block headings to
 * carry them.
 *
 * `isOpening` marks the synthetic row that states the block's opening balance.
 * It is emitted so the sheet reconciles on its own — opening + debits − credits
 * = the last balance — which someone filtering or pivoting the export cannot do
 * if the starting position lives only in a heading. It has no date, rate or
 * base value because it is a position, not something that happened.
 */
export type StatementExportRow = Omit<StatementLine, "valueDate" | "direction"> & {
  currency: Currency;
  /** The line's own side; the block's (possibly NET) on the opening row. */
  direction: StatementSide;
  valueDate: Date | null;
  isOpening: boolean;
};

/** Blocks → one flat row stream, each block's opening balance first. */
export function flattenStatement(statement: PartyStatement): StatementExportRow[] {
  return statement.blocks.flatMap((block) => {
    const opening: StatementExportRow = {
      currency: block.currency,
      direction: block.direction,
      id: `${block.currency}-${block.direction}-opening`,
      valueDate: null,
      ref: null,
      href: null,
      type: "ADJUSTMENT",
      sourceType: null,
      description: null,
      note: null,
      debit: null,
      credit: null,
      balance: block.opening,
      perMain: null,
      amountMain: null,
      // A position, not a movement: nothing settled it and nothing is filed
      // against it — the row does not exist on disk.
      settledVia: null,
      documentCount: 0,
      isOpening: true,
    };
    return [
      opening,
      // Each line keeps its OWN side: on a NET block the sheet still says which
      // rows were bills received and which were invoices sent.
      ...block.lines.map((line) => ({ ...line, currency: block.currency, isOpening: false })),
    ];
  });
}

/** End of the given day, so `to` is inclusive of everything dated that date. */
function endOfDay(date: Date): Date {
  const copy = new Date(date);
  copy.setHours(23, 59, 59, 999);
  return copy;
}

function bucketKey(currency: Currency, direction: CreditDirection) {
  return `${currency}:${direction}`;
}

// ---------------------------------------------------------------------------
// Source document references
// ---------------------------------------------------------------------------

/**
 * `CreditEntry.sourceType`/`sourceId` is a loose polymorphic link, so the refs
 * are resolved in one batch per type rather than per row.
 *
 * Unknown source types still fall through to `null` deliberately: an
 * unrecognized type must degrade to a row without a link rather than break the
 * statement. `SETTLEMENT` was the first type to arrive after that was written,
 * and it cost exactly one arm below.
 */
type SourceRef = { ref: string; href: string | null; note: string | null };

async function resolveRefs(
  entries: { sourceType: string | null; sourceId: string | null }[],
): Promise<Map<string, SourceRef>> {
  const byType = new Map<string, Set<string>>();
  for (const entry of entries) {
    if (!entry.sourceType || !entry.sourceId) continue;
    const ids = byType.get(entry.sourceType) ?? new Set<string>();
    ids.add(entry.sourceId);
    byType.set(entry.sourceType, ids);
  }

  const out = new Map<string, SourceRef>();
  const put = (type: string, id: string, ref: string, href: string | null, note: string | null) =>
    out.set(`${type}:${id}`, { ref, href, note });

  // A return is an Invoice row too, posted under its own source type.
  for (const type of ["INVOICE", "CREDIT_NOTE"]) {
    const ids = byType.get(type);
    if (!ids?.size) continue;
    const rows = await prisma.invoice.findMany({
      where: { id: { in: [...ids] } },
      select: { id: true, ref: true, number: true, note: true },
    });
    // `number` is the permanent one but is only assigned at validation, so a
    // draft still shows its internal `ref` rather than nothing.
    for (const row of rows) put(type, row.id, row.number ?? row.ref, `/invoices/${row.id}`, row.note);
  }

  const loanIds = byType.get("LOAN");
  if (loanIds?.size) {
    const rows = await prisma.loan.findMany({
      where: { id: { in: [...loanIds] } },
      select: { id: true, ref: true, note: true },
    });
    for (const row of rows) put("LOAN", row.id, row.ref, `/banking/loans/${row.id}`, row.note);
  }

  const expenseIds = byType.get("EXPENSE");
  if (expenseIds?.size) {
    const rows = await prisma.expense.findMany({
      where: { id: { in: [...expenseIds] } },
      select: { id: true, ref: true, note: true },
    });
    for (const row of rows) put("EXPENSE", row.id, row.ref, `/banking/expenses/${row.id}`, row.note);
  }

  const settlementIds = byType.get("SETTLEMENT");
  if (settlementIds?.size) {
    const rows = await prisma.partySettlement.findMany({
      where: { id: { in: [...settlementIds] } },
      select: { id: true, ref: true, note: true },
    });
    for (const row of rows)
      put("SETTLEMENT", row.id, row.ref, `/banking/settlements/${row.id}`, row.note);
  }

  const landedIds = byType.get("LANDED_COST");
  if (landedIds?.size) {
    const rows = await prisma.landedCost.findMany({
      where: { id: { in: [...landedIds] } },
      select: { id: true, ref: true, invoiceId: true, note: true },
    });
    // A landed cost has no page of its own; it is read on its invoice.
    for (const row of rows)
      put("LANDED_COST", row.id, row.ref, `/invoices/${row.invoiceId}`, row.note);
  }

  return out;
}

/**
 * The settling cash transaction for every entry that has one, in ONE query.
 *
 * Batched for the same reason `resolveRefs` is: a statement is hundreds of rows
 * and a per-row join is hundreds of queries. Entries with a null `cashTxnId`
 * never reach the `in` list, so a statement of nothing but invoices costs
 * nothing here.
 *
 * The account is joined rather than merely its id kept, because the cell has to
 * NAME it — "which account did this land in" is not answered by a cuid, and
 * making the column a link the reader must follow to learn the answer would
 * defeat the point of showing it.
 */
async function resolveSettlements(
  entries: { cashTxnId: string | null }[],
): Promise<Map<string, StatementSettlement & { note: string | null }>> {
  const ids = [...new Set(entries.map((e) => e.cashTxnId).filter((id) => id !== null))];
  const out = new Map<string, StatementSettlement & { note: string | null }>();
  if (ids.length === 0) return out;

  const rows = await prisma.accountTransaction.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      ref: true,
      accountId: true,
      description: true,
      account: { select: { name: true, nameEn: true } },
    },
  });

  for (const row of rows) {
    out.set(row.id, {
      ref: row.ref,
      accountId: row.accountId,
      accountName: row.account.name,
      accountNameEn: row.account.nameEn,
      // What was typed on the payment — the row's note (see StatementLine.note).
      note: row.description,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The statement
// ---------------------------------------------------------------------------

export async function getPartyStatement(
  params: PartyStatementParams,
): Promise<PartyStatement> {
  // The credit ledger is banking data wherever it is rendered. Gated here, in
  // the service, so `?tab=statement` on the third-party page cannot read it
  // without `banking:read` — hiding the tab is presentation, this is the check.
  await enforce("banking:read");

  const { partyId } = params;
  const from = params.from ?? null;
  const to = endOfDay(params.to ?? new Date());

  // The currency/direction filters narrow which BLOCKS are built, so they belong
  // on every query rather than on the result: a statement filtered to USD should
  // not pay to read the dinar entries and then discard them.
  const scope: Prisma.CreditEntryWhereInput = { counterpartyId: partyId };
  if (params.currency?.length) scope.currency = { in: params.currency };
  if (params.direction) scope.direction = params.direction;

  // Deliberately unfiltered — this drives the currency dropdown, not the blocks.
  const allCurrencies = await prisma.creditEntry.groupBy({
    by: ["currency"],
    where: { counterpartyId: partyId },
  });

  // Every bucket this party has EVER moved, not only the ones active in range:
  // a customer who owed 3,000 and transacted nothing this month still owes
  // 3,000, and dropping that block is the failure mode that makes a statement
  // dangerous rather than merely incomplete.
  const buckets = await prisma.creditEntry.groupBy({
    by: ["currency", "direction"],
    where: { ...scope, valueDate: { lte: to } },
    _sum: { amountDelta: true },
  });

  // Opening balances for every bucket in ONE query rather than one per block.
  const openingByBucket = new Map<string, Prisma.Decimal>();
  if (from) {
    const prior = await prisma.creditEntry.groupBy({
      by: ["currency", "direction"],
      where: { ...scope, valueDate: { lt: from } },
      _sum: { amountDelta: true },
    });
    for (const row of prior) {
      openingByBucket.set(bucketKey(row.currency, row.direction), row._sum.amountDelta ?? ZERO);
    }
  }

  const entries = await prisma.creditEntry.findMany({
    where: { ...scope, valueDate: { ...(from ? { gte: from } : {}), lte: to } },
    // valueDate is what a statement means; createdAt breaks ties so two entries
    // on the same day keep the order they were actually posted in.
    orderBy: [{ valueDate: "asc" }, { createdAt: "asc" }],
  });

  const refs = await resolveRefs(entries);
  const settlements = await resolveSettlements(entries);

  // "Is there paper behind this row?" — asked of both tables at once, because
  // the two halves of a settled line file their documents in different places
  // (see `StatementLine.documentCount`). Keyed by ENTRY id, which is what the
  // lines below are keyed by.
  //
  // Computed unconditionally rather than behind the toolbar's toggle: it is one
  // grouped count over ids already in hand, and making it conditional would
  // mean the screen and the export could disagree about whether a row has
  // evidence, which is the one thing a statement must never do. Both counts
  // read under `banking:read`, already enforced at the top of this function.
  const documents = await countAttachmentsAcross(
    entries.map((entry) => ({
      key: entry.id,
      sources: [
        { entityType: "CreditEntry" as const, entityId: entry.id },
        { entityType: "AccountTransaction" as const, entityId: entry.cashTxnId },
      ],
    })),
  );

  // The row as the reader sees it, minus the running balance — that depends on
  // which block the row is drawn in, and on a COMBINED statement it is drawn in
  // a different one than its bucket.
  const lineOf = (entry: (typeof entries)[number]): StatementLine => {
    const { debit, credit } = splitDebitCredit(entry.direction, entry.amountDelta);
    const source =
      entry.sourceType && entry.sourceId
        ? refs.get(`${entry.sourceType}:${entry.sourceId}`)
        : undefined;
    const cash = entry.cashTxnId ? settlements.get(entry.cashTxnId) : undefined;
    // A settled row's note is what was typed on the payment; the document it
    // paid has its own row for its own note. A discount already carries its
    // note in its description.
    const note = cash
      ? cash.note
      : entry.type === "DISCOUNT"
        ? null
        : (source?.note ?? null);
    return {
      id: entry.id,
      valueDate: entry.valueDate,
      direction: entry.direction,
      ref: source?.ref ?? null,
      href: source?.href ?? null,
      type: entry.type,
      sourceType: entry.sourceType,
      description: entry.description,
      note: note && note.trim() && note.trim() !== entry.description?.trim() ? note.trim() : null,
      debit,
      credit,
      balance: ZERO,
      perMain: entry.rateToMain && perMainOf(entry.rateToMain),
      amountMain: entry.amountDeltaMain?.abs() ?? null,
      settledVia: cash
        ? {
            ref: cash.ref,
            accountId: cash.accountId,
            accountName: cash.accountName,
            accountNameEn: cash.accountNameEn,
          }
        : null,
      documentCount: documents.get(entry.id) ?? 0,
    };
  };

  const split: StatementBlock[] = [];
  for (const bucket of buckets) {
    const key = bucketKey(bucket.currency, bucket.direction);
    const opening = openingByBucket.get(key) ?? ZERO;
    const closing = bucket._sum.amountDelta ?? ZERO;
    const rows = entries.filter(
      (entry) => entry.currency === bucket.currency && entry.direction === bucket.direction,
    );

    // Dead bucket: settled to zero and nothing happened in range. Rendering it
    // is noise; the balance is zero and there is nothing to explain.
    if (rows.length === 0 && opening.isZero() && closing.isZero()) continue;

    let running = opening;
    let totalDebit = ZERO;
    let totalCredit = ZERO;
    const lines = rows.map((entry) => {
      running = running.plus(entry.amountDelta);
      const line = lineOf(entry);
      if (line.debit) totalDebit = totalDebit.plus(line.debit);
      if (line.credit) totalCredit = totalCredit.plus(line.credit);
      return { ...line, balance: running };
    });

    split.push({
      currency: bucket.currency,
      direction: bucket.direction,
      opening,
      closing,
      totalDebit,
      totalCredit,
      lines,
    });
  }

  const layout = params.layout ?? (await getSettings()).statementLayout;
  const rank = new Map(entries.map((entry, index) => [entry.id, index]));
  let blocks = layout === "COMBINED" ? combineBlocks(split, rank) : split;

  // "Hide fully settled": nothing outstanding, even though the period may
  // explain how it got there. Only on request — see the param's note. On a
  // COMBINED statement that is the NET balance: a table whose two sides cancel
  // out has nothing outstanding either.
  if (params.hideSettled) blocks = blocks.filter((block) => !block.closing.isZero());

  // Stable, readable order: what they owe us first, then what we owe them, each
  // alphabetical by currency. NET blocks have one side, so currency decides.
  blocks.sort(
    (a, b) =>
      (a.direction === b.direction ? 0 : a.direction === "RECEIVABLE" ? -1 : 1) ||
      a.currency.localeCompare(b.currency),
  );

  return {
    from,
    to,
    blocks,
    summary: await buildSummary(blocks.map(summaryInputOf), to),
    currencies: allCurrencies.map((row) => row.currency).sort(),
  };
}

/** What a movement or position is worth to us: a receivable up, a payable down. */
function signed(direction: CreditDirection, amount: Prisma.Decimal) {
  return direction === "RECEIVABLE" ? amount : amount.negated();
}

/**
 * SPLIT blocks → one NET block per currency (the COMBINED layout).
 *
 * The two sides' rows are interleaved in the order the statement read them
 * (`rank`: valueDate, then posting order) and re-accumulated under one signed
 * balance. Debit and credit need no flipping: on either side a debit is what
 * moves the balance our way — an invoice we sent, or our payment of their bill —
 * so `debit − credit` is each row's effect, and the totals still reconcile:
 * closing = opening + debits − credits.
 */
export function combineBlocks(
  blocks: StatementBlock[],
  rank: Map<string, number>,
): StatementBlock[] {
  const byCurrency = new Map<Currency, StatementBlock[]>();
  for (const block of blocks) {
    byCurrency.set(block.currency, [...(byCurrency.get(block.currency) ?? []), block]);
  }

  return [...byCurrency].map(([currency, sides]) => {
    const opening = sides.reduce(
      (sum, side) => sum.plus(signed(side.direction as CreditDirection, side.opening)),
      ZERO,
    );
    const rows = sides
      .flatMap((side) => side.lines)
      .sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));

    let running = opening;
    const lines = rows.map((line) => {
      running = running.plus(line.debit ?? ZERO).minus(line.credit ?? ZERO);
      return { ...line, balance: running };
    });

    return {
      currency,
      direction: "NET" as const,
      opening,
      closing: sides.reduce(
        (sum, side) => sum.plus(signed(side.direction as CreditDirection, side.closing)),
        ZERO,
      ),
      totalDebit: sides.reduce((sum, side) => sum.plus(side.totalDebit), ZERO),
      totalCredit: sides.reduce((sum, side) => sum.plus(side.totalCredit), ZERO),
      lines,
    };
  });
}

/** A block as the summary reads it: a NET block states its position on the side it falls. */
function summaryInputOf(block: StatementBlock): SummaryInput {
  if (block.direction !== "NET") {
    return { currency: block.currency, direction: block.direction, closing: block.closing };
  }
  return {
    currency: block.currency,
    direction: block.closing.lessThan(0) ? "PAYABLE" : "RECEIVABLE",
    closing: block.closing.abs(),
  };
}

/**
 * Where this party stands RIGHT NOW — the summary shown on the details tab.
 *
 * Reads the live `CreditBalance` rows rather than building a statement: the
 * details tab wants one question answered ("what is outstanding?"), and running
 * the full ledger scan, ref resolution and running-balance accumulation to get
 * it would be paying for a document nobody asked for. The two agree by
 * construction — `CreditBalance` is the denormalized sum of the same entries a
 * statement with `from = null, to = today` accumulates.
 *
 * Settled buckets are dropped: a zero position is not something to report on a
 * summary panel. The statement tab still shows them, because there the period's
 * movements are the point.
 *
 * Same `banking:read` gate as the statement — this IS credit-ledger data, and
 * callers must gate the CALL too, not just the rendering, or a third-parties-only
 * viewer trips the throw on a page they are entitled to see.
 */
export async function getPartyPositions(
  partyId: string,
  layout?: StatementLayout,
): Promise<StatementSummary> {
  await enforce("banking:read");
  const rows = await prisma.creditBalance.findMany({
    where: { counterpartyId: partyId, balance: { not: 0 } },
    select: { currency: true, direction: true, balance: true },
  });
  // The COMBINED layout states one position per currency, the same figure its
  // statement closes on.
  const combined = (layout ?? (await getSettings()).statementLayout) === "COMBINED";
  const positions = (combined ? netByCurrency(rows) : rows)
    .map((row) => ({ currency: row.currency, direction: row.direction, closing: row.balance }))
    .sort(
      (a, b) =>
        (a.direction === b.direction ? 0 : a.direction === "RECEIVABLE" ? -1 : 1) ||
        a.currency.localeCompare(b.currency),
    );
  return buildSummary(positions, new Date());
}

/**
 * Everything the printed statement needs, in one round trip: the statement
 * itself, the party it is addressed to, and the letterhead.
 *
 * A `getPrintable*` query in the owning module, like every other document
 * (architecture §6) — the page composes, it does not fetch. `getPartyStatement`
 * carries the `banking:read` check; the party read is gated on
 * `third-parties:read` because a printable statement names and addresses the
 * party rather than merely listing its movements.
 */
export async function getStatementForPrint(params: PartyStatementParams) {
  await enforce("third-parties:read");
  const [statement, party, org] = await Promise.all([
    getPartyStatement(params),
    prisma.thirdParty.findUnique({
      where: { id: params.partyId },
      select: {
        code: true,
        name: true,
        displayName: true,
        email: true,
        phone: true,
        addressLine1: true,
        addressLine2: true,
        city: true,
        state: true,
        postalCode: true,
        country: true,
      },
    }),
    prisma.organization.findUnique({ where: { id: "org" } }),
  ]);
  return party ? { statement, party, org } : null;
}

/**
 * The indicative main-currency figure at the foot of the statement.
 *
 * This is the ONE place currencies meet, and it is display-only: computed at
 * read time, labelled with its rate and date by the UI, and never written
 * anywhere. Receivable and payable are summed separately — netting them would
 * assert an offset the business has not agreed to.
 *
 * It takes the three fields it actually reads rather than a whole
 * `StatementBlock`, so `getPartyPositions` can feed it live `CreditBalance`
 * rows — which have no lines, opening balance or totals — without having to
 * invent an empty block around each one.
 */
type SummaryInput = {
  currency: Currency;
  direction: CreditDirection;
  closing: Prisma.Decimal;
};

async function buildSummary(
  blocks: SummaryInput[],
  asOf: Date,
): Promise<StatementSummary> {
  const mainCurrency = await getMainCurrency();
  const missing = new Set<Currency>();

  const position = async (block: SummaryInput): Promise<StatementPosition> => {
    const rate = await perMainRateOn(block.currency, asOf);
    if (!rate) missing.add(block.currency);
    return {
      currency: block.currency,
      balance: block.closing,
      rate,
      main: rate ? money(block.closing.dividedBy(rate)) : null,
    };
  };

  const positions = await Promise.all(blocks.map(position));
  const pick = (direction: CreditDirection) =>
    positions.filter((_, index) => blocks[index].direction === direction);

  const receivable = pick("RECEIVABLE");
  const payable = pick("PAYABLE");
  const total = (rows: StatementPosition[]) =>
    rows.reduce((sum, row) => (row.main ? sum.plus(row.main) : sum), ZERO);

  return {
    mainCurrency,
    asOf,
    receivable,
    payable,
    receivableMain: total(receivable),
    payableMain: total(payable),
    missingRates: [...missing].sort(),
  };
}
