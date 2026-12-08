import "server-only";
import type { LedgerAccountType } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { command } from "@/lib/command";
import { enforce } from "@/lib/rbac/enforce";
import { USER_CODE_RANGES } from "@/lib/ledger/chart";
import { ensureChart } from "@/lib/ledger/accounts";

// ---------------------------------------------------------------------------
// Accounts users add to the chart (books 3b, plan Decisions 5, 6, 7). A user
// account is never a control account and has no currency; its systemKey is
// `user:{code}`. Type and code are fixed at creation, the names can change, and
// there is no delete.
// ---------------------------------------------------------------------------

export type BooksErrorCode =
  | "CODE_OUT_OF_RANGE"
  | "CODE_TAKEN"
  | "NOT_USER_ACCOUNT"
  | "ACCOUNT_NOT_FOUND"
  | "CONTROL_ACCOUNT"
  | "TOO_FEW_LINES"
  | "FUTURE_DATE"
  | "NO_RATE"
  | "JOURNAL_OFF"
  | "NOT_MANUAL"
  | "PERIOD_NOT_ENDED"
  | "ALREADY_CLOSED"
  | "EARLIER_OPEN"
  | "OPEN_FAILURES"
  | "CHECKS_FAILED"
  | "NOT_LATEST_CLOSED"
  | "NOT_CLOSED";

export class BooksError extends Error {
  constructor(
    public code: BooksErrorCode,
    message?: string,
  ) {
    super(message ?? code);
    this.name = "BooksError";
  }
}

export const isUserAccount = (a: { systemKey: string }): boolean => a.systemKey.startsWith("user:");

/** The lowest unused code in the type's range, or the range's top when it is full. */
export async function nextUserCode(type: LedgerAccountType): Promise<string> {
  await enforce("books:read");
  const [lo, hi] = USER_CODE_RANGES[type];
  const [{ max }] = await prisma.$queryRaw<{ max: number | null }[]>`
    SELECT MAX(n) AS max FROM (
      SELECT CASE WHEN code ~ '^[0-9]{1,9}$' THEN code::int END AS n FROM "LedgerAccount"
    ) codes
    WHERE n BETWEEN ${lo} AND ${hi}`;
  return String(Math.min((max ?? lo - 1) + 1, hi));
}

type CreateInput = { type: LedgerAccountType; code?: string; name: string; nameEn?: string | null };

const createCmd = command({
  permission: "journal:manual",
  audit: { action: "ledger-account.create", entityType: "LedgerAccount" },
  async handler(ctx, input: CreateInput) {
    const { tx } = ctx;
    const [lo, hi] = USER_CODE_RANGES[input.type];
    // The same lock generatedAccountId takes, so a cash or expense account
    // being generated cannot take the code we are checking.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('ledger-account-code'))`;

    let code = input.code?.trim();
    if (!code) {
      const [{ max }] = await tx.$queryRaw<{ max: number | null }[]>`
        SELECT MAX(n) AS max FROM (
          SELECT CASE WHEN code ~ '^[0-9]{1,9}$' THEN code::int END AS n FROM "LedgerAccount"
        ) codes
        WHERE n BETWEEN ${lo} AND ${hi}`;
      code = String((max ?? lo - 1) + 1);
    }
    // Four digits, no leading zero: "01600" must not be a second "1600".
    if (!/^[1-9][0-9]{3}$/.test(code) || Number(code) < lo || Number(code) > hi) throw new BooksError("CODE_OUT_OF_RANGE");
    if (await tx.ledgerAccount.findUnique({ where: { code }, select: { id: true } })) throw new BooksError("CODE_TAKEN");

    const row = await tx.ledgerAccount.create({
      data: {
        code,
        systemKey: `user:${code}`,
        type: input.type,
        isControl: false,
        currency: null,
        name: input.name,
        nameEn: input.nameEn ?? null,
      },
      select: { id: true, code: true },
    });
    ctx.audit({
      entityId: row.id,
      entityRef: row.code,
      after: { code: row.code, type: input.type, name: input.name, nameEn: input.nameEn ?? null },
    });
    return row;
  },
});

export function createUserAccount(input: CreateInput): Promise<{ id: string; code: string }> {
  return createCmd(input);
}

const renameCmd = command({
  permission: "journal:manual",
  audit: { action: "ledger-account.update", entityType: "LedgerAccount" },
  async handler(ctx, input: { id: string; name: string; nameEn?: string | null }) {
    const before = await ctx.tx.ledgerAccount.findUnique({ where: { id: input.id } });
    if (!before) throw new BooksError("ACCOUNT_NOT_FOUND");
    if (!isUserAccount(before)) throw new BooksError("NOT_USER_ACCOUNT");
    const nameEn = input.nameEn ?? null;
    await ctx.tx.ledgerAccount.update({ where: { id: input.id }, data: { name: input.name, nameEn } });
    ctx.audit({
      entityId: before.id,
      entityRef: before.code,
      before: { name: before.name, nameEn: before.nameEn },
      after: { name: input.name, nameEn },
    });
  },
});

export async function renameUserAccount(id: string, input: { name: string; nameEn?: string | null }): Promise<void> {
  await renameCmd({ id, ...input });
}

export type PostableAccount = { id: string; code: string; name: string; nameEn: string | null; type: LedgerAccountType };

/** Every account a manual entry may use: all non-control accounts, created on demand. */
export async function postableAccounts(): Promise<PostableAccount[]> {
  await enforce("books:read");
  await ensureChart(prisma);
  return prisma.ledgerAccount.findMany({
    where: { isControl: false },
    orderBy: { code: "asc" },
    select: { id: true, code: true, name: true, nameEn: true, type: true },
  });
}
