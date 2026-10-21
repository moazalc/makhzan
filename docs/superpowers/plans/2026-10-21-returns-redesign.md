# Returns Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One-screen return (مرتجع) that posts on confirm. It has an honest money section, statuses that say what happened to the money, and a Returns card on the invoice.

**Architecture:** The bodies of `createCreditNote` and `validateCreditNote` move into `…Tx` helpers. A new `createReturn` runs build → validate → optional refund in one transaction. A new `Invoice.creditOpened` column records how much of a return became credit, and the derived `returnStatus` reads it. The UI is the existing builder rewritten, plus a card on the invoice pages.

**Tech Stack:** Next.js (app router, server actions), Prisma/Postgres, zod, vitest (DB-backed), Tailwind/shadcn.

**Spec:** `docs/superpowers/specs/2026-10-21-returns-redesign-design.md`

## Global Constraints

- One name: "مرتجع" / "Return". The vendor side is "مرتجع إلى مورد" / "Return to vendor". No user-facing "إشعار دائن", "المخصوم" or "Credit note" left in `lib/i18n/dictionaries/{ar,en}.ts`.
- No new DRAFT returns from the UI. Old drafts stay validatable and discardable.
- `createReturn` enforces `invoices:create` and `invoices:validate`.
- Statuses: `REFUNDED`, `PARTLY_REFUNDED`, `CREDIT`, `ABSORBED`. DRAFT and CANCELLED pass through.
- Comments follow the file's existing style: explain why, briefly.

## Review Focus

1. Party already holds credit (owed = 0) and the return is fully paid back → everything is leftover, cash allowed up to the total. Test in Task 2.
2. A refund larger than the leftover → `OVER_REFUND`, nothing posted (the transaction rolls back, no return is left behind). Test in Task 2.
3. Walk-in customer with no cash → `WALK_IN_REQUIRES_PAYMENT`, and nothing posted. Test in Task 2.
4. Return dated before the invoice → `RETURN_BEFORE_INVOICE`. Test in Task 2.
5. A legacy return that was fully absorbed is later refunded from other credit → capped by `creditOpened`, so `OVER_REFUND`. Test in Task 1.

---

### Task 1: `creditOpened` column, backfill, `returnStatus`, refund cap

**Files:**
- Modify: `prisma/schema/invoices.prisma` (Invoice model)
- Create: `prisma/migrations/<timestamp>_invoice_credit_opened/migration.sql`
- Modify: `modules/invoices/service.ts` (`validateCreditNote` body, `postRefund`, `getCreditNoteRefundable`)
- Modify: `modules/invoices/credit-note-status.ts`
- Test: `tests/invoices/credit-notes.test.ts`

**Interfaces:**
- Produces: `Invoice.creditOpened: Decimal`.
- Produces: `type ReturnStatus = "DRAFT" | "CANCELLED" | "ABSORBED" | "CREDIT" | "PARTLY_REFUNDED" | "REFUNDED"`.
- Produces: `returnStatus(row: { status; creditOpened; refundedAmount }): ReturnStatus`.

- [ ] Add `creditOpened Decimal @default(0) @db.Decimal(16, 2)` after `refundedAmountBase`. Generate the migration with `pnpm prisma migrate dev --create-only --name invoice_credit_opened`, then append this backfill:
  `UPDATE "Invoice" i SET "creditOpened" = s.amt FROM (SELECT e."sourceId", SUM(e."amountDelta") amt FROM "CreditEntry" e JOIN "Invoice" n ON n.id = e."sourceId" WHERE e."sourceType" = 'CREDIT_NOTE' AND e."amountDelta" > 0 AND e.direction::text = CASE n.direction WHEN 'SALE' THEN 'PAYABLE' ELSE 'RECEIVABLE' END GROUP BY e."sourceId") s WHERE i.id = s."sourceId";`
- [ ] Failing tests:
  - "a return on a paid invoice records what it opened as credit": paid invoice of 100, return of 40 → `creditOpened` is 40, `returnStatus` is `CREDIT`.
  - "a return on an unpaid invoice opens no credit": `creditOpened` 0 → `ABSORBED`.
  - "refunds are capped at what the return opened": party gets extra credit some other way, absorbed return → `refundCreditNote` throws `OVER_REFUND`.
  - Update "refunded note reads PAID" to expect `REFUNDED` from `returnStatus`, and a partial refund to read `PARTLY_REFUNDED`.
- [ ] Implement:
  - In validation, capture `postCreditEntry`'s returned row. If `row.direction !== side`, store `row.amountDelta` as `creditOpened`.
  - Change the cap in `postRefund` and `getCreditNoteRefundable` to `min(openCredit, creditOpened − refundedAmount)`.
  - Replace `creditNoteDisplayStatus` with `returnStatus` and update its 3 importers. Map the chip tone in `modules/invoices/status-tone.ts` with `returnTone(s)`: REFUNDED ok, PARTLY_REFUNDED warn, CREDIT info, ABSORBED muted.
- [ ] Run `npx vitest run tests/invoices`. Expected: pass, except the 2 known refund-date failures.
- [ ] Commit.

### Task 2: `createReturn` in one transaction; atomic counter refund

**Files:**
- Modify: `modules/invoices/schema.ts`
- Modify: `modules/invoices/service.ts`
- Modify: `modules/invoices/actions.ts` (remove `refundAtCounterAction`)
- Test: `tests/invoices/returns.test.ts` (new)

**Interfaces:**
- Produces: `returnInputSchema` = `creditNoteInputSchema` extended with `date?: string`, `refundAccountId?: string`, `refundAmount?: string`, `externalRef?: string`. Type: `ReturnInput`.
- Produces: `createReturn(input: ReturnInput): Promise<{ note: Invoice; cashTxnId: string | null }>`.
- Produces: `getReturnContext(invoiceId): Promise<{ owed: string; heldCredit: string; isWalkIn: boolean; lineWarehouses: Record<string,string> }>`.
  - `owed` is the party's balance on the invoice's side, in its currency.
  - `heldCredit` is the opposite-side balance.
  - `lineWarehouses` maps invoiceLineId → the warehouseId the goods left from: the delivery lines for a sale, the receipt lines for a purchase, matched by productId. Missing lines get no entry.
- Produces: new `InvoiceError` code `RETURN_BEFORE_INVOICE`.

- [ ] Failing tests:
  - Unpaid invoice of 100, return of 40, no refund → VALIDATED note, stock back, `creditOpened` 0, status `ABSORBED`.
  - Paid invoice of 100, return of 40, `refundAmount: "25"` → refunded 25, status `PARTLY_REFUNDED`, and one `CREDIT_NOTE_REFUND` cash row carrying `externalRef`.
  - `refundAmount` above the leftover → `OVER_REFUND`, and no CREDIT_NOTE invoice exists afterwards.
  - Walk-in with no account → `WALK_IN_REQUIRES_PAYMENT`, nothing left behind.
  - A date before the invoice date → `RETURN_BEFORE_INVOICE`.
  - `note.date` equals the given date, and the CREDIT_NOTE CreditEntry's `valueDate` equals it too.
  - `refundAtCounter` still passes `tests/invoices/counter-sale.test.ts`.
- [ ] Implement:
  - Split the two bodies into `createCreditNoteTx(tx, input, userId, date?)` and `validateCreditNoteTx(tx, id, opts, userId)`. Pass `valueDate: note.date` to the ADJUSTMENT.
  - `createReturn` enforces both permissions, checks the date (not before `invoice.date` by day, not after today), then runs build → validate (`returnToStock` and per-line warehouses come from the build) → `postRefund` when `refundAmount > 0`, dated `input.date`. Walk-in with no refund account is rejected by validate, as today.
  - `refundAtCounter` calls `createReturn` with `refundAmount` = the note's refundable leftover. Compute it inside the transaction: refund the full open credit when the amount is omitted and `refundAccountId` is set.
  - Delete `refundAtCounterAction`, and `counterRefundSchema` if nothing else uses it.
- [ ] Run `npx vitest run tests/invoices`. Expected: as before, plus the new tests.
- [ ] Commit.

### Task 3: Return screen

**Files:**
- Rewrite: `modules/invoices/components/credit-note-builder.tsx` (component renamed `ReturnBuilder`, file renamed `return-builder.tsx`)
- Modify: `app/(app)/invoices/[id]/credit/page.tsx`, `app/(app)/invoices/purchases/[id]/credit/page.tsx`
- Modify: `modules/invoices/actions.ts` (`createReturnAction` replaces `createCreditNoteAction`)
- Modify: `lib/i18n/dictionaries/ar.ts`, `en.ts` (`invoices.creditNote` block)

**Interfaces:**
- Consumes: `createReturn` and `getReturnContext` (via `queries.ts`), `PaymentPaperworkFields` and `usePaymentPaperwork`, payment accounts in the invoice currency.
- Produces: `createReturnAction(direction, prev, formData): Promise<DialogFormState & { redirectTo?: string }>`. It returns `{ ok, posted, redirectTo }` so the client uploads the slip and then calls `router.push(redirectTo)`.

- [ ] Build the layout the approved mockup shows.
  - Fields: date (default today, `min` = invoice date, `max` = today) and note. Then the lines table, with the warehouse prefilled from `lineWarehouses` (fallback: blank, required). Then the "goods returned" switch, on by default.
  - Money section: `owed → owed − absorbed`, the leftover, and a radio between cash (amount capped at the leftover, account, paperwork) and keeping it as credit. When the leftover is 0, show the "taken off what they owe" line. Walk-in: cash only, amount fixed to the leftover.
  - An "on confirm" summary line, then "تأكيد المرتجع".
- [ ] The preview total mirrors `lineAmounts`, including `invoice.discountPct`, and is rounded per line. Put the helper in `lib/` so the client can import it, and make the service use the same helper.
- [ ] Rename the strings across both dictionaries to "مرتجع / Return" wording. Add the money-section strings.
- [ ] Run `npx tsc --noEmit` (no new errors outside `tests/`) and `npx vitest run`.
- [ ] Manual check in the dev server: a sale return on a paid invoice and on an unpaid one, and a purchase return.
- [ ] Commit.

### Task 4: Returns card on the invoice, statuses on lists and filter

**Files:**
- Create: `modules/invoices/components/returns-card.tsx`
- Modify: `app/(app)/invoices/[id]/page.tsx`, `app/(app)/invoices/purchases/[id]/page.tsx`
- Modify: `modules/invoices/credit-note-columns.tsx`, `modules/invoices/filters.ts`, `modules/invoices/service.ts` (`listInvoices` gains `returnStatus?: ReturnStatus[]`), both returns list pages
- Test: `tests/invoices/invoice-list-filters.test.ts`

**Interfaces:**
- Consumes: `returnStatus` and `returnTone` (Task 1), `RefundCreditNoteDialog`.

- [ ] Failing test: filtering returns by `REFUNDED` finds a fully refunded return, and `CREDIT` excludes it. Implement it with Prisma field refs (`prisma.invoice.fields.creditOpened`).
- [ ] The card lists the invoice's VALIDATED returns.
  - Each row shows the number, date, items × qty, a warehouse note, the amount, a status chip, and a refund dialog when `refundable > 0` and the user has `invoices:update`.
  - The card sits above the tabs on non-return invoices that have returns.
- [ ] The returns lists use the new status chip and a `returnStatus` multi-select filter in place of the stored-status one.
- [ ] Run the tests and tsc. Commit.

### Task 5: Cleanup and handover

- [ ] Fix the stale comment in `credit-note-status.ts`.
- [ ] Add a What's New entry in `lib/releases.ts` under the current unreleased version, following the existing pattern.
- [ ] Update `docs/remainingtasks.md`: mark #3 as done and add the new migration to the deploy notes.
- [ ] Run `graphify update .`, then the full `npx vitest run` and `npx tsc --noEmit`. Commit.
