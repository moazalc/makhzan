# Third-party vouchers — سند قبض / سند صرف on the party page

**Date:** 2026-08-26
**Status:** Approved and implemented on `feat/party-vouchers`
**Modules:** `banking`, `third-parties`, `invoices`
**Follows:** `2026-08-25-manual-transactions-design.md` (decision numbering continues from D10)

---

## 1. Why

The client asked for "manual transactions for third parties — إيصال صرف أو قبض",
and demoed his previous ERP: from a party's detail page, one modal with date,
payment medium, bank account, reference number, amount, currency (+ rate), and
discount; two buttons, قبض and صرف; the row lands on the party's statement.

His stated justification was backfilling forgotten entries from old Excel sheets.
That justification does not describe the tool he demoed — the modal has no
products, quantities or prices, so it cannot express a missed *sale*. Every field
in it is about **cash physically moving**. The demoed screen is the everyday
voucher, not a migration tool, and the discount and payment-medium fields (which
nobody puts on a one-off migration screen) confirm it.

**The feature he is asking for already exists.** `postManualTransaction`'s
`RECEIVE` / `PAY` kinds (`modules/banking/manual.ts`) post exactly this: a cash
leg plus a credit leg, atomically, with a value date, an `externalRef` for the
number on his paper, and a reversal path. `AccountTransaction.ref` is already
documented as the سند قبض / سند صرف voucher number.

It is mounted in the wrong place, and it is blocked by a bug.

### 1.1 The placement defect

The modal is mounted only on the **bank account** detail page
(`app/(app)/banking/[id]/page.tsx:114`). `accountId` is a hidden field fixed by
the page; the counterparty is chosen inside the form.

Of its four kinds, two are facts about an **account** (`OPENING`, `ADJUSTMENT` —
"this drawer started at 5,000", "this drawer is 20 short") and two are facts
about a **person** (`RECEIVE`, `PAY` — "Ahmed paid me 3,000"). For the latter the
account is merely *where the cash landed*: the party is the **why**, the account
is the **how**, and a record belongs under its why.

The codebase already registered the friction without naming it: a searchable
counterparty picker had to be built (`c065bc0`) because the form pre-fills the
field that never varies (5 accounts) and makes the user hunt for the one that
does (hundreds of parties). Mounted on the party page, that search box is largely
unnecessary — the user is already standing on the answer.

This placement is the direct cause of the client's request. He looked where the
operation belongs, found nothing, and concluded it did not exist.

### 1.2 The invoice-backed guard is miscomputing

`getSettleableAmount` decides how much of a party's debt may be settled by hand,
by setting aside debt that open invoices are holding. It computes each invoice's
remainder as `total − paidAmount`.

**It does not subtract credit notes.** Three other call sites computing the same
quantity all do (`modules/invoices/service.ts:793`, `:1819`, `:3186`, via
`creditedTotal` at `:3297`). This one is the outlier.

Confirmed by a throwaway test against the test database — a party with a 1,000
opening balance and one 5,000 invoice fully cancelled by a validated credit note:

```
outstanding   = 1000
invoiceBacked = 5000   (should be 0 — the note cancelled the invoice)
settleable    = 0      (should be 1000)
```

The 1,000 of plain debt is unsettleable, and the error tells the user it is "held
by open invoices", naming an invoice that was cancelled. He would go hunting for
a document that no longer owes anything.

**Severity: blocking, not corrupting.** The omission can only ever *overstate*
`invoiceBacked`, so `settleable` is only ever too small. It can refuse legitimate
work; it can never admit an entry that would desync the ledgers. Nothing already
in the database is wrong because of it.

### 1.3 Dates are dropped on the way to the statement

Two independent defects, both of which make a backdated document appear on the
statement under today's date:

1. `createInvoiceFromOrder` (`modules/invoices/service.ts:1253`) carries over
   currency, exchange rate, discount and note from the order, and **not `date`**.
   The invoice falls back to `now()`.
2. `validateInvoice` posts the `ACCRUED` credit entry with **no `valueDate`**
   (`modules/invoices/service.ts:1429`; same at `:3113` for vendor invoices), so
   it defaults to `now()` — while the statement sorts and accumulates strictly by
   `valueDate`.

Neither the order nor the invoice builder exposes a date input at all, though
`orderInputSchema` and `replaceOrder`/`replaceInvoice` have accepted and honoured
one all along. So in practice every document is dated today, which is precisely
the complaint that started this conversation.

### 1.4 The genuinely missing capability

`CreditEntryType.ADJUSTMENT` exists in the schema, commented "manual correction".
Credit notes write one (`modules/invoices/service.ts:3553`). The statement
renders it.

**No human can create one.** Every adjustment in the debt ledger today was posted
by a document. There is a cash-ledger adjustment button and no debt-ledger
equivalent — that asymmetry is the one new thing this spec introduces.

---

## 2. Decisions taken

| # | Decision |
|---|---|
| D11 | `RECEIVE` / `PAY` **move** to the third-party detail page. The bank-account modal keeps only `OPENING` and `ADJUSTMENT` — the two kinds that are facts about the account. |
| D12 | A new manual kind, **party `ADJUSTMENT`**, writes a standalone `ADJUSTMENT` `CreditEntry` with **no cash leg**. It declares a balance directly. |
| D13 | A party adjustment may **not** consume invoice-backed debt. Same guard, same computation, same reasoning as D3. |
| D14 | A receipt/payment **may** drive a party's balance negative — "the party holds credit with us" — but **only when no open invoice is holding debt**. See §6. |
| D15 | Invoice-backed debt is settled **only** through the invoice payment screen. The voucher does not auto-allocate against invoices. See §6.3. |
| D16 | `getSettleableAmount` must subtract validated credit notes. The computation is extracted to one shared helper so the four call sites cannot drift again. |
| D17 | `createInvoiceFromOrder` carries the order's `date`; `validateInvoice` passes the invoice's `date` as the `ACCRUED` entry's `valueDate`. |
| D18 | No new permissions. `banking:manual-entry` covers receipts/payments and party openings; `banking:adjust` covers the party adjustment — the existing split is exactly the split needed. |
| D19 | Party adjustments are visibly marked in the statement, and any future flow report over `CreditEntry` must exclude them — mirroring D5. See §8.1: no such report exists today, so this is a forward constraint, not a change. |
| D20 | The **discount** and **payment medium** fields from the client's demo are **out of scope for v1**. See §9. |

---

## 3. Phase 0 — Fix the credit-note defect

Ships **first, on its own branch**, independent of everything below. The new
feature will lean on this computation; it must be correct before it carries more
weight.

### 3.1 Extract the remainder computation

Introduce one shared helper:

```ts
/** What is genuinely still collectable on an invoice: total, less what has been
 *  paid, less what validated credit notes have cancelled. */
export function invoiceRemaining(invoice: {
  total: Prisma.Decimal;
  paidAmount: Prisma.Decimal;
  creditNotes: { status: string; total: Prisma.Decimal }[];
}): Prisma.Decimal;
```

Rewrite all four call sites in terms of it: `listOpenInvoices`
(`modules/invoices/service.ts:793`), `registerPayment` (`:1819`), the vendor
payment path (`:3186`), and `getSettleableAmount` (`modules/banking/manual.ts`).

`getSettleableAmount`'s `select` gains
`creditNotes: { select: { status: true, total: true } }`.

### 3.2 Where the helper lives

`modules/invoices/service.ts` already imports `postCreditEntry` and
`postTransaction` from banking, so a banking→invoices import would close a
dependency cycle.

**Resolution:** `invoiceRemaining` goes in `lib/` as a pure function — no Prisma
client, no `server-only` — and both modules import it. `creditedTotal` moves with
it, since it is the same computation's inner half.

Note this is not a new coupling: `getSettleableAmount` already queries
`prisma.invoice` directly. Banking reads invoice *tables* today while importing
nothing from the invoices *module*, which is exactly how the two got out of step
in the first place — the shared function is what stops it recurring.

### 3.3 Tests

`tests/banking/manual.test.ts` — the reproduction already written:

- a fully-credited invoice backs nothing; unrelated plain debt stays settleable
- a partially-credited invoice backs `total − paid − credited`
- a **draft** credit note is ignored (only `VALIDATED` notes count)

Plus a regression test in `tests/invoices/` asserting all four call sites agree
for one fixture.

---

## 4. Phase 1 — Relocate receipts and payments

### 4.1 What moves

`manual-txn-dialog.tsx` splits into two dialogs sharing their field components:

| Screen | Kinds offered | Fixed field | Chosen field |
|---|---|---|---|
| `/banking/[id]` (account) | `OPENING`, `ADJUSTMENT` | `accountId` | — |
| `/third-parties/[id]` (party) | `OPENING`, `ADJUSTMENT`, `RECEIVE`, `PAY` | `counterpartyId` | `accountId` (cash kinds only) |

The party page already hosts the opening-balance entry point (`6fa477b`); it
absorbs the other three rather than gaining a second button.

### 4.2 What does not change

- **No schema change.** No migration.
- **No service change** to `postManualTransaction` beyond §6. The kinds, the
  guards, the posting and the reversal are untouched.
- **Every existing row stays valid.** `MANUAL_IN` / `MANUAL_OUT` rows already
  written keep their meaning; only the door moves.
- The account's آجل tab (powered by `creditSettlements`) is a read view and is
  unaffected.

### 4.3 Account selection on the party page

The account picker is required for `RECEIVE` / `PAY` and defaults to the default
account (`isDefault`). Its currency continues to determine which obligation is
settled — an unchanged rule, but now visible on a screen where the party's own
balances are on display, so a mismatch is legible rather than mysterious.

---

## 5. Phase 2 — The party adjustment

### 5.1 What it is

One standalone `ADJUSTMENT` `CreditEntry`, no cash leg, declaring a change to
what a party owes. The debt-ledger twin of the cash-ledger adjustment: where that
one says "this drawer is 20 short", this one says "Ahmed owes me 3,000."

### 5.2 Why it needs no invoice

The two-record problem this codebase guards against is specific: an invoice and
the party's `CreditBalance` record the same fact, so they must move together. An
adjustment asserts a balance that **no invoice describes** — there is no second
record, and therefore nothing to desync.

This is the same reasoning that already permits a cash `ADJUSTMENT` with no
document, and the same reasoning in `manual.ts`'s header comment: refusing the
honest mechanism does not produce integrity, it produces fabricated documents.

### 5.3 Input

Extends the manual-entry discriminated union in `modules/banking/schema.ts`:

```ts
{
  kind: "PARTY_ADJUSTMENT",
  counterpartyId: string,
  currency: Currency,
  direction: CreditDirection,
  sign: "up" | "down",     // raises or lowers the obligation
  amount: string,          // magnitude
  reason: string,          // REQUIRED — the row's entire audit value
  date?: string,
}
```

`reason` is required and becomes the entry's `description`, exactly as the cash
adjustment's is. `currency` and `direction` are explicit rather than inferred:
unlike a receipt there is no paying account to derive them from.

### 5.4 Guards

1. **No future date** — `rejectFutureDate`, reused unchanged.
2. **May not consume invoice-backed debt** (D13). A `sign: "down"` adjustment is
   capped at `settleable` from the corrected `getSettleableAmount`. Raising an
   obligation (`sign: "up"`) is uncapped — you can always owe more.
3. **May not drive a balance negative.** `allowNegative` is **not** passed. An
   adjustment that would take a party into credit is a receipt-shaped claim
   without the cash, and should be expressed as one. (Contrast §6, where the cash
   leg is what justifies the negative position.)
4. **Reversible**, via the existing `reverseCreditEntry`, which already handles
   standalone entries and already refuses ones carrying a `cashTxnId`.

`reverseCreditEntry` derives its permission from the original's type and already
maps `ADJUSTMENT` → `banking:adjust`, so reversal inherits the right gate with no
change.

### 5.5 The limit, stated for the client

An adjustment moves a **balance**. It carries no products, quantities, stock
movements or cost. It therefore **cannot represent a forgotten sale** — using it
that way moves the money while leaving stock and cost untouched, so the system
believes goods are still on the shelf and every margin computed afterwards is
wrong.

This must be surfaced as hint text in the dialog, not just recorded here. The
client-facing sentence: **"You can correct a balance. You cannot invent a sale."**

---

## 6. Phase 3 — Receiving from a party who owes nothing

### 6.1 The case

A customer pays a deposit, or pays in advance, or settles an Excel-era debt that
was never entered. Today `postManualTransaction` rejects any amount above
`outstanding` with `OVER_SETTLEMENT`. That is the wall the client hits.

### 6.2 The rule

Let `outstanding` be the `CreditBalance`, `invoiceBacked` the corrected sum of
open-invoice remainders, and `settleable = max(0, outstanding − invoiceBacked)`.
For a receipt/payment of magnitude `M`:

| Condition | Outcome |
|---|---|
| `M ≤ settleable` | Post normally. Unchanged behaviour. |
| `M > settleable` **and** `invoiceBacked > 0` | **Blocked** — `INVOICE_BACKED`, naming the invoices with links, as today. |
| `M > settleable` **and** `invoiceBacked == 0` | **Allowed with confirmation.** The excess drives the balance negative: the party now holds credit with us. |

The middle row is the invariant that matters and is unchanged: money that would
consume invoice-backed debt still goes through the invoice payment screen, so
`Invoice.paidAmount` and `CreditBalance` can never disagree.

### 6.3 Why not auto-allocate across invoices instead

An earlier proposal was to have the voucher match open invoices oldest-first so
the user never chooses. Rejected: it would be a **second implementation of the
payment path**, which is the most delicate money code in the system — it carries
cross-currency settlement, `PaymentAllocation` rows and realized FX gain/loss
(`fxGainLossBase`). Duplicating it to save a screen transition is a bad trade.
The existing block already names the blocking invoices with links, which is a
navigation affordance rather than a dead end.

### 6.4 Why a negative balance is already legitimate

Not a new concept. `postCreditEntry` has carried `allowNegative` since the credit
note work, documented as:

> a customer who returns goods on a fully-paid invoice is now in credit (we owe
> them), which is a real liability, not an error

and `validateCreditNote` (`modules/invoices/service.ts:3542`) says that credit is
discharged by a refund "or simply carried against their next document".
`statement.ts` documents a real ledger running `5,600 → 0 → −560 → 0` and renders
it as it stands. **The state exists, the ledger tolerates it, the statement
displays it correctly.** This adds a second door to it.

### 6.5 UI

When `M` exceeds `settleable` and nothing is invoice-backed, the dialog shows,
before submission:

> This is more than {party} owes. {amount} will be held as credit on their
> account.

Explicit acknowledgement, not a silent success — the user should never discover a
credit position by finding it on a statement later.

---

## 7. Phase 4 — Date correctness

Three changes, each small, each independently testable:

1. `createInvoiceFromOrder` copies `order.date` onto the invoice (D17).
2. `validateInvoice` and the vendor-invoice path pass `valueDate: invoice.date`
   to `postCreditEntry` (D17).
3. `order-builder.tsx` and `purchase-order-builder.tsx` gain a date input,
   defaulting to today. The schema and service already accept it; only the field
   is missing.

### 7.1 Scope limit, deliberate

**Stock is not backdated.** Delivery and receipt inputs carry no date field
(`modules/invoices/schema.ts`), so `StockMovement` rows stay at `now()`.
Backdating a document therefore moves the money ledger without moving the stock
ledger.

This asymmetry is **accepted for now and must be documented in the UI**: the date
field is described as the *document* date. Backdating stock is a separate
decision with real consequences for weighted-average cost — restating cost basis
retroactively changes the reported margin on sales already made — and is not
taken here.

---

## 8. Permissions

No new keys (D18). The existing split is already exactly right:

| Kind | Permission |
|---|---|
| `OPENING` (account or party) | `banking:manual-entry` |
| `RECEIVE` / `PAY` | `banking:manual-entry` |
| `ADJUSTMENT` (account) | `banking:adjust` |
| `PARTY_ADJUSTMENT` | `banking:adjust` |

`postManualTransaction` already derives the key from the kind; the new kind joins
the `banking:adjust` branch. Reversal continues to derive from the original row's
type, so reversal can never be a route around the permission that created it.

Viewing the party page requires `banking:read` for the statement tab, unchanged.

### 8.1 Reporting exclusions — what actually exists

D5 excluded cash `OPENING` / `ADJUSTMENT` from the cash-flow figure
(`modules/banking/service.ts:1894`), which filters on `AccountTxnType`.

**There is no equivalent flow report over `CreditEntry` today.** The only
consumers are the statement (`modules/third-parties/statement.ts`), which must
show every entry, and the credit list (`modules/banking/service.ts:1775`). So
D19 adds no filter now; it records the constraint for whoever writes the first
"how much did we bill this month" report over the credit ledger.

**A trap for that future author:** `flattenStatement`
(`modules/third-parties/statement.ts:186`) types its **synthetic opening row** as
`ADJUSTMENT` — it is a presentation placeholder, not a real entry. Any
type-based filtering over statement rows must key off the `isOpening` flag, not
the type, or it will silently drop opening balances from the export.

---

## 9. Explicitly out of scope

**Discount.** The client's modal has a discount field. It is deliberately not in
v1 for two reasons. First, its meaning is unresolved — rounding off 50 dinars
(كسر) and forgiving 500 are different operations with different accounting and
different tax consequences, and the answer must come from the client, not from
us. Second, **v1 already makes it expressible**: receive 4,950, then post a party
adjustment of 50 with the reason "rounding". v2 can collapse that into one
checkbox once we know which operation it is. Capability first, ergonomics later.

**Payment medium** (cash / cheque / transfer). `externalRef` already carries the
cheque or transfer number, and the account's own `type` distinguishes a drawer
from a bank. A real `medium` enum is a small additive change; it should wait
until we know whether he filters or reports on it.

**Cross-currency manual settlement.** A receipt into an LYD account can only
settle LYD debt, so a party owing USD cannot be paid from a dinar drawer by hand
— while the invoice payment screen *does* support this, with realized FX gain or
loss. The two paths disagree about what is possible, and the `OVER_SETTLEMENT`
message ("the party does not owe that much") misleads in exactly this case. Worth
fixing; a separate piece of work with its own FX decisions.

**Backdating stock.** See §7.1.

**Reconciliation-style account-first entry.** If the client turns out to enter
receipts while ticking down a bank statement, the account page may want its own
entry point back. Not built speculatively — confirm the workflow first.

---

## 10. Tests

`tests/banking/manual.test.ts`
- credit-note corrections to `settleable` (§3.3)
- party adjustment: raises and lowers a balance; writes `ADJUSTMENT`; no cash row
- party adjustment refused when it would consume invoice-backed debt
- party adjustment refused when it would drive the balance negative
- party adjustment requires a reason; rejects a future date
- receipt above `settleable` with no invoices → allowed, balance goes negative
- receipt above `settleable` with an open invoice → `INVOICE_BACKED`, names it

`tests/banking/manual-reversal.test.ts`
- a party adjustment reverses through `reverseCreditEntry`
- reversal requires `banking:adjust`, not `banking:manual-entry`

`tests/invoices/`
- `invoiceRemaining` agrees across all four call sites for one fixture
- an order's date reaches the invoice
- a backdated invoice's `ACCRUED` entry carries the invoice's date

`tests/third-parties/`
- statement: a party adjustment appears in `valueDate` order with the correct
  debit/credit side, and the running balance reconciles
- statement: a backdated invoice lands in the right position

---

## 11. Implementation notes

Two EXISTING tests in `tests/banking/manual.test.ts` asserted behaviour that
§6.2 deliberately replaces, and were updated rather than deleted — the fact each
was protecting still holds, it just resolves differently now:

- *"says OVER_SETTLEMENT, not INVOICE_BACKED, when the party owes nothing"* — the
  case is no longer a refusal at all; a receipt from a party who owes nothing is
  a deposit. Kept as an assertion that it asks for confirmation
  (`CONFIRM_CREDIT`) and still never blames invoices that do not exist.
- *"…beyond the outstanding balance entirely"* — now `INVOICE_BACKED` rather than
  `OVER_SETTLEMENT`, because the first tranche of such a payment would consume
  invoice-held debt, and that is the actionable half of the message. The test
  now also passes `acceptCredit: true` to prove acknowledgement is not a way
  round the invoice guard.

`getSettleableAction` gained `invoiceBacked` in its return. The form needs to
tell the two over-amount cases apart, and an over-credited party has
`outstanding === settleable === 0` while invoices still hold debt — deriving it
from the other two figures would wrongly offer the credit checkbox there.

`party-opening-dialog.tsx` was deleted; `party-ledger-dialog.tsx` supersedes it
with the opening balance as one of its four kinds.

Verified: 837 tests pass across 59 files, `tsc --noEmit` clean for `lib/`,
`modules/` and `app/`, `eslint` clean on every touched file, and
`next build` succeeds. The authenticated screens were **not** driven in a
browser — the app redirects to sign-in and no credentials were used.

---

## 12. Open questions for the client

Before Phase 3 is built, confirm the workflow rather than the feature request:

1. How many times a week did he press قبض in the old system? (Twice a year is a
   migration tool; ten times a day is core.)
2. **When a customer hands over cash, does an invoice for it already exist, or
   does the invoice come later?** This is the one that validates §6 — "the
   invoice comes later" makes credit-on-account the normal path, not the edge.
3. Show the last time he used the discount field (§9).
4. Did the old system ask which invoice a receipt was for, or just take the money?
5. Show a party statement immediately after posting one — what he expects to see
   is what he is actually buying.
