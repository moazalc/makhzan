# Books Phase 2b: Sales and purchase posting rules Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One pure function for each sales and purchase action turns the action's stored facts into balanced journal lines. A thin `postRule` posts those lines through 2a's `postJournal`. Nothing in `modules/` calls either yet.

**Architecture:** Rules live in `lib/ledger/rules/`. Each one takes a plain facts object whose fields map one-to-one to stored columns (D8: the same functions will replay history in 2d). It returns a `RuleEntry` whose lines name accounts by key (`{ system: "receivables" }`, `{ cash: bankAccountId }`), not by id, so rules never touch the database. `postRule` resolves those keys to ids and calls `postJournal`. `reverseJournal` posts the mirror of an existing entry, for undone discounts and edited landed costs. Two small service changes make return and stock-correction movements record their cost, so their rules have a stored figure to read.

**Tech Stack:** TypeScript, `Prisma.Decimal`, Prisma 7, PostgreSQL 17, Vitest against `makhzan_test`.

**Spec:** `docs/superpowers/specs/2026-11-17-books-usd-double-entry-design.md`, "Phase 2: The journal": the **Code** (`lib/ledger/rules/`) part for the selling and buying actions, and **Goods in transit**. Built on 2a (`docs/superpowers/plans/2026-12-01-books-phase-2a-journal-foundation.md`, branch `feat/books-phase-2a-journal`). Money, salary, loan, bank and settlement rules are 2c. Shadow mode, the code that reads facts from rows, history replay and the nightly check are 2d.

## Decisions

These were agreed with the user before this plan was written (2026-12-02), or are rulings in this plan. Each can be changed at review.

1. **Nothing calls the rules yet.** Live posting starts in 2d, behind shadow mode, so a rule bug can never block a sale.
2. **Rules read stored figures only.** Every facts field names its source column in a JSDoc comment. A missing USD figure is `RuleError("MISSING_USD")` and a missing unit cost is `RuleError("MISSING_COST")`. A rule never treats a missing value as zero. 2d decides what to do with old rows that hit these.
3. **One entry per action.** A credit note's sales lines and its stock lines go in one entry. An entry's `sourceType`/`sourceId` are listed in the table below.
4. **New accounts** (in `lib/ledger/chart.ts`, created on first use like the other 20):

   | key | code | type | control | name | nameEn |
   |---|---|---|---|---|---|
   | `landedCostsToPay` | 2110 | LIABILITY | yes | تكاليف شحن مستحقة | Landed costs to pay |
   | `tax` | 2400 | LIABILITY | no | الضرائب | Tax |
   | `stockDifferences` | 5200 | EXPENSE | no | فروقات المخزون | Stock differences |

   `tax` exists because invoice lines carry a `taxRate` (default 0). Where tax is zero, no tax line is written.
5. **Which party account.** Sale side: RECEIVABLE → `receivables` and PAYABLE → `customerCredit`. Purchase side: PAYABLE → `payables` and RECEIVABLE → `receivables`. The 2d check adds them up per party, currency and direction.
6. **Revenue at validation, cost at delivery.** Issuing a sale invoice books the sale. Delivering books cost of goods sold at the stock movement's `unitCostUsd`.
7. **Counter sales** need no rule of their own. They are an issued invoice plus a delivery plus a payment. The invoice's stored `bankRateDiffUsd` is credited to `bankRateDifference`, and sales gets `subtotalUsd − bankRateDiffUsd`. A payment with no method has a null `bankRateDiffUsd`, so the gap is never booked twice.
8. **Payments.** Cash moves at the allocation's `amountUsd`. Bank rate difference and realised FX come from the allocation's stored figures. The party line is whatever is left: for a sale, `amountUsd − fxGainLossUsd − bankRateDiffUsd`; for a purchase, `amountUsd + fxGainLossUsd − bankRateDiffUsd`. That is exactly the USD the debt was booked at (`paymentFx` in `modules/invoices/service/shared.ts`), so every entry balances to the cent. Each payment cash transaction (one or many allocations) is one entry.
9. **Goods in transit.**
   - **Validating a vendor invoice:** Dr `goodsInTransit` for the product lines' share of `subtotalUsd`. Dr `cogs` for the free-text lines' share. Dr `tax` for `taxTotalUsd`. Cr `payables` for `totalUsd`. The share is split in proportion to `lineSubtotal`, so a document discount spreads evenly.
   - **Receiving goods:** Dr `stock`, Cr `goodsInTransit`, each line at `round(qty × unitCostUsd, 2)`.
   - **The receipt that completes the order** instead credits transit with everything left in it. The difference goes to `rounding` when it is $1.00 or less, otherwise to `stockDifferences`, so a real mismatch stays visible.
10. **Landed costs.**
    - **Entering:** Dr `goodsInTransit`, Cr `landedCostsToPay`, each line at its `amountUsd`.
    - **Paying:** Dr `landedCostsToPay` at the line's booked USD share. Cr cash (`CASH`) or `payables` (`VENDOR`) at the payment's `amountUsd`. The gap goes to `realisedFx`.
    - **Editing or deleting** (only allowed before the first receipt): `reverseJournal` on the current entry, then a fresh entry from the new figures.
11. **Returns.**
    - **Sale credit note:** Dr `salesReturns` (`subtotalUsd − bankRateDiffUsd`), Dr `bankRateDifference` (`bankRateDiffUsd`), Dr `tax`. Cr `receivables` for the part that reduced the debt, Cr `customerCredit` for the part that crossed (`creditOpened`). Stock comes back as Dr `stock` / Cr `cogs` at the movement's cost.
    - **Purchase credit note:** Dr `payables` (non-crossed), Dr `receivables` (crossed), Cr `tax`, Cr `stock` at the movement's cost. The goods' price vs. cost difference goes to `cogs`.
    - **Refunds:** Dr the party account (`customerCredit`) at the note's booked USD, not the settlement credit entry's (which `postCreditEntry` measures at today's rate). The crossed part's USD is `crossedUsdOf(note)`, shared with the credit-note rule; a refund of `amount` after `refundedBefore` clears c(refundedBefore + amount) − c(refundedBefore), where c(x) = crossedUsd once x ≥ `creditOpened`, else cents(crossedUsd × x ÷ creditOpened), so instalments add up exactly. It is held in the note's currency at the note's rate. Cr cash at the cash transaction's `amountDeltaUsd`, with the gap to `realisedFx`. A purchase refund is the mirror (Dr cash, Cr `receivables`). Cash moving the wrong way, a note with no credit opened, and a refund past `creditOpened` are `INVALID_FACTS`. *(Corrected in the final 2b review: clearing at the settlement entry's USD left a residue equal to the rate move.)*
12. **Return movements record a cost.**
    - **Sale return:** `SALE_RETURN_IN` gets the qty-weighted average `DeliveryLine.unitCostUsd` of the credited invoice's deliveries for that product.
    - **Purchase return:** `PURCHASE_RETURN_OUT` gets the qty-weighted average `ReceiptLine.unitCostUsd` of the validated receipts on the credited invoice's order.
    - **Fallback:** `Product.costPriceUsd` when neither exists. Null when that is null too.
13. **Stock corrections record a cost.** `ADJUSTMENT` movements get `Product.costPriceUsd` as `unitCostUsd`. Manual movements post against `openingBalances` when they are `INITIAL` or reason `OPENING`, otherwise against `stockDifferences`.
14. **Transfers post nothing.** There is one stock account, and stock lines carry `productId` but no `warehouseId`.
15. **Line rate.** `rate` = units of the line's currency per USD: 1 for USD, otherwise `usdRate ÷ exchangeRate` to 6 places (`currencyPerUsd`). For base currency (LYD) that is the row's `usdRate`.
16. **Tags.** Party lines carry `counterpartyId`. Cash lines carry `bankAccountId`. Stock and COGS lines from movements carry `productId`.

**Sources and dates per rule** (2d's fact loaders read exactly these):

| Rule | sourceType / sourceId | Entry date |
|---|---|---|
| `issueSaleInvoice` | `INVOICE` / Invoice.id | Invoice.date |
| `deliverSale` | `DELIVERY` / Delivery.id | Delivery.deliveredAt |
| `invoicePayment` | `PAYMENT` / AccountTransaction.id | AccountTransaction.valueDate |
| `giveDiscount` | `INVOICE_DISCOUNT` / InvoiceDiscount.id | InvoiceDiscount.date |
| `creditNote` | `CREDIT_NOTE` / Invoice.id (the note) | Invoice.date |
| `creditNoteRefund` | `CREDIT_NOTE_REFUND` / AccountTransaction.id | AccountTransaction.valueDate |
| `validateVendorInvoice` | `INVOICE` / Invoice.id | Invoice.date |
| `receiveGoods` | `RECEIPT` / Receipt.id | Receipt.receivedAt |
| `enterLandedCost` | `LANDED_COST` / LandedCost.id | LandedCost.date |
| `landedCostPayment` | `LANDED_COST_PAYMENT` / LandedCostPayment.id | the cash row's or credit entry's valueDate |
| `manualStockMovement` | `STOCK_MOVEMENT` / StockMovement.id | StockMovement.createdAt |

## Global Constraints

- Money is `Prisma.Decimal` end to end. No `Number()` on an amount. Round with `toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)`.
- Rule functions are pure: no Prisma client, no `Date.now()`, no settings reads. Only `postRule` and `reverseJournal` touch the database.
- Every rule test asserts the entry balances to the cent with `expectBalanced` (Task 2) before any other assertion.
- `RuleError` codes: `MISSING_USD`, `MISSING_COST`, `INVALID_FACTS`. 2a's `JournalError` codes and trigger messages are unchanged, and `JOURNAL_IMMUTABLE` is reused for TRUNCATE.
- Never run migrations, seeds or psql against the database in `.env` (`makhzan_prodcopy`, a production copy). New migration SQL is hand-written. `pnpm test` applies it to `makhzan_test`.
- No screen, no setting, no visible change. The two service changes (Decisions 12, 13) only fill a column that was null.
- TDD: see each test fail first. Single file: `pnpm vitest run <file>`. Run the full `pnpm test` before each commit. `pnpm tsc --noEmit` and `pnpm lint` must be clean before the final commit.
- After code changes, run `graphify update .`. Never commit `graphify-out`.
- The executor pushes, merges and deploys nothing.

## Review Focus

1. **A counter sale paid by transfer.** Sales must show the USD price and the extra dinars must sit in bank rate difference, never inside sales or FX. (Task 3 test "a bank-priced counter invoice splits the gap out of sales".)
2. **Paying an LYD invoice after the rate moved.** Receivables must clear at the booked value and the difference must land in realised FX. (Task 3 test "an LYD payment after the rate moved books realised FX".)
3. **Old rows with no USD figures.** The rule must refuse, not post a zero entry. (One `MISSING_USD` / `MISSING_COST` test in each of Tasks 3–6.)
4. **The receipt that completes an order.** Transit must end at exactly zero, with cents going to rounding and a big leftover going to stock differences. (Task 5 tests "the final receipt sends cents to rounding" and "a large leftover goes to stock differences".)
5. **Returning goods from an invoice that was already paid.** The crossed part must land in customer credit, and the returned goods must come back at the cost they left at. (Task 4 tests "a return on a paid invoice credits customer credit" and "a sale return movement records the delivery cost".)

---

### Task 1: The 2a carry-overs

**Files:**
- Create: `prisma/migrations/20261203100000_journal_truncate_guard/migration.sql`
- Modify: `tests/helpers/db.ts` (move the cyclic `TRUNCATE` inside the purge transaction)
- Modify: `lib/ledger/accounts.ts` (`systemAccountId`)
- Modify: `lib/ledger/post.ts` (positive amount and rate; `Money` narrowed)
- Modify: any test passing a JS number as money to `postJournal`
- Test: `tests/ledger/triggers.test.ts`, `tests/ledger/accounts.test.ts`, `tests/ledger/post.test.ts`

**Interfaces:**
- Produces: `type Money = Prisma.Decimal | string` (no `number`). `postJournal` throws `JournalError("INVALID_LINE")` when `amount <= 0` or `rate <= 0`.

- [ ] **Step 1: Write the failing tests**

In `tests/ledger/triggers.test.ts`:
- `"TRUNCATE on the journal is refused"`: post one entry, run `TRUNCATE "JournalLine", "JournalEntry"` with `$executeRawUnsafe`, and expect a rejection matching `/JOURNAL_IMMUTABLE/`. One row is still there.
- `"TRUNCATE is allowed inside the purge"`: in `BEGIN; SET LOCAL makhzan.ledger_purge = 'on'; TRUNCATE "JournalLine", "JournalEntry"; COMMIT`, it succeeds and both tables are empty.

In `tests/ledger/accounts.test.ts`:
- `"systemAccountId returns an existing account without writing"`: call it once, then spy on `ledgerAccount.createMany` via a wrapping object and call it again. `createMany` is not called and the id is the same.

In `tests/ledger/post.test.ts`:
- `"a zero or negative original amount is refused"`: a line with `amount: "0"` and another with `amount: "-5"` each reject with `JournalError` code `INVALID_LINE`.
- `"a zero rate is refused"`: `rate: "0"` rejects with `INVALID_LINE`.

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm vitest run tests/ledger`
Expected: the five new tests FAIL. TRUNCATE succeeds, `createMany` is called, and zero amounts post.

- [ ] **Step 3: Write the migration**

```sql
-- TRUNCATE skips row triggers, so it would empty a posted journal. Refuse it,
-- except inside the test reset's purge (the same switch the DELETE guard reads).
CREATE FUNCTION journal_no_truncate() RETURNS trigger AS $$
BEGIN
  IF current_setting('makhzan.ledger_purge', true) = 'on' THEN
    RETURN NULL;
  END IF;
  RAISE EXCEPTION 'JOURNAL_IMMUTABLE';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER journal_entry_no_truncate
  BEFORE TRUNCATE ON "JournalEntry"
  FOR EACH STATEMENT EXECUTE FUNCTION journal_no_truncate();
CREATE TRIGGER journal_line_no_truncate
  BEFORE TRUNCATE ON "JournalLine"
  FOR EACH STATEMENT EXECUTE FUNCTION journal_no_truncate();
```

- [ ] **Step 4: Move `resetDb`'s cyclic TRUNCATE into the purge transaction**

Send it as one statement: `BEGIN; SET LOCAL makhzan.ledger_purge = 'on'; TRUNCATE TABLE <cyclic> CASCADE; <deletes>; COMMIT`, dropping either part when its list is empty. Keep the existing ROLLBACK-on-failure handling.

- [ ] **Step 5: `systemAccountId` reads first**

`findUnique({ where: { systemKey: key } })` first. Only on a miss run the existing `createMany(skipDuplicates)` + `findUniqueOrThrow`.

- [ ] **Step 6: Tighten `postJournal`**

Narrow `Money` to `Prisma.Decimal | string`. In validation, `amount` and `rate` must each be above zero, else `INVALID_LINE` with message `"amount must be above zero"` / `"rate must be above zero"`. Fix any caller or test that passed a number.

- [ ] **Step 7: Run the tests**

Run: `pnpm vitest run tests/ledger`, then `pnpm test`
Expected: all PASS.

- [ ] **Step 8: Commit**

```bash
git add prisma/migrations/20261203100000_journal_truncate_guard tests/helpers/db.ts lib/ledger/accounts.ts lib/ledger/post.ts tests/ledger
git commit -m "fix(ledger): refuse TRUNCATE on the journal, positive amounts only, read-first system accounts"
```

---

### Task 2: Rule foundation: types, line helpers, postRule, reverseJournal, new accounts

**Files:**
- Create: `lib/ledger/rules/types.ts`, `lib/ledger/rules/lines.ts`, `lib/ledger/rules/post-rule.ts`, `lib/ledger/reverse.ts`
- Create: `tests/helpers/ledger.ts` (`expectBalanced`)
- Modify: `lib/ledger/chart.ts` (Decision 4's three accounts)
- Modify: `docs/runbook.md` §3.2 (the seed count is now `23 + bank accounts + expense categories`)
- Test: `tests/ledger/rules/lines.test.ts`, `tests/ledger/rules/post-rule.test.ts`, `tests/ledger/reverse.test.ts`

**Interfaces:**
- Consumes: `postJournal`, `JournalEntryInput` (`lib/ledger/post.ts`); `systemAccountId`, `cashAccountId`, `LedgerDb` (`lib/ledger/accounts.ts`); `SystemAccountKey` (`lib/ledger/chart.ts`).
- Produces, in `types.ts`:
  ```ts
  export type AccountRef = { system: SystemAccountKey } | { cash: string /* bankAccountId */ };
  export type RuleLine = {
    account: AccountRef;
    side: "debit" | "credit";
    usd: Prisma.Decimal;          // > 0, 2 dp
    amount: Prisma.Decimal;       // > 0, in `currency`
    currency: Currency;
    rate: Prisma.Decimal;         // currency per USD, 1 for USD
    counterpartyId?: string | null;
    productId?: string | null;
    bankAccountId?: string | null;
  };
  export type RuleEntry = { date: Date; sourceType: string; sourceId: string; reason?: string | null; lines: RuleLine[] };
  export class RuleError extends Error { code: "MISSING_USD" | "MISSING_COST" | "INVALID_FACTS" }
  ```
- Produces, in `lines.ts`:
  - `cents(d: Prisma.Decimal): Prisma.Decimal`: 2 dp, half up.
  - `requireUsd(v: Prisma.Decimal | null | undefined, what: string): Prisma.Decimal`: throws `RuleError("MISSING_USD", what)` on null or undefined.
  - `requireCost(v, what)`: the same, with `MISSING_COST`.
  - `currencyPerUsd(currency: Currency, exchangeRate: Prisma.Decimal, usdRate: Prisma.Decimal | null): Prisma.Decimal`: Decision 15. Throws `MISSING_USD` when the currency isn't USD and `usdRate` is null.
  - `type Held = { amount: Prisma.Decimal; currency: Currency; rate: Prisma.Decimal }` (`amount` may be signed; the helpers take its absolute value).
  - `debit(account: AccountRef, usd: Prisma.Decimal, held: Held, tags?: Tags): RuleLine[]`: `[]` when `usd` is 0. A negative `usd` becomes a credit of `|usd|`.
  - `credit(...)`: the mirror of `debit`.
  - `usdHeld(usd: Prisma.Decimal): Held`: `{ amount: |usd|, currency: "USD", rate: 1 }`.
  - `type Tags = Pick<RuleLine, "counterpartyId" | "productId" | "bankAccountId">`.
- Produces, in `post-rule.ts`: `postRule(tx: Prisma.TransactionClient, entry: RuleEntry, opts?: { createdById?: string | null }): Promise<{ id: string; number: string; period: string }>`. It resolves each `AccountRef` (cached per call), maps `side`/`usd` to `debitUsd`/`creditUsd`, and posts with `kind: "AUTO"`.
- Produces, in `reverse.ts`:
  - `activeEntryFor(db: LedgerDb, sourceType: string, sourceId: string): Promise<string | null>`: the newest POSTED entry for that source that is neither a reversal nor reversed.
  - `reverseJournal(tx, args: { entryId: string; date: Date; reason: string; createdById?: string | null }): Promise<{ id: string; number: string; period: string }>`: copies every line with the sides swapped (same amount, currency, rate and tags), with `kind: "REVERSAL"`, `reversesId: entryId`, and the original's source.
- Produces, in `tests/helpers/ledger.ts`: `expectBalanced(entry: RuleEntry): void`. It asserts at least two lines, every `usd > 0` with at most 2 dp, every `amount > 0`, and Σ debit `usd` = Σ credit `usd` exactly.

- [ ] **Step 1: Write the failing tests**

`tests/ledger/rules/lines.test.ts` (pure):
- `"debit flips to a credit when negative and vanishes at zero"`: `debit(ref, -5)` gives one `credit` line of 5.00; `debit(ref, 0)` gives `[]`.
- `"currencyPerUsd"`: USD → `1`. LYD with exchangeRate 1 and usdRate 7 → `7`. AED with exchangeRate 1.9 and usdRate 7 → `3.684211`. LYD with a null usdRate throws `RuleError` `MISSING_USD`.
- `"requireUsd refuses null"`: throws `MISSING_USD`, and the message contains the field name.

`tests/ledger/rules/post-rule.test.ts` (database):
- `"postRule resolves system and cash accounts and posts AUTO"`. Using `makeBankAccount` (LYD), post Dr `{cash}` 100.00 (700 LYD, rate 7) / Cr `{system:"sales"}` 100.00. The entry is `AUTO`. One line's account is the bank account's cash account and carries `bankAccountId`. The other is the `sales` account.
- `"the new accounts exist"`: `systemAccountId(db, "landedCostsToPay")` has code `2110`, `"tax"` has `2400`, `"stockDifferences"` has `5200`.

`tests/ledger/reverse.test.ts`:
- `"reverseJournal posts the mirror and marks the link"`: post an entry, reverse it. The reversal has `kind` `REVERSAL` and `reversesId` = the original. Each of its lines matches an original line with the sides swapped. The original stays unchanged.
- `"activeEntryFor ignores reversed entries"`: post A for source X and reverse it, then post B for X. `activeEntryFor` returns B. With only A and its reversal, it returns `null`.
- `"an entry cannot be reversed twice"`: a second `reverseJournal` on the same id rejects.

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm vitest run tests/ledger/rules tests/ledger/reverse.test.ts`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement** the files above and add the three chart entries, then update the runbook count.

- [ ] **Step 4: Run the tests**

Run: `pnpm vitest run tests/ledger`, then `pnpm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/ledger tests/ledger tests/helpers/ledger.ts docs/runbook.md
git commit -m "feat(ledger): rule types, line helpers, postRule and reverseJournal"
```

---

### Task 3: Selling rules: issue, deliver, pay, discount

**Files:**
- Create: `lib/ledger/rules/sales.ts`, `lib/ledger/rules/payments.ts`
- Test: `tests/ledger/rules/sales.test.ts`, `tests/ledger/rules/payments.test.ts`

**Interfaces:**
- Consumes: Task 2's `types.ts` and `lines.ts`.
- Produces (each facts field's JSDoc names its column, e.g. `/** Invoice.totalUsd */`):
  ```ts
  export type SaleInvoiceFacts = {
    invoiceId: string; date: Date; customerId: string;
    currency: Currency; exchangeRate: Prisma.Decimal; usdRate: Prisma.Decimal | null;
    total: Prisma.Decimal;                       // Invoice.total
    subtotalUsd: Prisma.Decimal | null; taxTotalUsd: Prisma.Decimal | null; totalUsd: Prisma.Decimal | null;
    bankRateDiffUsd: Prisma.Decimal | null;      // null/0 except bank-priced counter sales
  };
  export function issueSaleInvoice(f: SaleInvoiceFacts): RuleEntry;

  export type DeliveryFacts = { deliveryId: string; date: Date;
    lines: { productId: string; quantity: Prisma.Decimal; unitCostUsd: Prisma.Decimal | null }[] }; // DeliveryLine
  export function deliverSale(f: DeliveryFacts): RuleEntry;

  export type DiscountFacts = { discountId: string; date: Date; customerId: string;
    amount: Prisma.Decimal; amountUsd: Prisma.Decimal | null;     // InvoiceDiscount
    invoiceCurrency: Currency; invoiceExchangeRate: Prisma.Decimal; invoiceUsdRate: Prisma.Decimal | null };
  export function giveDiscount(f: DiscountFacts): RuleEntry;

  export type PaymentFacts = {
    cashTxnId: string; date: Date; direction: "SALE" | "PURCHASE"; counterpartyId: string;
    bankAccountId: string; accountCurrency: Currency;
    cashAmount: Prisma.Decimal;                   // AccountTransaction.amountDelta (signed)
    cashExchangeRate: Prisma.Decimal; cashUsdRate: Prisma.Decimal | null;
    allocations: {
      amount: Prisma.Decimal;                     // PaymentAllocation.amount, invoice currency
      amountUsd: Prisma.Decimal | null; fxGainLossUsd: Prisma.Decimal | null; bankRateDiffUsd: Prisma.Decimal | null;
      invoiceCurrency: Currency; invoiceExchangeRate: Prisma.Decimal; invoiceUsdRate: Prisma.Decimal | null;
    }[];
  };
  export function invoicePayment(f: PaymentFacts): RuleEntry;
  ```
  Undoing a discount has no rule: 2d calls `reverseJournal` on `activeEntryFor("INVOICE_DISCOUNT", id)`.

- [ ] **Step 1: Write the failing tests** (every test calls `expectBalanced` first)

`sales.test.ts`:
- `"a USD invoice books receivables and sales"`: total 1000 USD, `subtotalUsd` 1000, tax 0. Expect Dr `receivables` 1000.00 (amount 1000 USD, rate 1, `counterpartyId` set) and Cr `sales` 1000.00. Exactly two lines.
- `"a bank-priced counter invoice splits the gap out of sales"`: currency LYD, exchangeRate 1, usdRate 7, total 7500, `subtotalUsd` 1071.43, `totalUsd` 1071.43, `bankRateDiffUsd` 71.43. Expect Dr `receivables` 1071.43 (amount 7500 LYD, rate 7), Cr `sales` 1000.00, Cr `bankRateDifference` 71.43.
- `"tax goes to the tax account"`: `subtotalUsd` 100, `taxTotalUsd` 5, `totalUsd` 105. Expect Dr receivables 105, Cr sales 100, Cr `tax` 5.
- `"an invoice with no USD total is refused"`: `totalUsd: null` throws `RuleError` `MISSING_USD`.
- `"delivery books cost of goods sold per product"`: lines (p1, 3, 12.345678) and (p2, 2, 10). Expect Dr `cogs` 37.04 (p1), Dr `cogs` 20.00 (p2), Cr `stock` 37.04 (p1), Cr `stock` 20.00 (p2), each with `productId`.
- `"a delivery line with no cost is refused"`: `unitCostUsd: null` throws `MISSING_COST`.
- `"a discount reduces receivables"`: an LYD invoice (usdRate 7), discount amount 350, `amountUsd` 50. Expect Dr `salesDiscounts` 50.00, Cr `receivables` 50.00 (amount 350 LYD, rate 7).

`payments.test.ts`:
- `"a USD invoice paid by transfer into a dinar account books the bank rate gap"`: cash 7500 LYD (usdRate 7). Allocation: amount 1000 USD, `amountUsd` 1071.43, fx 0, `bankRateDiffUsd` 71.43. Expect Dr cash 1071.43 (7500 LYD, rate 7, `bankAccountId`), Cr `receivables` 1000.00 (1000 USD), Cr `bankRateDifference` 71.43.
- `"an LYD payment after the rate moved books realised FX"`: invoice LYD booked at usdRate 7. Cash 7000 LYD at usdRate 7.2. Allocation: amount 7000, `amountUsd` 972.22, `fxGainLossUsd` −27.78. Expect Dr cash 972.22, Dr `realisedFx` 27.78, Cr `receivables` 1000.00 (7000 LYD, rate 7).
- `"paying a vendor mirrors the sale side"`: direction PURCHASE, the same numbers with cash −7000 and `fxGainLossUsd` +27.78. Expect Dr `payables` 1000.00, Cr cash 972.22, Cr `realisedFx` 27.78.
- `"one cash row paying two invoices is one entry"`: two allocations of 500 USD (`amountUsd` 500 each) from a USD account. Expect one cash debit of 1000.00 and two receivables credits of 500.00.
- `"a payment with no USD figure is refused"`: `amountUsd: null` throws `MISSING_USD`.

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm vitest run tests/ledger/rules/sales.test.ts tests/ledger/rules/payments.test.ts`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement** `sales.ts` and `payments.ts` per Decisions 5–8. The cash line is debited for SALE and credited for PURCHASE at Σ `amountUsd`, with amount `|cashAmount|` in `accountCurrency`. Each allocation adds its party line (Decision 8's formula) at amount = `allocation.amount` in the invoice's currency, plus its fx and bank-rate lines. Sale side: a positive fx is a credit to `realisedFx` and the bank-rate gap is a credit. Purchase side: a positive fx is still a credit (a gain) and the bank-rate gap is a debit.

- [ ] **Step 4: Add one database check**

In `payments.test.ts`, `"rule output posts through postRule"`: post the bank-rate-gap payment entry with `postRule` and read back three lines totalling 1071.43 on each side.

- [ ] **Step 5: Run the tests**

Run: `pnpm vitest run tests/ledger`, then `pnpm test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add lib/ledger/rules tests/ledger/rules
git commit -m "feat(ledger): posting rules for issuing, delivering, paying and discounting"
```

---

### Task 4: Returns and refunds, and return movements that record their cost

**Files:**
- Create: `lib/ledger/rules/returns.ts`
- Modify: `modules/invoices/service/returns.ts` (the stock leg of `validateCreditNote`, around line 715: pass `unitCostUsd`)
- Test: `tests/ledger/rules/returns.test.ts`; add to `tests/invoices/credit-notes.test.ts`

**Interfaces:**
- Consumes: Task 2 helpers.
- Produces:
  ```ts
  export type CreditNoteFacts = {
    noteId: string; date: Date; direction: "SALE" | "PURCHASE"; counterpartyId: string;
    currency: Currency; exchangeRate: Prisma.Decimal; usdRate: Prisma.Decimal | null;
    total: Prisma.Decimal; creditOpened: Prisma.Decimal;          // Invoice.total, Invoice.creditOpened
    subtotalUsd: Prisma.Decimal | null; taxTotalUsd: Prisma.Decimal | null; totalUsd: Prisma.Decimal | null;
    bankRateDiffUsd: Prisma.Decimal | null;
    stockLines: { productId: string; quantity: Prisma.Decimal; unitCostUsd: Prisma.Decimal | null }[]; // the note's return movements; [] when not returned to stock
  };
  export function creditNote(f: CreditNoteFacts): RuleEntry;

  export type RefundFacts = {
    cashTxnId: string; date: Date; direction: "SALE" | "PURCHASE"; counterpartyId: string;
    bankAccountId: string; currency: Currency;
    cashAmount: Prisma.Decimal; cashExchangeRate: Prisma.Decimal; cashUsdRate: Prisma.Decimal | null;
    cashUsd: Prisma.Decimal | null;               // AccountTransaction.amountDeltaUsd
    total: Prisma.Decimal; creditOpened: Prisma.Decimal; totalUsd: Prisma.Decimal | null; // the note's
    exchangeRate: Prisma.Decimal; usdRate: Prisma.Decimal | null;                            // the note's
    refundedBefore: Prisma.Decimal;               // Invoice.refundedAmount before this refund
  };
  export function creditNoteRefund(f: RefundFacts): RuleEntry;
  export function crossedUsdOf(note): Prisma.Decimal; // shared crossed-part USD (final 2b review)
  ```
  The crossed part's USD is `cents(creditOpened × exchangeRate ÷ usdRate)` (USD: `creditOpened`). The non-crossed party line is `totalUsd − crossedUsd`, so the entry balances exactly.

- [ ] **Step 1: Write the failing rule tests** (`expectBalanced` first in each)

- `"a return on an unpaid invoice reduces receivables"`: SALE, total 950 USD, `creditOpened` 0, `subtotalUsd` 950, stock line (p1, 2, 10). Expect Dr `salesReturns` 950, Cr `receivables` 950, Dr `stock` 20 (p1), Cr `cogs` 20 (p1).
- `"a return on a paid invoice credits customer credit"`: the same, but `creditOpened` 200. Expect Cr `receivables` 750.00 and Cr `customerCredit` 200.00 (amount 200 USD).
- `"a counter return reverses the bank rate gap"`: LYD, usdRate 7, total 7500, `creditOpened` 7500, `subtotalUsd` 1071.43, `bankRateDiffUsd` 71.43. Expect Dr `salesReturns` 1000.00, Dr `bankRateDifference` 71.43, Cr `customerCredit` 1071.43 (7500 LYD, rate 7).
- `"a purchase return books the cost difference to cost of goods sold"`: PURCHASE, total 300 USD, `creditOpened` 0, `subtotalUsd` 300, stock line (p1, 3, 110). Expect Dr `payables` 300, Cr `stock` 330 (p1), Dr `cogs` 30.
- `"a purchase price credit with no goods back credits cost of goods sold"`: PURCHASE, total 50, no stock lines. Expect Dr `payables` 50, Cr `cogs` 50.
- `"a return line with no cost is refused"`: `unitCostUsd: null` in `stockLines` throws `MISSING_COST`.
- `"a refund after the rate moved clears the credit at the note's USD and books realised FX"`: SALE, LYD note at usdRate 7, `creditOpened` 1400 (crossed USD 200.00), refund 1400 LYD on a day at 7.2, `cashUsd` −194.44. Expect Dr `customerCredit` 200.00 (1400 LYD at 7), Cr cash 194.44, Cr `realisedFx` 5.56.
- `"a vendor refund lands in cash and clears receivables at the note's USD"`: PURCHASE, LYD note at 7, `creditOpened` 700 (100.00 USD), `cashUsd` +97.22. Expect Dr cash 97.22, Cr `receivables` 100.00, Dr `realisedFx` 2.78. *(Rewritten in the final 2b review; see Decision 11.)*

- [ ] **Step 2: Write the failing service tests**

Use the existing credit-note test helpers and fixtures.
- `"a sale return movement records the delivery cost"`: sell p1 and deliver 3 units with `costPriceUsd` 10. Change `costPriceUsd` to 12 directly. Validate a return of 1 unit to stock. The `SALE_RETURN_IN` movement's `unitCostUsd` is 10, and `Product.costPriceUsd` is still 12.
- `"a sale return with no recorded delivery uses the product cost"`: the delivery lines' `unitCostUsd` is null and `costPriceUsd` is 12. The movement gets 12.
- `"a purchase return movement records the receipt cost"`: receive 5 units at `unitCostUsd` 110, then return 2. `PURCHASE_RETURN_OUT` has `unitCostUsd` 110.

- [ ] **Step 3: Run them to see them fail**

Run: `pnpm vitest run tests/ledger/rules/returns.test.ts tests/invoices/credit-notes.test.ts`
Expected: FAIL. The rule module doesn't exist and the movement cost is null.

- [ ] **Step 4: Implement**

- `returns.ts` rule per Decision 11.
- In the service, add `returnUnitCostUsd(tx, note, productId): Promise<Prisma.Decimal | null>` next to `validateCreditNote`, per Decision 12. Pass its result as `unitCostUsd` to `applyMovement`. Pass no base `unitCost`.

- [ ] **Step 5: Run the tests**

Run: `pnpm vitest run tests/ledger tests/invoices`, then `pnpm test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add lib/ledger/rules tests/ledger/rules modules/invoices/service/returns.ts tests/invoices
git commit -m "feat(ledger): return and refund rules; return movements record their cost"
```

---

### Task 5: Buying rules: vendor invoice, goods in transit, receipts, landed costs

**Files:**
- Create: `lib/ledger/rules/purchases.ts`
- Test: `tests/ledger/rules/purchases.test.ts`

**Interfaces:**
- Consumes: Task 2 helpers.
- Produces:
  ```ts
  export function splitPurchaseSubtotal(subtotalUsd: Prisma.Decimal,
    lines: { productId: string | null; lineSubtotal: Prisma.Decimal }[]): { goodsUsd: Prisma.Decimal; otherUsd: Prisma.Decimal };

  export type VendorInvoiceFacts = {
    invoiceId: string; date: Date; vendorId: string;
    currency: Currency; exchangeRate: Prisma.Decimal; usdRate: Prisma.Decimal | null;
    total: Prisma.Decimal; subtotalUsd: Prisma.Decimal | null; taxTotalUsd: Prisma.Decimal | null; totalUsd: Prisma.Decimal | null;
    lines: { productId: string | null; lineSubtotal: Prisma.Decimal }[]; // InvoiceLine
  };
  export function validateVendorInvoice(f: VendorInvoiceFacts): RuleEntry;

  export const TRANSIT_ROUNDING_LIMIT_USD = new Prisma.Decimal("1.00");
  export type ReceiptFacts = {
    receiptId: string; date: Date;
    lines: { productId: string; quantity: Prisma.Decimal; unitCostUsd: Prisma.Decimal | null }[]; // ReceiptLine
    /** Set only on the receipt that completes the order: USD left in transit for this invoice before it. */
    transitLeftUsd?: Prisma.Decimal | null;
  };
  export function receiveGoods(f: ReceiptFacts): RuleEntry;

  export type LandedCostFacts = { landedCostId: string; date: Date;
    lines: { amount: Prisma.Decimal; currency: Currency; exchangeRate: Prisma.Decimal; usdRate: Prisma.Decimal | null; amountUsd: Prisma.Decimal | null }[] }; // LandedCostLine
  export function enterLandedCost(f: LandedCostFacts): RuleEntry;

  export function landedShareUsd(a: { lineAmount: Prisma.Decimal; lineAmountUsd: Prisma.Decimal;
    paidBefore: Prisma.Decimal; paying: Prisma.Decimal }): Prisma.Decimal;

  export type LandedCostPaymentFacts = {
    paymentId: string; date: Date;
    lineAmount: Prisma.Decimal; lineCurrency: Currency; lineExchangeRate: Prisma.Decimal; lineUsdRate: Prisma.Decimal | null; // the line's booked rate
    bookedUsd: Prisma.Decimal;                     // landedShareUsd(...)
    amountUsd: Prisma.Decimal | null;              // LandedCostPayment.amountUsd
    paidFrom:
      | { method: "CASH"; bankAccountId: string; currency: Currency; amount: Prisma.Decimal; exchangeRate: Prisma.Decimal; usdRate: Prisma.Decimal | null }
      | { method: "VENDOR"; vendorId: string; currency: Currency; amount: Prisma.Decimal; exchangeRate: Prisma.Decimal; usdRate: Prisma.Decimal | null };
  };
  export function landedCostPayment(f: LandedCostPaymentFacts): RuleEntry;
  ```
  `landedShareUsd` uses a cumulative curve so instalments add up exactly: `c(x) = x >= lineAmount ? lineAmountUsd : cents(lineAmountUsd × x ÷ lineAmount)`; share = `c(paidBefore + paying) − c(paidBefore)`.

- [ ] **Step 1: Write the failing tests** (`expectBalanced` first in each)

- `"splitPurchaseSubtotal shares by line subtotal"`: subtotalUsd 1000, lines (p1, 900) and (null, 100) → `{ goodsUsd: 900.00, otherUsd: 100.00 }`. With all lines at 0 → `{ goodsUsd: subtotalUsd, otherUsd: 0 }`.
- `"a vendor invoice puts goods in transit"`: total 1000 USD with the lines above, tax 0. Expect Dr `goodsInTransit` 900, Dr `cogs` 100, Cr `payables` 1000 (vendor tagged).
- `"a vendor invoice in dinars carries its rate"`: LYD, usdRate 7, total 7000, `totalUsd` 1000, one product line. Expect Cr `payables` 1000.00 (7000 LYD, rate 7).
- `"a vendor invoice with no USD total is refused"`: throws `MISSING_USD`.
- `"a receipt moves goods from transit to stock"`: lines (p1, 10, 99.999999) and (p2, 1, 5). Expect Dr `stock` 1000.00 (p1), Dr `stock` 5.00 (p2), Cr `goodsInTransit` 1005.00.
- `"the final receipt sends cents to rounding"`: one line (p1, 10, 100), `transitLeftUsd` 1000.03. Expect Cr `goodsInTransit` 1000.03, Dr `stock` 1000.00, Dr `rounding` 0.03.
- `"a large leftover goes to stock differences"`: `transitLeftUsd` 1500. Expect Dr `stockDifferences` 500.00.
- `"a receipt line with no cost is refused"`: throws `MISSING_COST`.
- `"a landed cost goes into transit"`: lines (300 USD, `amountUsd` 300) and (2100 LYD, usdRate 7, `amountUsd` 300). Expect Dr `goodsInTransit` 600.00, Cr `landedCostsToPay` 300.00 (300 USD), Cr `landedCostsToPay` 300.00 (2100 LYD, rate 7).
- `"landedShareUsd adds up across instalments"`: lineAmount 3 and lineAmountUsd 100, paid 1 + 1 + 1 → 33.33, 33.34, 33.33.
- `"paying a landed cost later books realised FX"`: line 2100 LYD booked 300.00. CASH from an LYD account, 2100 at usdRate 7.2, `amountUsd` 291.67. Expect Dr `landedCostsToPay` 300.00, Cr cash 291.67, Cr `realisedFx` 8.33.
- `"a landed cost fronted by the vendor moves to payables"`: VENDOR, USD 300, `amountUsd` 300, `bookedUsd` 300. Expect Dr `landedCostsToPay` 300, Cr `payables` 300 (vendor tagged).

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm vitest run tests/ledger/rules/purchases.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement** `purchases.ts` per Decisions 9 and 10.

- [ ] **Step 4: Add one database check**

`"edit a landed cost: reverse then repost"`: post `enterLandedCost` via `postRule`, then `reverseJournal(activeEntryFor("LANDED_COST", id))`, then post a new entry from changed lines. `activeEntryFor` returns the new entry, and the account balance of `goodsInTransit` equals only the new total.

- [ ] **Step 5: Run the tests**

Run: `pnpm vitest run tests/ledger`, then `pnpm test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add lib/ledger/rules tests/ledger/rules
git commit -m "feat(ledger): purchase rules with goods in transit and landed costs"
```

---

### Task 6: Manual stock movements, stock corrections that record their cost, and docs

**Files:**
- Create: `lib/ledger/rules/stock.ts`
- Modify: `modules/warehouses/service.ts` (the `ADJUSTMENT` `applyMovement` call, around line 832: pass `unitCostUsd` = the product's `costPriceUsd`)
- Modify: `docs/how-it-works/books.md` (a short section on what each sale and purchase will book once 2d switches it on, in the chapter's plain language)
- Modify: `docs/gaps.md` (update the books entry: TRUNCATE and the positive-amount items are done; add "rules refuse rows with no USD figure or cost, and 2d must decide how replay treats them"; add "transfers post nothing while stock is one account")
- Modify: `docs/superpowers/handoff-2026-11-28-books.md` (2b built; next is 2c)
- Test: `tests/ledger/rules/stock.test.ts`; add to `tests/warehouses/movements.test.ts`

**Interfaces:**
- Consumes: Task 2 helpers.
- Produces:
  ```ts
  export type ManualMovementFacts = {
    movementId: string; date: Date; productId: string;
    type: "INITIAL" | "PURCHASE_IN" | "ADJUSTMENT";   // StockMovement.type, sourceType "MANUAL" only
    reasonCode: StockAdjustReason | null;
    qtyDelta: Prisma.Decimal; unitCostUsd: Prisma.Decimal | null;
  };
  export function manualStockMovement(f: ManualMovementFacts): RuleEntry;
  ```

- [ ] **Step 1: Write the failing tests** (`expectBalanced` first in each)

`stock.test.ts`:
- `"opening stock goes against opening balances"`: INITIAL, +10 at 5. Expect Dr `stock` 50.00 (p1), Cr `openingBalances` 50.00.
- `"a damage write-off goes to stock differences"`: ADJUSTMENT, DAMAGE, −2 at 12.5. Expect Dr `stockDifferences` 25.00, Cr `stock` 25.00 (p1).
- `"an opening recount goes against opening balances"`: ADJUSTMENT, OPENING, +4 at 10. Expect Cr `openingBalances` 40.00.
- `"a manual stock-in goes to stock differences"`: PURCHASE_IN, +3 at 7. Expect Dr `stock` 21.00, Cr `stockDifferences` 21.00.
- `"a movement with no cost is refused"`: throws `MISSING_COST`.
- `"a zero-quantity movement is refused"`: throws `INVALID_FACTS`.

Service test:
- `"a stock adjustment records the product cost"`: product `costPriceUsd` 12.5, adjust −2 (DAMAGE). The movement's `unitCostUsd` is 12.5. With `costPriceUsd` null, it stays null.

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm vitest run tests/ledger/rules/stock.test.ts tests/warehouses/movements.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement** `stock.ts` per Decision 13 and the service change.

- [ ] **Step 4: Write the docs**

Update the three docs listed above. In `books.md`, say once that this is not switched on yet.

- [ ] **Step 5: Verify everything**

Run: `pnpm test`, `pnpm tsc --noEmit`, `pnpm lint`, `graphify update .`
Expected: all tests pass, tsc is clean, lint has 0 errors.

- [ ] **Step 6: Commit**

```bash
git add lib/ledger/rules tests modules/warehouses/service.ts docs
git commit -m "feat(ledger): manual stock rules; stock corrections record their cost; 2b docs"
```

---

## Release notes (for the user, not the executor)

- 2b adds one migration, `20261203100000_journal_truncate_guard`, after 2a's `20261202100000_journal`. The dev database in `.env` (`makhzan_prodcopy`) still needs `prisma migrate deploy` for both. Run it yourself when you want them there.
- The runbook §3.2 seed now expects `23 + bank accounts + expense categories` accounts.
- Phase 2 cannot reach production until Phase 1 is back there.
