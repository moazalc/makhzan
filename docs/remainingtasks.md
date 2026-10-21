# Remaining tasks

Handover for the next session. Written 2026-10-21, at the end of release v1.0.2.

## Where things stand

- All work is on branch `fix/tier0-bugs`, pushed to `origin`. It is **not merged** into `master` and **not deployed**.
- What shipped on this branch is listed in the What's New entry v1.0.2 (`lib/releases.ts`).
- Test baseline:
  - `npx vitest run`: everything passes except 2 known failures in `tests/invoices/credit-note-balance.test.ts` (the refund-date tests).
  - `npx tsc --noEmit`: 69 errors, all in `tests/`, none in app code.
- Commit `3c70084` is named "smthn". It is a work-in-progress save from before a PC crash. Its content is completed by `d1c99d2`.

## How the user wants to work

- Keep answers short, plain and intuitive. No walls of text or tables.
- **Do not touch the prod admin login** (`admin@makhzan.local` / `admin`). The user will change it themselves.
- Statement work goes at the very end (see below).
- For UI design choices, the user likes to see mockups as artifacts before deciding.

## Client decisions already made

- Profit is recognised when the invoice is **issued**, and returns reverse it.
- A payment received without an invoice is kept as **credit** on the party's account.
- Weeks start on a setting (`AppSettings.weekStartDay`), **Sunday** by default.
- Sales & margin opens by **invoice**. Returns are their own negative rows.
- "SWIFT" means the bank transfer reference, stored in `AccountTransaction.externalRef`.
- Print engine layout: to be discussed with the user first.

## Next up: #3, returns (credit notes) redesign

The client says returns are not clear to their users. The current flow is mapped below. A redesign was proposed, and **the user has not answered the open question yet**, so ask it first.

### How it works today

- **Start**: the "مرتجع" button on the invoice goes to `/invoices/[id]/credit`, which renders `CreditNoteBuilder` (`modules/invoices/components/credit-note-builder.tsx`). Purchases mirror this under `/invoices/purchases/[id]/credit`.
- **Create**: `createCreditNote` (`modules/invoices/service.ts`) makes a **DRAFT**. The draft posts nothing.
- **Validate**: `validateCreditNote`, through the "اعتماد" dialog (`credit-note-validate-dialog.tsx`). It:
  - posts an ADJUSTMENT to the party's receivable or payable, with `overflow: "CROSS"`;
  - returns the stock only if `returnToStock` is set;
  - can refund cash on the spot.
- **Refund later**: `refundCreditNote` → `postRefund`, from the credit note's own page.
- **Display**: a credit note is an Invoice row with `type: CREDIT_NOTE` and uses the same detail page (`isCreditNote` branches). Its status chip comes from `creditNoteDisplayStatus`.
- **Typical case**: "2 of 5 parts back from a paid invoice, cash refund" takes 3 screens, 1 dialog and about 7 clicks.

### What confuses users

1. **Names are mixed**: مرتجع, إشعار دائن, المرتجعات and المخصوم all mean the same thing. Separately, "الآجل" (`/banking/credit`) is unrelated to returns.
2. **Two steps**: the draft does nothing until validated. Forgotten drafts silently hold the returnable quantity.
3. **Stock is easy to miss**: "البضاعة رجعت" is **unticked by default**, so many returns bring no stock back.
4. **Cash can quietly refund 0**: "cash back" refunds nothing when the customer still owes money, and the screen doesn't say so.
5. **Refunds are hidden**: they live only on the credit note's page, not on the invoice.
6. **Statuses read oddly**: a return shows "Unpaid / Paid" for its refund progress. The list's status filter checks the stored status, so it never finds refunded notes.

### Bugs found along the way

- **Builder total is wrong**: the preview (`credit-note-builder.tsx:63`) ignores the invoice's document-wide discount, but the server applies it.
- **No date**: the builder has no date field, so the note is always dated "now".
- **Dead counter refund**: `refundAtCounterAction` (`modules/invoices/actions.ts`) is unused, and it redirects to `/invoices/credit-notes/{id}`, a route that does not exist.
- **Stale comment**: `credit-note-status.ts` says purchases have no refund flow. They do (`postRefund` handles both directions).

### Proposed redesign (shown to the user, not yet approved)

- One name everywhere: **"مرتجع / Return"**.
- One screen: pick quantities, choose what happens to the money, confirm. **Confirm posts it.**
- "Goods returned" is **on by default**, with the warehouse prefilled from the original delivery.
- A money section with real figures:
  - "Customer owes 500 → 300 after this return"
  - "Give 200 cash back from [account]", with the actual amount shown and capped
  - "Keep 200 as credit"
- A date field.
- Statuses: Refunded / Partly refunded / Kept as credit. Fix the list filter to match.
- The invoice shows a "Returned" card, and you can refund from the invoice.
- Purchases (vendor returns) get the same treatment.
- Fix the bugs above.

**Open question to ask the user first:** should a return still be saveable as a draft?
- No drafts (recommended)
- Optional "Save as draft"
- Keep today's draft → validate flow

After that answer, follow the brainstorming flow: write a spec in `docs/superpowers/specs/`, get it approved, then build.

## Other remaining tasks

### Invoices & orders

- **#21 Discounts at any point** in an invoice's life. This needs a study of the edge cases first.
  - It is also the root cause of part of #4: users made manual opposite-side entries to fake late discounts.

### Printing

- **#2 Print engine**: a proper engine, and a rethink of every printed document. Discuss the layout with the user first.
- **#17 Print transfers**: depends on #2.

### The user's own two

- **"How it works" docs**: the app is now too big to remember. The user wants an in-app or docs explanation of each flow.
- **Simpler UX**: everything within 2 clicks, especially statements and warehouses. Do per-page UX passes.

### Optional, asked earlier and never answered

- Add the bank ref / SWIFT and bank-slip upload to the "refund now" option when validating a return. This probably folds into #3.

### At the very end: statements

- **#4**: "owes you" and "you owe" sometimes don't match.
  - Known root cause: manual opposite-side entries used as workarounds for the missing late discount (#21) and invoice-less payments (#9).
- **#8**: a "Show notes" option in the statement's View menu.
- **#9**: receive a payment that isn't tied to an invoice. Decided: keep it as credit.

## After deploying this branch

- Migrations run on deploy. New this round: `20261021092451_settings_week_start_day`.
- Run `pnpm db:fix:product-names` once.
- The user changes the prod admin password themselves.
- Restart the dev server after pulling, because the Prisma client changed.
