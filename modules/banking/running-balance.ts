import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";

// ---------------------------------------------------------------------------
// The statement's balance column, computed at READ time.
//
// `AccountTransaction.balanceAfter` is a running balance in INSERTION order —
// `postTransaction` reads the live `BankAccount.balance` and adds the delta. The
// ledger is READ in valueDate order, so the moment anything is backdated every
// intermediate stored value is wrong (spec §3.1). `CreditEntry.balanceAfter` is
// refused for exactly this reason in modules/third-parties/statement.ts; this is
// the same decision applied to the cash ledger.
//
// The balance is accumulated over ALL of the account's rows, never the filtered
// or searched subset: a running balance across only the rows matching "salary"
// would be fiction. So the window runs over the unfiltered ledger and only the
// page's ids are projected out of it.
// ---------------------------------------------------------------------------

/**
 * Running balance for each of `ids`, accumulated in valueDate order over the
 * whole of each row's account.
 *
 * `accountIds` bounds the inner scan. It partitions rather than filters to a
 * single account because `listTransactions` accepts an optional accountId — a
 * ledger spanning accounts must still give each row its own account's balance.
 */
export async function runningBalances(
  ids: string[],
  accountIds: string[],
): Promise<Map<string, Prisma.Decimal>> {
  if (ids.length === 0 || accountIds.length === 0) return new Map();

  // `numeric` comes back from the driver as a string, not a Decimal — raw
  // queries bypass Prisma's result deserialization, so it is wrapped by hand.
  const rows = await prisma.$queryRaw<{ id: string; running: string | number }[]>`
    SELECT t.id, t.running FROM (
      SELECT id,
             SUM("amountDelta") OVER (
               PARTITION BY "accountId"
               ORDER BY "valueDate", "createdAt", "id"
               ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
             ) AS running
      FROM "AccountTransaction"
      WHERE "accountId" IN (${Prisma.join(accountIds)})
    ) t
    WHERE t.id IN (${Prisma.join(ids)})
  `;

  return new Map(rows.map((row) => [row.id, new Prisma.Decimal(row.running)]));
}

/**
 * Attach `runningBalance` to a page of ledger rows. One extra query per page.
 *
 * A row whose balance somehow did not come back gets zero rather than being
 * dropped: a missing line on a statement is worse than a visibly wrong number.
 */
export async function withRunningBalance<T extends { id: string; accountId: string }>(
  rows: T[],
): Promise<(T & { runningBalance: Prisma.Decimal })[]> {
  const balances = await runningBalances(
    rows.map((row) => row.id),
    [...new Set(rows.map((row) => row.accountId))],
  );
  return rows.map((row) => ({
    ...row,
    runningBalance: balances.get(row.id) ?? new Prisma.Decimal(0),
  }));
}
