import { Prisma, type Currency, type PrismaClient } from "@/lib/generated/prisma/client";
import {
  CASH_CODE_RANGE,
  EXPENSE_CODE_RANGE,
  SYSTEM_ACCOUNTS,
  SYSTEM_ACCOUNT_KEYS,
  type SystemAccountKey,
} from "./chart";

// Lookups and creation for ledger accounts. System accounts come from the
// catalog; cash and expense accounts are created on first use (or by
// ensureChart) so a bank account or category made before the books existed
// still gets one.

export type LedgerDb = Prisma.TransactionClient | PrismaClient;

export class LedgerError extends Error {
  constructor(
    public code:
      | "LEDGER_CODE_RANGE_FULL"
      | "LEDGER_SOURCE_MISSING"
      | "LEDGER_NOT_REVERSIBLE"
      | "LEDGER_ALREADY_REVERSED",
    message?: string,
  ) {
    super(message ?? code);
    this.name = "LedgerError";
  }
}

function inTransaction<T>(db: LedgerDb, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return "$transaction" in db ? db.$transaction((tx) => fn(tx)) : fn(db);
}

export async function systemAccountId(db: LedgerDb, key: SystemAccountKey): Promise<string> {
  const existing = await db.ledgerAccount.findUnique({ where: { systemKey: key }, select: { id: true } });
  if (existing) return existing.id;
  const def = SYSTEM_ACCOUNTS[key];
  await db.ledgerAccount.createMany({
    data: [{ systemKey: key, code: def.code, type: def.type, isControl: def.isControl, name: def.name, nameEn: def.nameEn }],
    skipDuplicates: true,
  });
  const row = await db.ledgerAccount.findUniqueOrThrow({ where: { systemKey: key }, select: { id: true } });
  return row.id;
}

type Source = {
  name: string;
  nameEn: string | null;
  type: "ASSET" | "EXPENSE";
  isControl: boolean;
  currency: Currency | null;
};

// Shared by cash and expense accounts: find by systemKey, else (under the
// advisory lock, which serialises every generated-account creation) pick the
// next free code in the range and insert.
async function generatedAccountId(
  db: LedgerDb,
  systemKey: string,
  range: readonly [number, number],
  loadSource: (tx: Prisma.TransactionClient) => Promise<Source | null>,
): Promise<string> {
  const found = await db.ledgerAccount.findUnique({ where: { systemKey }, select: { id: true } });
  if (found) return found.id;

  return inTransaction(db, async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('ledger-account-code'))`;
    const again = await tx.ledgerAccount.findUnique({ where: { systemKey }, select: { id: true } });
    if (again) return again.id;

    const source = await loadSource(tx);
    if (!source) throw new LedgerError("LEDGER_SOURCE_MISSING", `No source row for ${systemKey}`);

    const [lo, hi] = range;
    const [{ max }] = await tx.$queryRaw<{ max: number | null }[]>`
      SELECT MAX(n) AS max FROM (
        SELECT CASE WHEN code ~ '^[0-9]{1,9}$' THEN code::int END AS n FROM "LedgerAccount"
      ) codes
      WHERE n BETWEEN ${lo} AND ${hi}`;
    const next = (max ?? lo - 1) + 1;
    if (next > hi) throw new LedgerError("LEDGER_CODE_RANGE_FULL", `Code range ${lo}-${hi} is full`);

    const row = await tx.ledgerAccount.create({
      data: {
        code: String(next),
        systemKey,
        type: source.type,
        isControl: source.isControl,
        currency: source.currency,
        name: source.name,
        nameEn: source.nameEn,
      },
      select: { id: true },
    });
    return row.id;
  });
}

export function cashAccountId(db: LedgerDb, bankAccountId: string): Promise<string> {
  return generatedAccountId(db, `cash:${bankAccountId}`, CASH_CODE_RANGE, async (tx) => {
    const b = await tx.bankAccount.findUnique({
      where: { id: bankAccountId },
      select: { name: true, nameEn: true, currency: true },
    });
    return b && { name: b.name, nameEn: b.nameEn, type: "ASSET", isControl: true, currency: b.currency };
  });
}

export function expenseAccountId(db: LedgerDb, expenseCategoryId: string): Promise<string> {
  return generatedAccountId(db, `expense:${expenseCategoryId}`, EXPENSE_CODE_RANGE, async (tx) => {
    const c = await tx.expenseCategory.findUnique({
      where: { id: expenseCategoryId },
      select: { name: true, nameEn: true },
    });
    return c && { name: c.name, nameEn: c.nameEn, type: "EXPENSE", isControl: false, currency: null };
  });
}

/** Copies the bank account's names and currency onto its ledger account. */
export async function syncCashAccount(db: LedgerDb, bankAccountId: string): Promise<void> {
  const b = await db.bankAccount.findUnique({ where: { id: bankAccountId }, select: { name: true, nameEn: true, currency: true } });
  if (!b) return;
  await db.ledgerAccount.updateMany({
    where: { systemKey: `cash:${bankAccountId}` },
    data: { name: b.name, nameEn: b.nameEn, currency: b.currency },
  });
}

export async function renameExpenseAccount(db: LedgerDb, expenseCategoryId: string): Promise<void> {
  const c = await db.expenseCategory.findUnique({ where: { id: expenseCategoryId }, select: { name: true, nameEn: true } });
  if (!c) return;
  await db.ledgerAccount.updateMany({ where: { systemKey: `expense:${expenseCategoryId}` }, data: { name: c.name, nameEn: c.nameEn } });
}

/** Creates every missing account. Idempotent; returns how many it created. */
export async function ensureChart(db: LedgerDb): Promise<{ created: number }> {
  const before = await db.ledgerAccount.count();
  for (const key of SYSTEM_ACCOUNT_KEYS) await systemAccountId(db, key);
  const banks = await db.bankAccount.findMany({ select: { id: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  for (const b of banks) await cashAccountId(db, b.id);
  const cats = await db.expenseCategory.findMany({ select: { id: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  for (const c of cats) await expenseAccountId(db, c.id);
  return { created: (await db.ledgerAccount.count()) - before };
}
