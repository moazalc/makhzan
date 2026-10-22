# Returns (مرتجع) redesign

Task #3. The client says returns are not clear to their users. The mockup the user approved:
https://claude.ai/artifact/AvmPkjHG8FTqx6WmGnd2CZ

## Why

Users get lost in today's flow. Five things cause it:
- one thing has four names;
- a draft that does nothing until it is validated;
- stock that is off by default;
- a cash refund that can quietly be 0;
- refunds that are hidden on the credit note's own page.

## Decided by the user

- **No drafts.** One screen. Confirming posts the return: ledger, stock and cash, all in one transaction.
- One name everywhere: **مرتجع / Return** (the vendor side reads "مرتجع إلى مورد / Return to vendor").
- "Goods returned" is **on by default**. Each line's warehouse is prefilled from where the goods left: the delivery for a sale, the receipt for a purchase.
- A money section with real figures. Only the leftover can go back as cash, and the screen shows that amount and caps the input at it. The cash amount can be partial; the rest is kept as credit.
- A date field.
- Statuses: Refunded / Partly refunded / Kept as credit, plus a 4th, **"Taken off what they owe" (خُصم من المستحق)**. The user accepted it with the mockup.
- The invoice gets a "Returns" card listing its returns, each with its status and a refund button.
- Bank ref (SWIFT) and slip upload on the cash part, the same `PaymentPaperworkFields` every other money form uses.
- Purchases get the same treatment.
- Fix the bugs listed in `docs/remainingtasks.md`.

## How the money works (existing ledger, unchanged)

The return posts an ADJUSTMENT of −total on the party's RECEIVABLE (sale) or PAYABLE (purchase) with `overflow: "CROSS"`. The party's balance is **party-wide per currency**, not per invoice. So:

- `owed` is the party's current balance on that side, in the invoice currency.
- `absorbed = min(total, owed)` comes off what they owe.
- `leftover = total − absorbed` crosses to the other side as credit. Only this part can be paid back in cash.

The screen says "Customer owes (all invoices) X → Y after this return". The mockup said "on this invoice". This is the honest figure, because it is the one the ledger uses.

## Data

- New column `Invoice.creditOpened Decimal(16,2) default 0`: how much this return put the party in credit (the crossed amount). It is set at validation from the CreditEntry row the ADJUSTMENT wrote on the opposite side.
- The migration backfills it for existing validated returns from `CreditEntry` (`sourceType = 'CREDIT_NOTE'`, `sourceId = note.id`, direction opposite to the note's side, positive amountDelta).
- Derived status (`returnStatus`), for VALIDATED returns:
  - `creditOpened = 0` → ABSORBED
  - `refundedAmount >= creditOpened` → REFUNDED
  - `refundedAmount > 0` → PARTLY_REFUNDED
  - otherwise → CREDIT
  - DRAFT and CANCELLED pass through.
- A refund on a return is capped at `min(open credit on the ledger, creditOpened − refundedAmount)`. The old cap was the note's total.

## Service

- `createReturn(input)`: one transaction. It builds the lines (today's `createCreditNote` body), validates them (today's `validateCreditNote` body), then optionally refunds `refundAmount` from `refundAccountId` with `externalRef`. It returns the note plus the cash row id, so the slip can be uploaded.
  - Input adds `date`, `refundAccountId`, `refundAmount`, `externalRef`, and per-line `warehouseId`.
  - Enforces `invoices:create` **and** `invoices:validate`.
  - The return date can't be before the invoice date or in the future. The ledger entry and the refund are dated with it.
- `createCreditNote` and `validateCreditNote` stay as internal building blocks: the tests use them, and old drafts still need validating. Their bodies move into `…Tx(tx, …)` helpers.
- `refundAtCounter` becomes `createReturn` with the full leftover in cash, so it is atomic.
- Remove the dead `refundAtCounterAction`.

## Screens

- **Return screen** (`/invoices/[id]/credit` and `/invoices/purchases/[id]/credit`). One form:
  - date and note;
  - lines (sold, already returned, available, qty, warehouse, amount);
  - the "goods returned" switch;
  - the money section;
  - a one-line "on confirm" summary;
  - the button "تأكيد المرتجع / Confirm return".
  - The preview total applies the invoice's document-wide discount, using the same math as `lineAmounts`.
  - After a successful post, the slip uploads and the page goes to the invoice.
- **Walk-in customer**: the money section offers cash only, for the full leftover. The server already requires this.
- **Invoice page**: a "Returns" card when the invoice has returns. Each row shows the number, date, what came back and where, the amount, a status chip, and a refund button when something is still refundable. It reuses `RefundCreditNoteDialog`.
- **Return's own page**: keeps working. The status chip uses the new statuses. The validate dialog and the discard button stay, for old drafts only.
- **Returns lists** (sale and purchase): the status column and the filter use the new statuses. The filter queries `creditOpened` and `refundedAmount` with Prisma field references.

## My calls (the user can override)

- Making a return needs both create and validate rights, because it now posts.
- Old drafts in the database stay openable and can be validated or discarded. No new ones can be made.
- The "owes" figure is party-wide, as explained above.
- Stock movements keep "now" as their time. `MovementArgs` has no date, and adding one is out of scope.

## Out of scope

- Discounts at any point (#21) and statement work (#4, #8, #9).
- Printing changes.
