# Manual transactions & the running-balance fix

**Date:** 2026-08-25
**Status:** Approved design, not yet implemented
**Modules:** `banking`, `third-parties`

---

## 1. Why

A client already running in production needs to set starting balances for his
bank accounts and for his third parties, and needs a way to correct a balance
when reality and the books disagree. He asked for "a button that adds a
transaction anywhere". Today the ledger is strictly document-driven: every
`AccountTransaction` is posted by an invoice, expense, transfer, payslip or
loan, and there is no user-facing way to write one by hand.

The gap is real, and one half of it is a hard blocker:

- `BankAccount.openingBalance` exists, but the account is already live. Changing
  it now would silently shift the ledger underneath existing rows.
- `ThirdParty` has **no** opening-balance field at all. The `opening` figure on a
  party statement is a computed sum of prior entries, not a stored starting
  position. A customer who owed money before go-live cannot be expressed today
  except by inventing a fake invoice.

The governing principle for the whole design:

> **You can always add. You can never change.**

Blocking *edits* to history is what preserves auditability. Blocking *additions*
does not produce integrity — it produces fabricated documents, because a user
who needs a balance corrected and has no honest mechanism will invent a
dishonest one. A row labelled "adjustment: cash count short 20, reason: unknown"
is strictly better than a fictional expense.

---

## 2. Decisions taken

| # | Decision |
|---|---|
| D1 | Manual entry is allowed, but every manual row must declare **what kind of thing it is**. A required discriminator, not a free-form amount. |
| D2 | A manual receipt/payment naming a counterparty posts the cash leg **and** the credit leg atomically. The two sides can never be typed independently. |
| D3 | Manual settlement may not consume invoice-backed debt. See §4.4. |
| D4 | Third-party opening balances are a new `OPENING` `CreditEntry`, not a new column. |
| D5 | Adjustments are excluded from profit and expense reporting, and are visibly marked in the ledger. |
| D6 | Rows remain immutable. No edit, no delete. Corrections are reversing rows, as `reverseTransfer` and `reverseLoan` already do. |
| D7 | The running-balance fix (Phase 1) ships **first, on its own branch**, before any manual-entry work. |

---

## 3. Phase 1 — Running balance computed at read time

### 3.1 The defect

`postTransaction` (`modules/banking/service.ts:132`) writes:

```ts
const balanceAfter = account.balance.plus(args.amountDelta);
```

`account.balance` is the balance **now**, at insertion time. The value is
therefore a running balance in *insertion* order, stored on a row that is read
in *value-date* order.

Every row in the system today is created at the moment the money moves, so
insertion order and date order coincide and the defect cannot fire. It fires the
moment anything is backdated.

Worked example — an account holding 900 after three rows, then a forgotten
withdrawal of 500 dated back to Jan 20 is added:

| Date | amountDelta | stored balanceAfter | truth |
|---|---|---|---|
| Jan 5 | +1,000 | 1,000 | 1,000 |
| **Jan 20** | **−500** | **400** | **500** |
| Feb 10 | −300 | 700 | 200 |
| Mar 1 | +200 | 900 | 400 |

The closing balance stays correct. Every intermediate line is wrong, and the
column moves *up* on a row that took money out. Nothing throws, nothing warns,
no test fails — it is only visible to a human reading a statement.

`modules/banking/transaction-columns.tsx:117` prints this stored value.

### 3.2 The precedent

`modules/third-parties/statement.ts` already refuses to read
`CreditEntry.balanceAfter` for exactly this reason, and documents why at length.
Phase 1 applies the same decision to the cash ledger. Two ledgers in one
codebase disagreeing about whether a stored running balance can be trusted is a
trap for whoever touches this next.

### 3.3 Invariant this relies on

`createAccount` posts the opening balance as an `OPENING` transaction row, and
`toAccountData` deliberately omits `openingBalance`, so `updateAccount` cannot
change it. Therefore:

> **Σ `amountDelta` over an account's rows == `BankAccount.balance`.**

The running balance needs no separate starting offset. A regression test must
assert this invariant directly.

### 3.4 Ordering

The table currently orders by `createdAt desc` while displaying `valueDate` in
the date column — already two orderings in one view. A running balance is only
meaningful in one.

- `TXN_SORTABLE` becomes `["valueDate"]` (was `["createdAt"]`).
- Default sort `{ field: "valueDate", dir: "desc" }`.
- Stable tiebreak on equal `valueDate`: `createdAt`, then `id`. Two rows dated
  the same day must have a deterministic order or the balance column flickers
  between page loads.

### 3.5 Computing the column

The running balance must be computed over **all** of the account's rows, never
over the filtered or searched subset. A search for "salary" that produced a
running balance across only salary rows would be fiction.

One extra query per page, using a Postgres window function over the unfiltered
set (`$queryRaw` has precedent — `modules/invoices/service.ts:947`,
`modules/third-parties/service.ts:89`, `lib/sequence.ts:116`):

```sql
SELECT id, running FROM (
  SELECT id,
         SUM("amountDelta") OVER (
           ORDER BY "valueDate", "createdAt", "id"
           ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
         ) AS running
  FROM "AccountTransaction"
  WHERE "accountId" = $1
) t
WHERE id = ANY($2)
```

`listTransactions` fetches the page as it does today, then resolves the running
balance for that page's ids in one call and attaches it to each row as
`runningBalance`. Correct under any filter, any search, any page.

`TransactionRow` gains `runningBalance: Prisma.Decimal`. The balance column
renders `runningBalance`; `balanceAfter` is no longer read by any UI.

### 3.6 The stored `balanceAfter` column

**Keep it. Stop reading it.**

It is a truthful record of what the denormalized `BankAccount.balance` was when
the row was written, which makes it useful for detecting drift between the
ledger and the cached balance. Dropping it is a destructive migration for no
gain. Mirroring `statement.ts`, add a schema comment stating plainly that it is
an *insertion-order* value, is not the statement balance, and must not be
displayed.

### 3.7 Export

`lib/export/registry.ts:346` reuses `transactionColumns`, so the export follows
automatically once the column reads `runningBalance` — but the export runs
`getTransactions` over the full result set, so the window query must be applied
there too, not only to the paged view.

### 3.8 Tests (`tests/banking/ledger.test.ts`)

1. Σ `amountDelta` == `BankAccount.balance` after a mixed sequence.
2. Running balance matches stored `balanceAfter` when no row is backdated (the
   no-regression case).
3. Insert a backdated row; every subsequent row's running balance is correct and
   the stored `balanceAfter` values are now known-stale.
4. Running balance is unchanged by an active search filter.
5. Two rows on the same `valueDate` order deterministically across repeated
   reads.
6. Page 2 of a paged ledger continues page 1's balance exactly.

---

## 4. Phase 2 — Manual transactions

### 4.1 The four kinds

One "Add transaction" action on the account detail page. The first field is a
required discriminator; the rest of the form follows from it.

| Kind | Cash leg | Credit leg | Rules |
|---|---|---|---|
| **Starting balance** (رصيد أول المدة) | `OPENING`, signed | — | Must be dated on or before the account's earliest existing row. One per account. `allowNegative: true`. |
| **Received from someone** | money in | `SETTLEMENT`, reduces a `RECEIVABLE` | Counterparty required. Capped by §4.4. |
| **Paid to someone** | money out | `SETTLEMENT`, reduces a `PAYABLE` | Counterparty required. Capped by §4.4. |
| **Adjustment** | `ADJUSTMENT`, signed | — | Reason required, non-blank. Separate permission. |

All four post `sourceType: "MANUAL"` — already an anticipated value in the
schema comment on `AccountTransaction.sourceType`.

"One per account" is enforced against the ledger, not the form: reject if an
`OPENING` row already exists for that account. An account created with a zero
opening balance has no such row (`createAccount` skips the post when the opening
is zero), so it may still receive a manual starting balance — which is exactly
the migrating client's case.

### 4.2 Schema changes

One migration:

- `CreditEntryType` — add `OPENING`.
- `AccountTxnType` — **reuse the existing `OPENING`**. A starting balance typed
  by hand and one typed into the create-account form are the same fact, and
  splitting them would fork every reporting filter that already excludes
  `OPENING`.

No new tables, no new columns.

### 4.3 Service

New file `modules/banking/manual.ts`. `service.ts` is already 2,093 lines and
this is a coherent unit with its own boundary.

```ts
postManualTransaction(input: ManualTxnInput)
```

Branches on kind, opens one `prisma.$transaction`, and calls the existing
`postTransaction` / `postCreditEntry`. It coordinates; it contains no new
posting logic and no new balance arithmetic.

Validation lives in `modules/banking/schema.ts` as a zod discriminated union on
`kind`, reusing the existing `money`, `text`, `currency`, `direction` helpers.
One server action in `modules/banking/actions.ts` following the established
pattern.

### 4.4 The invoice-backed debt guard

**The most important rule in Phase 2.**

Invoices track their own `paidAmount` through `PaymentAllocation` rows
(`prisma/schema/invoices.prisma:379`). A `CreditEntry` settlement moves the
*party's* balance and touches no invoice. So an unguarded "received 8,000 from
customer X" would zero X's balance while leaving three invoices reading UNPAID
forever — the precise drift this feature exists to prevent.

Therefore a manual settlement may only consume debt that is **not** backed by an
open invoice.

The dialog needs a query returning, for a party + currency + direction:

- total outstanding on the credit ledger
- how much of it is attributable to open invoices, with their refs and ids
- the remainder — the manually settleable amount

If the typed amount exceeds the remainder, the form blocks and names the
invoices, with links, saying to record those as invoice payments so the invoices
close too. The service enforces the same cap independently; the form is a
courtesy, the service is the rule.

### 4.5 Third-party opening balances

A separate entry point on the third-party detail page — "Set opening balance" —
because no cash moves and it therefore has no business on a bank account screen.

Posts one `CreditEntry` of type `OPENING` for a given currency and direction,
dated on or before that party's earliest entry. One per
(party, currency, direction).

`statement.ts` already accumulates in `valueDate` order from a computed opening,
so the row slots in with **no changes to the statement builder at all**. The
existing `resolveRefs` fall-through returns `null` for unknown source types, so
an unlinked `OPENING` row degrades to a row without a link rather than breaking
the statement.

### 4.6 Permissions

Two, so the everyday one can be delegated and the dangerous one cannot:

- `banking:manual-entry` — starting balance, received from, paid to.
- `banking:adjust` — adjustments only.

Seeded in `prisma/seed-rbac.ts`, enforced via `lib/rbac/enforce.ts` in the
service and gated in the UI via `can()`.

### 4.7 Reporting exclusions

`ADJUSTMENT` and `OPENING` rows move a balance but are not income or expense.
They must be excluded from:

- `getCashFlowThisMonth`
- expense reporting and any `ExpenseCategory` rollup
- any dashboard figure summing `amountDeltaBase`

`sumCashByCurrency` reads balances, which legitimately include these rows —
verify rather than assume.

This is a handful of `where` clauses, but finding every one is the tedious part
and the easiest place to leave a bug. Enumerate the call sites explicitly during
implementation rather than fixing them as they are noticed.

### 4.8 UI

- One dialog on `app/(app)/banking/[id]/page.tsx`, launched from `PageHeader`
  `actions`, gated on the two permissions.
- One dialog on the third-party detail page.
- `transaction-columns.tsx`: a visible marker distinguishing manual rows from
  document-backed ones. A user must be able to see at a glance how much of a
  balance was asserted rather than earned.
- Arabic primary, English secondary, per the module's existing dictionaries.

### 4.9 Tests

1. Each of the four kinds posts exactly the rows it should, and no others.
2. A manual receipt moves cash and credit atomically; failure on either leg rolls
   both back.
3. Settlement exceeding the non-invoice remainder is rejected (§4.4).
4. A starting balance dated after an existing row is rejected.
5. A second starting balance on the same account is rejected.
6. An adjustment with a blank reason is rejected.
7. A party `OPENING` entry appears as the first line of that party's statement
   with the correct running balance after it.
8. Adjustments do not appear in cash-flow or expense reporting.
9. Each permission is enforced independently at the service layer.

---

## 5. Explicitly out of scope

Worth stating to the client, because these are what he will test first:

- **No editing an existing row.** Ever. Corrections are reversing rows.
- **No deleting a row.**
- **No manual entry into a closed period**, once period closing exists.
- **Adjustments always look like adjustments.** A typed number never gets to
  look like an earned one.

He can fix any number he wants. He cannot make it look as though it was always
that way.

---

## 6. Open questions

1. **Reversing a manual row.** `reverseTransfer` and `reverseLoan` set a
   precedent (a linked reversal document, `@unique` to block double-reversal).
   Manual rows should get the same, but it is not designed here. Decide before
   implementing Phase 2, because the client *will* mistype an amount on day one.
2. **Bulk migration import.** This design covers one row at a time. If the client
   has hundreds of historical rows, a CSV import over the same
   `postManualTransaction` entry point is the natural follow-up — deliberately
   not designed here.
