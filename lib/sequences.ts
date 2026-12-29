import type { Prisma } from "@/lib/generated/prisma/client";

// ---------------------------------------------------------------------------
// Document numbering — the SINGLE source of document refs (spec §4.3).
//
// Before this, `nextRef` existed twice (banking + invoices) and `peekNext*Ref`
// three times, all doing max(ref) + 1. That has two problems:
//
//   1. It races. Two concurrent creates read the same maximum and compute the
//      same next number; the @unique on `ref` catches it, but as a failed save
//      in the user's face rather than as a second number.
//   2. The prefix and padding are literals sprinkled through service code, so
//      "our invoices should start SI-2026-" is a deploy, not a setting.
//
// The fix is one locked counter row per series. `nextRef` takes the row with
// SELECT … FOR UPDATE inside the caller's transaction, so concurrent callers
// serialize on it and each leaves with a distinct number.
//
// SEQUENCES below is the catalog, `as const`, exactly like lib/rbac/permissions.ts:
// the code declares the series, the DocumentSequence table holds their state.
// Referencing a key that isn't declared here is a compile error.
//
// This file is the CATALOG plus its pure helpers — no server-only imports, so
// prisma/seed-sequences.ts and the client-side numbering form can both read it.
// The allocator that consumes numbers lives in lib/sequence.ts.
// ---------------------------------------------------------------------------

/**
 * Where a series' existing numbers live. Used to BACKFILL a counter — both by
 * prisma/seed-sequences.ts and by the lazy creation in `nextRef` — so a
 * sequence can never start at 1 on a database that already has documents.
 */
type Source = {
  /** Table the series' documents live in (Prisma model name = table name). */
  table:
    | "Product"
    | "Warehouse"
    | "StockTransfer"
    | "BankAccount"
    | "AccountTransaction"
    | "AccountTransfer"
    | "Expense"
    | "Employee"
    | "SalaryAdvance"
    | "AdvanceRepayment"
    | "Payslip"
    | "SalaryPayment"
    | "Loan"
    | "PartySettlement"
    | "Order"
    | "Invoice"
    | "Delivery"
    | "Receipt"
    | "LandedCost"
    | "JournalEntry";
  field: "ref" | "number";
};

type SequenceDef = {
  labelEn: string;
  labelAr: string;
  prefix: string;
  padding: number;
  format: string;
  resetPeriod: "NEVER" | "YEARLY" | "MONTHLY";
  source: Source;
  /** Not user-facing: hidden from Settings › Numbering and not editable there. */
  internal?: boolean;
};

/**
 * Every document series in the app. Prefixes and formats are the ones the
 * running system already issues — changing one here changes only the DEFAULT,
 * since /settings/numbering owns the live value once the row exists.
 */
export const SEQUENCES = {
  // --- catalogue ---
  product: {
    labelEn: "Product", labelAr: "منتج",
    prefix: "P", padding: 4, format: "{PREFIX}{SEQ}", resetPeriod: "NEVER",
    source: { table: "Product", field: "ref" },
  },
  warehouse: {
    labelEn: "Warehouse", labelAr: "مخزن",
    prefix: "W", padding: 4, format: "{PREFIX}{SEQ}", resetPeriod: "NEVER",
    source: { table: "Warehouse", field: "ref" },
  },
  "stock-transfer": {
    labelEn: "Stock transfer", labelAr: "تحويل مخزني",
    prefix: "T", padding: 4, format: "{PREFIX}{SEQ}", resetPeriod: "NEVER",
    source: { table: "StockTransfer", field: "ref" },
  },

  // --- banking ---
  "bank-account": {
    labelEn: "Bank account", labelAr: "حساب",
    prefix: "A", padding: 4, format: "{PREFIX}{SEQ}", resetPeriod: "NEVER",
    source: { table: "BankAccount", field: "ref" },
  },
  transfer: {
    labelEn: "Transfer", labelAr: "تحويل",
    prefix: "X", padding: 4, format: "{PREFIX}{SEQ}", resetPeriod: "NEVER",
    source: { table: "AccountTransfer", field: "ref" },
  },
  expense: {
    labelEn: "Expense", labelAr: "مصروف",
    prefix: "E", padding: 4, format: "{PREFIX}{SEQ}", resetPeriod: "NEVER",
    source: { table: "Expense", field: "ref" },
  },
  loan: {
    labelEn: "Loan", labelAr: "قرض",
    prefix: "L", padding: 4, format: "{PREFIX}{SEQ}", resetPeriod: "NEVER",
    source: { table: "Loan", field: "ref" },
  },
  "party-settlement": {
    labelEn: "Party settlement", labelAr: "تسوية بين الأطراف",
    prefix: "S", padding: 4, format: "{PREFIX}{SEQ}", resetPeriod: "NEVER",
    source: { table: "PartySettlement", field: "ref" },
  },

  // --- vouchers. Two series over ONE table, split by the direction the money
  //     moved: a سند قبض and a سند صرف are different documents to different
  //     people, and a shared counter would make "the fourteenth receipt" mean
  //     nothing. Year-scoped like the invoice number, because a voucher is
  //     filed by year and RV-0453 with no year on it is unfileable. ---
  "voucher.receipt": {
    labelEn: "Receipt voucher", labelAr: "سند قبض",
    prefix: "RV", padding: 4, format: "{PREFIX}-{YYYY}-{SEQ}", resetPeriod: "YEARLY",
    source: { table: "AccountTransaction", field: "ref" },
  },
  "voucher.payment": {
    labelEn: "Payment voucher", labelAr: "سند صرف",
    prefix: "PV", padding: 4, format: "{PREFIX}-{YYYY}-{SEQ}", resetPeriod: "YEARLY",
    source: { table: "AccountTransaction", field: "ref" },
  },

  // --- payroll ---
  employee: {
    labelEn: "Employee", labelAr: "موظف",
    prefix: "EM", padding: 4, format: "{PREFIX}{SEQ}", resetPeriod: "NEVER",
    source: { table: "Employee", field: "ref" },
  },
  "salary-advance": {
    labelEn: "Salary advance", labelAr: "سلفة",
    prefix: "SA", padding: 4, format: "{PREFIX}{SEQ}", resetPeriod: "NEVER",
    source: { table: "SalaryAdvance", field: "ref" },
  },
  "advance-repayment": {
    labelEn: "Advance repayment", labelAr: "سداد سلفة",
    prefix: "AR", padding: 4, format: "{PREFIX}{SEQ}", resetPeriod: "NEVER",
    source: { table: "AdvanceRepayment", field: "ref" },
  },
  payslip: {
    labelEn: "Payslip", labelAr: "قسيمة راتب",
    prefix: "PS", padding: 4, format: "{PREFIX}{SEQ}", resetPeriod: "NEVER",
    source: { table: "Payslip", field: "ref" },
  },
  "salary-payment": {
    labelEn: "Salary payment", labelAr: "دفعة راتب",
    // Not "S": that is the party settlements, and two S0001 are two documents.
    prefix: "SP", padding: 4, format: "{PREFIX}{SEQ}", resetPeriod: "NEVER",
    source: { table: "SalaryPayment", field: "ref" },
  },

  // --- invoicing. Sale and purchase share a table but never a series: they are
  //     different documents to different people, and interleaving them would
  //     make "how many orders did we place" unanswerable from the ref. ---
  "order.sale": {
    labelEn: "Sales order", labelAr: "طلب بيع",
    prefix: "SO", padding: 4, format: "{PREFIX}{SEQ}", resetPeriod: "NEVER",
    source: { table: "Order", field: "ref" },
  },
  "order.purchase": {
    labelEn: "Purchase order", labelAr: "طلب شراء",
    prefix: "PO", padding: 4, format: "{PREFIX}{SEQ}", resetPeriod: "NEVER",
    source: { table: "Order", field: "ref" },
  },
  "invoice.sale": {
    labelEn: "Sales invoice", labelAr: "فاتورة بيع",
    prefix: "SI", padding: 4, format: "{PREFIX}{SEQ}", resetPeriod: "NEVER",
    source: { table: "Invoice", field: "ref" },
  },
  "invoice.purchase": {
    labelEn: "Purchase bill", labelAr: "فاتورة شراء",
    prefix: "PB", padding: 4, format: "{PREFIX}{SEQ}", resetPeriod: "NEVER",
    source: { table: "Invoice", field: "ref" },
  },
  "credit-note.sale": {
    labelEn: "Credit note", labelAr: "إشعار دائن",
    prefix: "CN", padding: 4, format: "{PREFIX}{SEQ}", resetPeriod: "NEVER",
    source: { table: "Invoice", field: "ref" },
  },
  "credit-note.purchase": {
    labelEn: "Vendor credit", labelAr: "إشعار دائن مورد",
    prefix: "VC", padding: 4, format: "{PREFIX}{SEQ}", resetPeriod: "NEVER",
    source: { table: "Invoice", field: "ref" },
  },
  delivery: {
    labelEn: "Delivery note", labelAr: "مذكرة تسليم",
    prefix: "DN", padding: 4, format: "{PREFIX}{SEQ}", resetPeriod: "NEVER",
    source: { table: "Delivery", field: "ref" },
  },
  receipt: {
    labelEn: "Goods receipt", labelAr: "إشعار استلام",
    prefix: "GR", padding: 4, format: "{PREFIX}{SEQ}", resetPeriod: "NEVER",
    source: { table: "Receipt", field: "ref" },
  },
  "landed-cost": {
    labelEn: "Landed cost", labelAr: "تكلفة إضافية",
    prefix: "LC", padding: 4, format: "{PREFIX}{SEQ}", resetPeriod: "NEVER",
    source: { table: "LandedCost", field: "ref" },
  },

  // --- books ---
  "journal-entry": {
    labelEn: "Journal entry", labelAr: "قيد يومية",
    prefix: "JE", padding: 6, format: "{PREFIX}-{YYYY}-{SEQ}", resetPeriod: "YEARLY",
    source: { table: "JournalEntry", field: "number" },
    internal: true,
  },

  // --- the legal numbers. Unlike a `ref` (internal, editable at creation) an
  //     invoice `number` is permanent, assigned once at validation, and is what
  //     a tax authority reads. Year-scoped, hence YEARLY. ---
  "invoice.number": {
    labelEn: "Invoice number", labelAr: "رقم الفاتورة",
    prefix: "INV", padding: 4, format: "{PREFIX}-{YYYY}-{SEQ}", resetPeriod: "YEARLY",
    source: { table: "Invoice", field: "number" },
  },
  "credit-note.number": {
    labelEn: "Credit note number", labelAr: "رقم الإشعار الدائن",
    prefix: "CN", padding: 4, format: "{PREFIX}-{YYYY}-{SEQ}", resetPeriod: "YEARLY",
    source: { table: "Invoice", field: "number" },
  },
} as const satisfies Record<string, SequenceDef>;

export type SequenceKey = keyof typeof SEQUENCES;

export const SEQUENCE_KEYS = Object.keys(SEQUENCES) as SequenceKey[];

const isInternal = (key: SequenceKey) => "internal" in SEQUENCES[key];

/** The series an admin sees and edits in Settings › Numbering. */
export const USER_SEQUENCE_KEYS = SEQUENCE_KEYS.filter((k) => !isInternal(k));

export function isInternalSequence(key: SequenceKey): boolean {
  return isInternal(key);
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/** The live state of one series — the DocumentSequence row, structurally. */
export type SequenceRow = {
  prefix: string;
  padding: number;
  format: string;
  resetPeriod: "NEVER" | "YEARLY" | "MONTHLY";
  nextValue: number;
  periodKey: string | null;
};

/**
 * The fiscal year a date falls in. With `fiscalYearStartMonth` = 1 (the
 * default) this is the calendar year, which is what the pre-Phase-2 code used —
 * so nothing renumbers on upgrade.
 */
export function fiscalYear(date: Date, fiscalYearStartMonth: number): number {
  const month = date.getMonth() + 1;
  return month < fiscalYearStartMonth ? date.getFullYear() - 1 : date.getFullYear();
}

/** The period `nextValue` belongs to. `null` when the series never resets. */
export function periodKeyFor(
  resetPeriod: SequenceRow["resetPeriod"],
  date: Date,
  fiscalYearStartMonth: number,
): string | null {
  if (resetPeriod === "NEVER") return null;
  const year = fiscalYear(date, fiscalYearStartMonth);
  if (resetPeriod === "YEARLY") return String(year);
  return `${year}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

/** Expand every token except {SEQ}. */
function expand(format: string, prefix: string, date: Date, year: number): string {
  return format
    .replaceAll("{PREFIX}", prefix)
    .replaceAll("{YYYY}", String(year))
    .replaceAll("{YY}", String(year).slice(-2))
    .replaceAll("{MM}", String(date.getMonth() + 1).padStart(2, "0"));
}

/** The full rendered ref for a given counter value. */
export function renderRef(row: SequenceRow, value: number, date: Date, year: number): string {
  return expand(row.format, row.prefix, date, year).replaceAll(
    "{SEQ}",
    String(value).padStart(row.padding, "0"),
  );
}

/**
 * Everything before {SEQ} — the literal string every ref in the CURRENT period
 * starts with. This is what the backfill scans on, so a year-scoped series only
 * ever looks at its own year.
 */
export function refSearchPrefix(row: SequenceRow, date: Date, year: number): string {
  const [head] = expand(row.format, row.prefix, date, year).split("{SEQ}");
  return head;
}

// ---------------------------------------------------------------------------
// Backfill — the bridge from max(ref)+1 to a counter
// ---------------------------------------------------------------------------

/** Escape a literal for use inside a POSIX regex. */
function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The counter value a series should START at, derived from the documents that
 * already exist.
 *
 * This is NOT the old `max(ref) + 1`, on purpose. That read sorted refs as text
 * and then stripped non-digits, which broke on any hand-typed ref: measured on
 * the real dev data, `A-REFUND-DEMO` sorts after `A0003` under the database's
 * collation, strips to an empty string, and yields 1 — a number A0001 already
 * has. The old code would have hit the @unique and failed the user's save.
 *
 * So the backfill takes the maximum of the refs that actually belong to the
 * series — `^<prefix><digits>$` for the current period — and ignores the rest.
 * A manually-typed ref is deliberately outside the sequence: the user named
 * that document themselves, and it was never a counter value.
 */
export async function backfillValue(
  db: Prisma.TransactionClient,
  key: SequenceKey,
  row: SequenceRow,
  date: Date,
  year: number,
): Promise<number> {
  const { table, field } = SEQUENCES[key].source;
  const search = refSearchPrefix(row, date, year);
  const pattern = `^${escapeRegex(search)}[0-9]+$`;

  // The identifiers come from the `as const` catalog above, never from input,
  // so interpolating them is safe; the pattern is still a bound parameter.
  const rows = await db.$queryRawUnsafe<{ max: bigint | null }[]>(
    `SELECT MAX(SUBSTRING("${field}" FROM ${search.length + 1})::bigint) AS max
     FROM "${table}"
     WHERE "${field}" ~ $1`,
    pattern,
  );

  return Number(rows[0]?.max ?? 0) + 1;
}
