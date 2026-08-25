# Running Balance Implementation Plan (Phase 1)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stop displaying the insertion-order `AccountTransaction.balanceAfter` and show a running balance computed at read time in `valueDate` order, so a backdated row can never corrupt the statement column.

**Architecture:** A new focused module `modules/banking/running-balance.ts` runs one Postgres window function over an account's *unfiltered* ledger and returns the running balance for a given page of row ids. `listTransactions` fetches its page as it does today, then attaches `runningBalance` to each row. The stored `balanceAfter` column stays in the database (it truthfully records what the denormalized `BankAccount.balance` was at insertion time) but is no longer read by any UI. The ledger's sort allowlist moves from `createdAt` to `valueDate`, with `createdAt` then `id` as stable tiebreaks.

**Tech Stack:** Next.js 16 (App Router, Server Components + Server Actions), Prisma 7 (`lib/generated/prisma/client`), PostgreSQL, Vitest 3 (integration tests against a real database), Tailwind 4.

**Spec:** `docs/superpowers/specs/2026-08-25-manual-transactions-design.md` — §3 (Phase 1) and decision D7.

## Global Constraints

- **D7:** Phase 1 ships **first, on its own branch**, before any manual-entry work. This plan contains no manual-entry code.
- **D6:** Ledger rows remain immutable. This phase adds no writes at all — it is read-path only, plus one schema *comment*.
- The invariant this phase relies on: **Σ `amountDelta` over an account's rows == `BankAccount.balance`** (spec §3.3). It holds because `createAccount` posts the opening balance as an `OPENING` row and `toAccountData` omits `openingBalance` so `updateAccount` cannot change it.
- The running balance must be computed over **all** of an account's rows, never over the filtered/searched/paged subset (spec §3.5).
- Money is `Decimal(16,2)`; never convert a money value to `number` for arithmetic. Use `Prisma.Decimal`.
- Tests are integration tests against a real PostgreSQL database (`.env.test`), run serially. `resetDb()` in `beforeEach`, `asSuperAdmin()` for the viewer.
- Test command: `pnpm vitest run <path>`. Full suite: `pnpm test`. Lint: `pnpm lint`.
- Arabic is the primary UI language, English secondary — but this phase adds no new user-visible strings.

---

## File Structure

| File | Responsibility |
|---|---|
| `modules/banking/running-balance.ts` *(new)* | The window-function query and the `withRunningBalance` attach helper. Sole owner of the raw SQL. |
| `modules/banking/service.ts` *(modify)* | `TXN_SORTABLE`, `LedgerRow` type, `listTransactions` ordering + attach. |
| `modules/banking/transaction-columns.tsx` *(modify)* | Balance column reads `runningBalance`; column type becomes `LedgerRow`. |
| `modules/banking/components/ledger-history.tsx` *(modify)* | Drops its balance column (see Task 5 rationale). |
| `app/(app)/banking/[id]/page.tsx` *(modify)* | Default sort `valueDate desc`. |
| `lib/export/registry.ts` *(modify)* | `account-transactions` default sort + row type. |
| `prisma/schema/banking.prisma` *(modify)* | Schema comment on `balanceAfter`. Comment only — **no migration**. |
| `tests/banking/ledger.test.ts` *(modify)* | The six regression tests from spec §3.8. |

---

## Task 1: The window-function query

**Files:**
- Create: `modules/banking/running-balance.ts`
- Test: `tests/banking/ledger.test.ts` (new `describe("running balance")` block appended at the end of the top-level `describe("cash ledger")`)

**Interfaces:**
- Consumes: `prisma` from `@/lib/prisma`, `Prisma` from `@/lib/generated/prisma/client`.
- Produces:
  - `runningBalances(ids: string[], accountIds: string[]): Promise<Map<string, Prisma.Decimal>>`
  - `withRunningBalance<T extends { id: string; accountId: string }>(rows: T[]): Promise<(T & { runningBalance: Prisma.Decimal })[]>`

**Note on a deliberate deviation from the spec's SQL.** Spec §3.5 shows the query scoped to a single `accountId = $1`. `listTransactions` takes `accountId` as *optional*, so this implementation partitions by `accountId` and restricts the inner scan to the accounts actually present on the page. That is identical for the single-account case (the only one the UI exercises today) and correct rather than wrong if an all-accounts ledger is ever added.

- [ ] **Step 1: Write the failing test**

Append this block inside the existing top-level `describe("cash ledger", ...)` in `tests/banking/ledger.test.ts`, after the `describe("createTransfer", ...)` block. Add the import at the top of the file:

```ts
import { withRunningBalance } from "@/modules/banking/running-balance";
```

```ts
  describe("running balance", () => {
    // Spec §3.3: the running balance needs no separate starting offset because
    // the opening balance is itself a ledger row.
    it("sums amountDelta to exactly the denormalized account balance", async () => {
      const created = await createAccount(account({ openingBalance: "1000" }));
      for (const delta of [dec(-500), dec(-300), dec(200)]) {
        await prisma.$transaction((tx) =>
          postTransaction(tx, { accountId: created.id, type: "ADJUSTMENT", amountDelta: delta }),
        );
      }
      expect((await ledgerSum(created.id)).equals(await balanceOf(created.id))).toBe(true);
    });

    it("matches the stored balanceAfter when nothing is backdated", async () => {
      const created = await createAccount(account({ openingBalance: "1000" }));
      for (const delta of [dec(-500), dec(-300), dec(200)]) {
        await prisma.$transaction((tx) =>
          postTransaction(tx, { accountId: created.id, type: "ADJUSTMENT", amountDelta: delta }),
        );
      }
      const rows = await prisma.accountTransaction.findMany({
        where: { accountId: created.id },
        orderBy: [{ valueDate: "asc" }, { createdAt: "asc" }, { id: "asc" }],
        select: { id: true, accountId: true, balanceAfter: true },
      });
      const withBalance = await withRunningBalance(rows);
      for (const row of withBalance) {
        expect(row.runningBalance.equals(row.balanceAfter)).toBe(true);
      }
    });
  });
```

- [ ] **Step 2: Run test to verify it fails**

```bash
pnpm vitest run tests/banking/ledger.test.ts -t "running balance"
```

Expected: FAIL — `Failed to resolve import "@/modules/banking/running-balance"`.

- [ ] **Step 3: Write the implementation**

Create `modules/banking/running-balance.ts`:

```ts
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
```

- [ ] **Step 4: Run test to verify it passes**

```bash
pnpm vitest run tests/banking/ledger.test.ts -t "running balance"
```

Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add modules/banking/running-balance.ts tests/banking/ledger.test.ts && git commit -m "feat(banking): compute the ledger running balance with a window function"
```

---

## Task 2: Order the ledger by valueDate and attach the balance

**Files:**
- Modify: `modules/banking/service.ts:77` (`TXN_SORTABLE`), `modules/banking/service.ts:437-470` (`TransactionRow`, `listTransactions`)
- Test: `tests/banking/ledger.test.ts`

**Interfaces:**
- Consumes: `withRunningBalance` from Task 1.
- Produces:
  - `export const TXN_SORTABLE = ["valueDate"] as const;`
  - `export type LedgerRow = TransactionRow & { runningBalance: Prisma.Decimal };`
  - `listTransactions(...): Promise<{ rows: LedgerRow[]; total: number }>`

- [ ] **Step 1: Write the failing tests**

Append to the `describe("running balance", ...)` block in `tests/banking/ledger.test.ts`. Add these imports at the top of the file:

```ts
import { listTransactions } from "@/modules/banking/service";
```

```ts
    // Spec §3.1: the worked example. A forgotten withdrawal backdated into the
    // middle of the ledger. The closing balance stays right; every intermediate
    // stored balanceAfter is now stale, and the computed column is not.
    it("is correct after a backdated row, where balanceAfter is now stale", async () => {
      const created = await createAccount(account());
      const post = (amount: Prisma.Decimal, valueDate: Date) =>
        prisma.$transaction((tx) =>
          postTransaction(tx, {
            accountId: created.id,
            type: "ADJUSTMENT",
            amountDelta: amount,
            valueDate,
            allowNegative: true,
          }),
        );

      await post(dec(1000), new Date("2026-01-05"));
      await post(dec(-300), new Date("2026-02-10"));
      await post(dec(200), new Date("2026-03-01"));
      const backdated = await post(dec(-500), new Date("2026-01-20"));

      const { rows } = await listTransactions({
        page: 1,
        pageSize: 20,
        q: "",
        sort: { field: "valueDate", dir: "asc" },
        accountId: created.id,
      });

      expect(rows.map((r) => r.runningBalance.toString())).toEqual([
        "1000", "500", "200", "400",
      ]);
      // The stored column was written in INSERTION order and is wrong now.
      const stale = rows.find((r) => r.id === backdated.id)!;
      expect(stale.balanceAfter.equals(dec(400))).toBe(true);
      expect(stale.runningBalance.equals(dec(500))).toBe(true);
      // ...but the closing balance is still right, which is why nothing threw.
      expect((await balanceOf(created.id)).equals(dec(400))).toBe(true);
    });

    // Spec §3.5: the balance accumulates over ALL rows, not the search subset.
    it("is unchanged by an active search filter", async () => {
      const created = await createAccount(account({ openingBalance: "1000" }));
      await prisma.$transaction((tx) =>
        postTransaction(tx, {
          accountId: created.id,
          type: "ADJUSTMENT",
          amountDelta: dec(-400),
          description: "rent",
        }),
      );
      await prisma.$transaction((tx) =>
        postTransaction(tx, {
          accountId: created.id,
          type: "ADJUSTMENT",
          amountDelta: dec(-100),
          description: "salary",
        }),
      );

      const base = { page: 1, pageSize: 20, q: "", sort: null, accountId: created.id };
      const all = await listTransactions(base);
      const filtered = await listTransactions({ ...base, q: "salary" });

      expect(filtered.rows).toHaveLength(1);
      const unfiltered = all.rows.find((r) => r.id === filtered.rows[0].id)!;
      expect(filtered.rows[0].runningBalance.equals(unfiltered.runningBalance)).toBe(true);
      expect(filtered.rows[0].runningBalance.equals(dec(500))).toBe(true);
    });

    // Spec §3.4: without a deterministic tiebreak the column flickers.
    it("orders two rows on the same valueDate deterministically", async () => {
      const created = await createAccount(account({ openingBalance: "100" }));
      const day = new Date("2026-04-01");
      for (const delta of [dec(10), dec(20), dec(30)]) {
        await prisma.$transaction((tx) =>
          postTransaction(tx, {
            accountId: created.id,
            type: "ADJUSTMENT",
            amountDelta: delta,
            valueDate: day,
          }),
        );
      }
      const params = {
        page: 1,
        pageSize: 20,
        q: "",
        sort: { field: "valueDate", dir: "asc" as const },
        accountId: created.id,
      };
      const first = await listTransactions(params);
      const second = await listTransactions(params);
      expect(first.rows.map((r) => r.id)).toEqual(second.rows.map((r) => r.id));
      expect(first.rows.map((r) => r.runningBalance.toString())).toEqual(
        second.rows.map((r) => r.runningBalance.toString()),
      );
    });

    // Spec §3.8.6: page 2 continues page 1 exactly, because the window runs over
    // the whole ledger and not over the page.
    it("continues the balance across pages", async () => {
      const created = await createAccount(account({ openingBalance: "1000" }));
      for (let i = 0; i < 5; i++) {
        await prisma.$transaction((tx) =>
          postTransaction(tx, {
            accountId: created.id,
            type: "ADJUSTMENT",
            amountDelta: dec(-10),
            valueDate: new Date(2026, 4, i + 2),
          }),
        );
      }
      const base = {
        pageSize: 2,
        q: "",
        sort: { field: "valueDate", dir: "asc" as const },
        accountId: created.id,
      };
      const p1 = await listTransactions({ ...base, page: 1 });
      const p2 = await listTransactions({ ...base, page: 2 });

      expect(p1.rows.map((r) => r.runningBalance.toString())).toEqual(["1000", "990"]);
      expect(p2.rows.map((r) => r.runningBalance.toString())).toEqual(["980", "970"]);
    });
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
pnpm vitest run tests/banking/ledger.test.ts -t "running balance"
```

Expected: FAIL — `Property 'runningBalance' does not exist` / the backdated case returns insertion-order values.

- [ ] **Step 3: Change `TXN_SORTABLE`**

In `modules/banking/service.ts`, replace line 77:

```ts
export const TXN_SORTABLE = ["createdAt"] as const;
```

with:

```ts
// valueDate, not createdAt: the table shows the value date and carries a running
// balance, and a running balance is only meaningful in ONE ordering (spec §3.4).
export const TXN_SORTABLE = ["valueDate"] as const;
```

- [ ] **Step 4: Add `LedgerRow` and rewrite `listTransactions`**

In `modules/banking/service.ts`, add the import near the other local imports at the top of the file:

```ts
import { withRunningBalance } from "./running-balance";
```

Then, immediately after the existing `TransactionRow` type (line ~437-439), add:

```ts
/**
 * A ledger row as the UI sees it: the stored row plus the running balance
 * computed at read time (see modules/banking/running-balance.ts). The balance
 * column renders `runningBalance`; `balanceAfter` is not read by any UI.
 */
export type LedgerRow = TransactionRow & { runningBalance: Prisma.Decimal };
```

Replace the body of `listTransactions` (line ~441-470) with:

```ts
export async function listTransactions(
  params: ListParams & { accountId?: string; type?: AccountTxnType },
): Promise<{ rows: LedgerRow[]; total: number }> {
  await enforce("banking:read");
  const where: Prisma.AccountTransactionWhereInput = {};
  if (params.accountId) where.accountId = params.accountId;
  if (params.type) where.type = params.type;
  const search = searchWhere(params.q, (t) => [
    // The voucher number first: somebody searching here is usually holding the
    // printed سند and typing what is on it.
    { ref: contains(t) },
    { description: contains(t) },
    { counterparty: { name: contains(t) } },
  ]);
  if (search) where.AND = search.AND;

  // TXN_SORTABLE allows only valueDate, so the direction is the only free
  // variable. createdAt then id break ties: two rows dated the same day must
  // have a deterministic order or the balance column flickers between loads.
  const dir = params.sort?.dir ?? "desc";

  const [rows, total] = await Promise.all([
    prisma.accountTransaction.findMany({
      where,
      orderBy: [{ valueDate: dir }, { createdAt: dir }, { id: dir }],
      skip: offset(params),
      take: params.pageSize,
      include: txnInclude,
    }),
    prisma.accountTransaction.count({ where }),
  ]);

  return { rows: await withRunningBalance(rows), total };
}
```

- [ ] **Step 5: Run the tests**

```bash
pnpm vitest run tests/banking/ledger.test.ts
```

Expected: PASS (all, including the pre-existing ledger tests).

- [ ] **Step 6: Commit**

```bash
git add modules/banking/service.ts tests/banking/ledger.test.ts && git commit -m "feat(banking): order the cash ledger by valueDate and attach a running balance"
```

---

## Task 3: Render `runningBalance` in the ledger table and export

**Files:**
- Modify: `modules/banking/transaction-columns.tsx:7`, `:24-27`, `:109-121`
- Modify: `app/(app)/banking/[id]/page.tsx:54-57`, `:16`, `:190-191`
- Modify: `lib/export/registry.ts:345-361`

**Interfaces:**
- Consumes: `LedgerRow` from Task 2.
- Produces: `transactionColumns({ showAccount? }): Column<LedgerRow>[]`

- [ ] **Step 1: Retype the columns and read `runningBalance`**

In `modules/banking/transaction-columns.tsx`:

Change the type import on line 7:

```ts
import type { LedgerRow } from "./service";
```

Change the `typeLabel` signature (line 14):

```ts
const typeLabel = (v: LedgerRow["type"], locale: "en" | "ar") =>
```

Change the function signature and the local array (lines 24-27):

```ts
export function transactionColumns({
  showAccount = true,
}: { showAccount?: boolean } = {}): Column<LedgerRow>[] {
  const cols: Column<LedgerRow>[] = [
```

Replace the `balance` column (lines ~109-121) with:

```ts
    {
      // The running balance, accumulated in valueDate order over the whole
      // account at read time. NOT the stored `balanceAfter` — that is an
      // insertion-order value and is wrong the moment a row is backdated
      // (spec §3.6, and see modules/banking/running-balance.ts).
      id: "balance",
      header: header("balance"),
      align: "end",
      cell: (row, { locale }) => (
        <span className="tabular-nums text-muted-foreground">
          {formatMoney(row.runningBalance, row.account.currency, locale)}
        </span>
      ),
      exportValue: (row) => decimalToNumber(row.runningBalance),
      exportFormat: "money",
    },
```

- [ ] **Step 2: Update the account detail page's default sort**

In `app/(app)/banking/[id]/page.tsx`, change the type import on line 16 from `type TransactionRow` to `type LedgerRow`, change the cast on line 191 from `rows as TransactionRow[]` to `rows as LedgerRow[]`, and replace lines 54-57:

```ts
  const listParams = parseListParams(raw, {
    sortable: TXN_SORTABLE,
    defaultSort: { field: "valueDate", dir: "desc" },
  });
```

- [ ] **Step 3: Update the export registry**

In `lib/export/registry.ts`, line 78, change `type TransactionRow` to `type LedgerRow` in the import from `@/modules/banking/service`. Then in the `"account-transactions"` definition replace the `defaultSort` and the `exportOnlyColumn` generic:

```ts
    defaultSort: { field: "valueDate", dir: "desc" },
    columns: () => [
      ...transactionColumns({ showAccount: true }),
      exportOnlyColumn<LedgerRow>({
        id: "currency",
        header: CURRENCY,
        exportValue: (row) => row.account.currency,
      }),
    ],
```

The export loader already calls `getTransactions`, which now attaches the running balance over the full result set — spec §3.7 is satisfied by that single change, with no separate code path.

- [ ] **Step 4: Verify it type-checks and lints**

```bash
pnpm lint
```

Expected: no errors. (`tsc` runs as part of `next build`; `pnpm lint` with `eslint-config-next` surfaces type-aware errors on these files. If you want a hard type check, run `pnpm exec tsc --noEmit`.)

- [ ] **Step 5: Run the whole banking suite**

```bash
pnpm vitest run tests/banking tests/export
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add modules/banking/transaction-columns.tsx "app/(app)/banking/[id]/page.tsx" lib/export/registry.ts && git commit -m "feat(banking): render the computed running balance in the ledger and export"
```

---

## Task 4: Document the stored `balanceAfter` column

**Files:**
- Modify: `prisma/schema/banking.prisma` (the `balanceAfter` field on `AccountTransaction`)

**Interfaces:**
- Consumes: nothing. Produces: nothing. This is a comment, and it is the artefact that stops the next person re-reading the column.

**No migration.** A `//` comment in a Prisma schema is not a database object and generates no SQL. Do not run `prisma migrate dev` for this task.

- [ ] **Step 1: Replace the field's comment**

In `prisma/schema/banking.prisma`, on `model AccountTransaction`, replace:

```prisma
  balanceAfter Decimal @db.Decimal(16, 2) // running balance after this row
```

with:

```prisma
  // The account's denormalized balance at the moment this row was INSERTED.
  //
  // NOT the statement balance, and NOT displayed. `postTransaction` computes it
  // from the live `BankAccount.balance`, so it is a running balance in insertion
  // order — while the ledger is read in `valueDate` order. The two coincide only
  // while nothing is backdated. `modules/third-parties/statement.ts` refuses
  // `CreditEntry.balanceAfter` for exactly this reason; the cash ledger does the
  // same, and computes its balance at read time in
  // `modules/banking/running-balance.ts`.
  //
  // Kept, not dropped: it is a truthful record of what the cached balance was
  // when the row was written, which makes it the way to detect drift between the
  // ledger and `BankAccount.balance`.
  balanceAfter Decimal @db.Decimal(16, 2)
```

- [ ] **Step 2: Verify the schema still parses and the client is unchanged**

```bash
pnpm prisma validate
```

Expected: "The schema at prisma/schema is valid 🚀". Confirm `git status` shows no new directory under `prisma/migrations`.

- [ ] **Step 3: Commit**

```bash
git add prisma/schema/banking.prisma && git commit -m "docs(banking): state that balanceAfter is an insertion-order value and must not be displayed"
```

---

## Task 5: Stop `LedgerHistory` displaying `balanceAfter`

**Files:**
- Modify: `modules/banking/components/ledger-history.tsx:36-40`, `:66-70`

**Interfaces:**
- Consumes: `TransactionRow` (unchanged — this component is fed by `listSourceTransactions`, which returns plain rows).
- Produces: nothing.

**Why this task exists.** `LedgerHistory` is the cash-movements table on an expense/loan/transfer detail page, fed by `getSourceTransactions`. It currently prints `row.balanceAfter`, which §3.6 says must not be displayed. It cannot show a running balance instead: its rows are the payments of *one document* and may span several accounts, so a running column there would be meaningless in any ordering. The column is therefore removed rather than converted. The amount column — the thing a reader actually wants from a document's payment history — stays.

- [ ] **Step 1: Remove the balance header**

In `modules/banking/components/ledger-history.tsx`, delete this line from the `<thead>`:

```tsx
                <th className="px-4 py-3 text-end text-base font-semibold">{t.txn.columns.balance}</th>
```

- [ ] **Step 2: Remove the balance cell**

Delete this `<td>` from the row body:

```tsx
                    <td className="px-4 py-3.5 text-end tabular-nums text-muted-foreground">
                      {formatMoney(row.balanceAfter, row.account.currency, locale)}
                    </td>
```

- [ ] **Step 3: Confirm nothing else reads `balanceAfter` in the UI**

```bash
grep -rn "balanceAfter" modules app lib --include=*.ts --include=*.tsx | grep -v generated
```

Expected: hits only in `modules/banking/service.ts` (where `postTransaction` and `postCreditEntry` write it), `modules/third-parties/statement.ts` (in the comment explaining why it is not read), and `tests/`. No `.tsx` hits.

- [ ] **Step 4: Lint and run the suite**

```bash
pnpm lint && pnpm test
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add modules/banking/components/ledger-history.tsx && git commit -m "refactor(banking): drop the insertion-order balance column from a document's cash history"
```

---

## Task 6: Verify the whole phase against the spec's worked example

**Files:** none modified — this is the gate before merging.

- [ ] **Step 1: Full suite**

```bash
pnpm test
```

Expected: PASS, no skipped banking tests.

- [ ] **Step 2: Lint and type check**

```bash
pnpm lint && pnpm exec tsc --noEmit
```

Expected: clean.

- [ ] **Step 3: Confirm the six spec §3.8 tests exist**

```bash
pnpm vitest run tests/banking/ledger.test.ts --reporter=verbose
```

Expected: the reporter lists, under `running balance`:
1. sums amountDelta to exactly the denormalized account balance
2. matches the stored balanceAfter when nothing is backdated
3. is correct after a backdated row, where balanceAfter is now stale
4. is unchanged by an active search filter
5. orders two rows on the same valueDate deterministically
6. continues the balance across pages

- [ ] **Step 4: Manual check in the app**

```bash
pnpm dev
```

Open an account with several transactions at `/banking/<id>`. Confirm: the Balance column now descends from the account's current balance at the top (default sort is `valueDate desc`), clicking the Date header toggles the sort, and the export (`account-transactions`) carries the same balance figures as the screen.

- [ ] **Step 5: Commit anything outstanding and open the PR**

```bash
git status --short
```

Expected: clean. Phase 1 is done and Phase 2 (`docs/superpowers/plans/2026-08-25-manual-transactions.md`) may start on its own branch, per D7.
