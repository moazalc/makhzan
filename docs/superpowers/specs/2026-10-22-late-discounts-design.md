# Late discounts (#21)

Date: 2026-10-22. Status: design, waiting for the user's approval. Not built.

## Why

A customer is invoiced 1000. When they come to pay, the seller agrees to take 950. Today the app cannot record that: an invoice only takes a discount while it is a draft. Once issued, every payment counts toward the total, so the invoice sits at "partially paid" forever with 50 open that nobody will ever collect. Suppliers do the same to us when we pay them.

The user wants a discount to be possible at any point after an invoice is issued, recorded honestly, and visible where it matters. Sales only for now: supplier discounts were dropped as too complicated for this round.

## Goals

- **A late discount** can be given on any issued **sale** invoice that still has something open.
- **Amount or percentage**, entered the same way as the draft screen's whole-invoice discount (`Order.discountPct` / `Invoice.discountPct` form: amount or percent, either one fills the other).
- **Never more than what is still open** on the invoice (`invoiceRemaining` in `lib/invoice-remaining.ts`, extended to subtract discounts).
- **Two places to give it:**
  1. **Receive payment:** when the amount being allocated to an invoice is less than what's open, an option "the rest is a discount" turns the gap into a discount in the same transaction.
  2. **The invoice page:** a "Give discount" action. It works whether or not anything has been paid.
- **An optional note** (a description), shown wherever the discount shows.
- **A new permission** that allows giving (and undoing) late discounts. No amount limit.
- **The invoice stays as issued.** Its total, lines and print do not change. The discount is its own entry.
- **It shows:**
  - On the invoice's payments tab (the settlement table, `modules/invoices/settlements.ts`) as its own row kind, "Discount".
  - On the customer's statement as its own line, "Discount on INV-2026-0012", lowering the balance.
  - In what the party owes everywhere (`CreditBalance`, aging, the return screen's money section, dashboards).
- **Status:** when payments + discounts (+ credit notes, as today) cover the invoice, it reads **Paid**.
- **Profit:** a late discount lowers the invoice's revenue and profit in **the invoice's own month**, not the month the discount was given (confirmed by the user: a September invoice discounted in October lowers September). In Sales & margin, which opens by invoice, it lowers that invoice's row.
- **Undo:** a discount can be undone from the invoice page by anyone with the permission. The invoice goes back to partly paid / unpaid.
- **A return after a discount refunds what was actually charged.** A customer who paid 950 of 1000 after a 50 discount and returns everything gets 950 back, not 1000. A partial return gets its share: half the goods back means 475. (The user: "the amount they paid. why would they get more?")

## Non-goals

- Discounts from suppliers: vendor bills and purchase orders. Dropped by the user for now ("a bit complicated"). Product cost is not touched.
- Discounts on drafts. Drafts already have line and whole-invoice discounts.
- Counter sales. They are paid on the spot; their discount is given before validation as today.
- Changing tax. The discount comes off the invoice's open total; tax figures and tax reports stay as issued.
- A printed document for the discount. The statement is enough (the user's answer).
- A maximum discount, approvals, or a required reason.
- Converting old manual "fake discount" entries. The user confirmed nobody did this; leave existing data alone.
- Statement fixes #4, #8, #9. Those stay at the very end of the backlog.

## Anti-goals (would count as failure even if it "works")

- An invoice that still says "partially paid" when nothing is collectable.
- A party balance, statement or aging figure that disagrees with the invoice's own open amount.
- Profit counted twice or not at all: the discount must lower profit exactly once, and undoing it must restore exactly that.
- Undo that erases history. The statement keeps the discount and its reversal, the same way a reversed payment shows today.
- A return that hands back more than the customer was actually charged.
- A discount that can push the open amount below zero, including through a race with a payment or a return in another tab.
- The existing per-party "Discounts" panel (`modules/third-parties/discounts.ts`) and the new entries contradicting each other.

## Constraints (from the codebase)

- Money flows through two ledgers: cash (`AccountTransaction`) and obligations (`CreditEntry`, with a running `balanceAfter` per party, currency and direction, written through `postCreditEntry`). A late discount moves no cash, so it is a `CreditEntry` only.
- `CreditEntry` rows are immutable; corrections are reversals (`reversalOfId`). Undo must follow that.
- An invoice's open amount is `invoiceRemaining()`. Payments are capped by it (`OVER_PAYMENT`). Every place that reads it (payment caps, return money section, aging, status) must see discounts.
- Status today is set from `paidAmount >= total` at payment time. With discounts, "Paid" must be derived from the full open amount, and recomputed on discount, undo, payment and return.
- Foreign-currency invoices: the obligation lives in the invoice's currency and settles at the invoice's booked rate (see `registerPayment`). A discount is in the invoice's currency at the invoice's rate, so it creates no FX gain or loss.
- Sales & margin and the profit figures recognise profit when the invoice is issued, and returns reverse it (client decision). Returns appear as their own negative rows; a late discount does not. It adjusts its invoice's row.
- Documents and money never cross to the client as `Decimal` (existing rule).
- Permissions are in `lib/rbac/permissions.ts`; every service function starts with `enforce(...)`, and every page with `guardPage(...)`.
- Today's permission for making a return is `invoices:create` + `invoices:validate`. A return's refund must now account for discounts.

## Decided with the user

- Both entry points: on receive/pay, and a "Give discount" button on the invoice page.
- Allowed before any payment.
- Amount or percentage, like the draft screen.
- Sales only; supplier discounts are out for now.
- Never more than what's open.
- The invoice stays as issued; the discount is its own entry.
- Its own line on the statement.
- No printed discount paper; the statement is enough.
- It lowers the invoice's profit, in the invoice's own month (a September invoice discounted in October lowers September).
- A new permission; no amount limit.
- No required reason; an optional note.
- It can be undone.
- A return after a discount refunds only what was actually paid / charged.
- Old fake-discount entries: none exist; out of scope.

## My calls (the builder may revisit these with a reason)

- **Storage:** a new `InvoiceDiscount` table (invoice, amount, amount in base at the invoice's rate, percentage as entered if any, date, note, user, `cancelledAt` / `cancelledBy`), plus the `CreditEntry` it posts and, on undo, the reversing `CreditEntry`. Not a money-only credit note: a credit note is a return document with lines, a number and a refund path, and the user wants this to read as a discount everywhere. A new `CreditEntryType`, `DISCOUNT`, so the statement can label it without guessing (`modules/third-parties/line-kind.ts` gains a `discount` kind).
- **Percentage base:** the percentage is of the invoice's total, as on the draft screen. The resulting amount is what's stored and capped.
- **Date:** the discount carries the date it was given (defaults to today, editable like a payment's date). The statement orders it by that date. Profit attributes it to the invoice's date regardless.
- **Receive payment flow:** one "the rest is a discount" switch per invoice allocation row, shown only to users with the permission and only when the allocation leaves something open. The discount is written in the same transaction as the payment.
- **Undo** = cancel: mark the row cancelled, post the reversing `CreditEntry`, recompute status. Allowed any time, since adding the amount back can never over-collect.
- **Cancelling an invoice** that has a live discount is blocked until the discount is undone, the same rule as payments.
- **Returns:** the credit for returned goods is scaled by the share of the invoice that was discounted. With live discounts D on an invoice of total T, a return of value V credits `V × (T − D) / T`. If a discount is later undone, the returns already made keep their figures; the builder must make sure the open amount still cannot go negative (cap the undo, or refuse it, if a return has since used up the room). Flag this to the user if it becomes a real conflict.
- **The return document after a discount:** its lines and tax print at full value as today, followed by a "less earlier discount" row; the credit note's stored `total` is the scaled figure, so `invoiceRemaining`, the refund cap and the return's negative row in Sales & margin all use what was actually charged (950, not 1000), and profit is never reduced twice.
- **Tax:** a late discount is a cut in pre-tax revenue only. All of it comes off revenue and profit; tax figures stay as issued, on the invoice and on any later return.
- **Percentage after a partial return:** the percentage still applies to the original total; the cap on what's open is the safety net.
- **Status names:** no new status. "Paid" means nothing is open. The invoice page's summary shows the discount as its own line under payments.
- **Permission name:** `invoices:discount`, "Give and undo late discounts". Granted to the admin role by default.
- **The per-party Discounts panel** (`modules/third-parties/discounts.ts`) adds late discounts to its figure, since they are concessions, counted by the date they were given, and its explanatory comment and UI note change to match.
- **What's New:** one entry in `lib/releases.ts`, as a new version.

## Left to the builder

- Exact UI layout of the "Give discount" dialog and the payment-row switch, following the existing dialogs (the receive payment dialog, the return screen).
- How status recompute is centralised so payment, discount, undo and return all go through one function.
- Report/query changes needed so Sales & margin, sales pulse, aging and dashboards net discounts correctly; find every reader of `invoiceRemaining`, `paidAmount` and invoice totals used as revenue.
- Tests: at minimum the cap (never below zero, including concurrent payment), undo restoring every figure exactly, the return-after-discount refund (950 not 1000; 475 for half), a foreign-currency invoice, and the statement line.
