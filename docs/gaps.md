# Known gaps

Things we found while building something else and deliberately did not fix at
the time. Not a bug tracker and not a wishlist — each entry is something we
*know* is unverified, divergent or half-done, written down at the moment we
learned it so it doesn't get rediscovered by a customer.

Each entry says: what the gap is, how we found it, why it was left, and what
closing it would take.

---

## Print pagination is unverified

**What.** `app/(print)/layout.tsx` carries print rules scoped to `.doc-table`
that are supposed to repeat a table's header on every page, keep the totals
following the rows, and stop a row being sliced by the page edge:

```css
.doc-table thead { display: table-header-group; }
.doc-table tfoot { display: table-row-group; }
.doc-table tr    { break-inside: avoid; }
```

**How we found it.** Building the printable statement of account (2026-08-08).
A statement is the first document here that routinely runs past one sheet.

**Why it's still open.** Nothing in the database is long enough to test it. The
largest real statement is 7 rows, and an HTTP render check cannot see print
pagination at all — pagination happens in the browser's layout engine, after
everything a `curl` can observe. The `tfoot` rule is probably a no-op, since
document order is already the default for `tfoot`; that guess is also untested.

**To close.** A statement long enough to span pages (seed one, or wait for real
data) opened in a real print preview, or rendered through headless Chromium's
`page.pdf`. Check: header repeats on page 2+, no row split across the break,
totals land after the last row rather than at the top of a page. Both `ar` and
`en` — RTL page breaking is not the same code path.

**Blast radius if wrong.** Page 3 of a customer's statement is a wall of
unlabelled numbers. Bad, but visible the first time anyone prints a long one.

**Widened 2026-08-18 (Phase 4 §6.2/§6.4).** Three things joined the list of
things only a real print preview can settle:

1. **A5.** `DocumentSheet` now emits its own `@page { size: … }`, and the
   voucher and the payslip pass `A5`. Nothing here has ever produced an A5 page.
2. **The `@media screen` guard on sheet geometry.** The sheet's width and
   min-height are emitted under `@media screen` only, because the layout's print
   block releases `.doc-sheet` to `width: auto` and an unqualified rule in the
   later-rendering style tag would out-order that release. That reasoning is
   sound and entirely unobserved — if it is wrong, every document pins to one
   page's worth of box and long ones are truncated.
3. **The count sheet and the reorder report** are the first documents whose row
   count is unbounded by anything (a real catalogue is thousands of rows), so
   they are now the best test case the app has for the `.doc-table` rules — far
   better than a 7-row statement.

---

## ~~Two address renderers with different behaviour~~ — CLOSED 2026-08-18

`invoice-document.tsx` had already been moved onto the shared `PartyBlock` /
`AddressLines` before this was re-checked; the local `AddressBlock` is gone and
every document resolves the country code. Kept as a record that the entry was
verified rather than assumed still open.

---

## `line-items-table` was never extracted, and won't be

**What.** Spec §6.2 lists eight primitives. Seven exist (`DocumentSheet` +
`AddressLines`/`PartyBlock`/`DocumentMeta`, `DocumentHeader`, `DocumentFooter`,
`DocumentToolbar`, `SignatureBlock`, `TotalsBlock`). `line-items-table.tsx` does
not, and this is a decision rather than a to-do.

**How we found it.** Writing documents 2–8 (2026-08-18), which is exactly the
evidence the earlier version of this entry said to wait for.

**Why.** Three line tables now exist and they agree on nothing. The invoice's
carries money with conditional tax and discount columns; the stock document's
carries a product code and a warehouse and deliberately no money at all; the
count sheet's carries a blank box somebody writes in with a pen. A column-config
generic over those would be an interface invented rather than observed, and each
caller would spend more lines configuring it than it now spends rendering its
own `<table>`. What they genuinely share is not a component at all but a
STYLESHEET, and since the 2026-08-18 paper pass (spec §6.2.1) it is exactly
that: one `.doc-table` class in `app/globals.css` carrying the header rule, the
row borders, the cell padding, the banding and the pagination hooks. Each
document still writes its own `<table>` and its own columns, which is the part
they disagree about.

**To close.** Nothing. This is settled: the shared part was extracted, as CSS.
If a fourth table turns up shaped like one of the existing three, extract a
component from those two — not from all four.

---

## ~~An amount in words is missing from the voucher~~ — CLOSED 2026-08-31

`lib/number-to-words.ts` now spells the figure out and `voucher-document.tsx`
prints it under the amount, in both locales. The tests were the deliverable, as
this entry said: `tests/money/number-to-words.test.ts` pins 33 cases, and each
refusal test was verified by mutation (remove the guard, watch the test fail)
rather than by having passed on the first run.

Three decisions were taken while closing it, recorded because none is
re-derivable from the code:

1. **The LYD subunit is قرش, not درهم.** The earlier draft of this entry named
   درهم; that is the AED subunit. The dinar officially divides into 1000, but
   the app renders LYD at 2 decimals by product decision and the hundredth is
   what people actually say — `100.50` reads مائة دينار وخمسون قرشاً.
2. **فقط closes the line, and لا غير is not printed.** فقط seals the amount so
   nothing can be appended after it — the same job the traditional لا غير does,
   which is why that is not also printed, and the same job "only" does on the
   English side. It sits at the END, not the start (owner's call, and it makes
   the two locales mirror each other).
3. **The Arabic grammar is pinned, not assumed.** Dual (ديناران), the 3–10
   broken plural, the 11–99 singular accusative (تمييز), the singular genitive
   after round hundreds/thousands, and the construct-state nun-drop (مئتا دينار,
   not مئتان دينار) each have a named test. Every currency noun we carry is
   masculine, so the gender-polarity branch was not needed and does not exist —
   adding a feminine currency noun means adding it.

**Still unverified.** How the line *looks* on a printed A5 sheet. The markup is
asserted in `tests/documents/paper.test.tsx`; the paper is not, for the same
reason the pagination entry above is still open.

---

## Party settlements can't be reversed

**What.** `AccountTransfer` carries `reversalOf`/`reversedBy` and a Reverse
button that posts a mirror. `PartySettlement` has neither. Undoing a mistake
means recording a second settlement with the legs swapped, which is correct in
the ledger but leaves no link between the two and no sign on either that one
undoes the other.

**How we found it.** Building settlements (2026-08-09) — the transfer it is
modelled on has reversal, and the omission was noticed while copying the shape.

**Why it's still open.** Deliberate. Reversal is its own decision — whether a
settlement can be reversed after either party has transacted against the new
balance, what happens when the book rate has moved since, whether the reversal
gets its own number. Guessing at that before anyone has needed it would bake in
answers nobody asked for.

**To close.** Mirror `reverseTransfer`: `reversalOfId` + `reversedBy` on
`PartySettlement`, a `reversePartySettlement` posting the two opposite legs, and
the `ALREADY_REVERSED` / `IS_REVERSAL` guards. The cross-currency case needs a
decision first: reuse the original's frozen rates, or today's.

---

## The settlement form lets you compose a leg the party doesn't hold

**What.** `SettlementForm` offers every currency and both directions on the
`from` side, unconstrained by what that party actually owes. Pick a party whose
dollars sit on the *payable* side, choose `RECEIVABLE`, and the only feedback is
an `OVER_SETTLEMENT` error after submitting.

**How we found it.** Reviewing the form against the service (2026-08-09). The
service's refusal is correct and tested; this is purely that the form doesn't
help you avoid it.

**Why it's still open.** Constraining the `from` side needs each party's open
`CreditBalance` rows in the browser — either a fetch when the party changes, or
every party's positions loaded up front. Both are real work, and neither should
constrain the `to` side, which is deliberately free (transferring a debt to a
party who owes nothing yet is the normal case and creates their first balance).

**To close.** A small route or server action returning one party's non-zero
`(currency, direction, balance)` buckets, and the `from` currency/direction pair
becomes one select over those, showing the balance next to each.

---

## Statement voice: Arabic and English address different people

**What.** The Arabic statement speaks from our books — `مستحق لنا` / `مستحق علينا`
("due to us" / "due from us"), and `كشف حساب السيد/السادة`. The English speaks to
the customer — "Owes you" / "You owe", "Statement for".

**Why it's still open.** It's a judgement call about tone, not a defect, and the
owner hasn't picked. Both readings are internally consistent.

**To close.** A two-line edit in `lib/i18n/dictionaries/ar.ts` (or `en.ts`) under
`thirdParties.statement` — `direction`, `toolbar.receivable/payable`, and
`print.statementFor`.

---

## Statement colour and the discounts card stop at the screen

**What.** Three surfaces were deliberately left out of the 2026-08-14 statement
work (closing balance surfaced to the top, red/green by direction, per-party
discounts card):

1. **The printed statement is still mono.** `statement-document.tsx` renders its
   closing balance in black, without the `directionTone` colouring the screen now
   uses.
2. **The discounts card is screen-only.** Neither `/third-parties/[id]/statement`
   (print) nor the export registry knows about `getPartyDiscounts`.
3. **The discounts card is not exportable.** Someone who wants the figure in a
   spreadsheet has to read it off the screen.

**Why they're still open.** (1) is not just an omission: the print layout sets no
`print-color-adjust: exact`, so browsers drop background and text colour on paper
by default — adding the class would look done in the diff and change nothing in
the printed copy. The printed statement is also the customer-facing artefact,
where mono is arguably right. (2) and (3) are scope: the ask was for a place
"related to the statement" to see discounts, and the screen answers it. Whether a
customer's printed statement should carry a discount summary at all is a business
question nobody has been asked.

**To close.** (1) `print-color-adjust: exact` in the `@media print` block of
`app/(print)/layout.tsx`, then lift `directionTone` out of `party-statement.tsx`
so both components share it — do NOT duplicate the ternary. (2) add the fetch to
`getStatementForPrint` behind the same `invoices:read` check the page uses, and a
section to `statement-document.tsx`. (3) a resource in `lib/export/registry.ts`
reusing `getPartyDiscounts` with the page's own params, per the export layer's
existing pattern.

## No stored default price tier per customer

**What.** The sales picker now lets you add a line at retail OR bulk by clicking
either figure (`document-builder.tsx`, `addLine(id, tier)`). What it does not do is
*remember*: there is no field on `ThirdParty` saying "this one is a wholesale
account", so every line is an explicit choice and a keyboard Add (Enter, or the
＋ button) still defaults to retail.

**Why it's still open.** It was scoped out deliberately. A default tier is a
schema column, a migration, a field on the third-party form and a decision about
what happens when the default disagrees with the click — and the client's ask was
about *seeing* prices, not about automating them. The click-either-figure model
answers the actual complaint (bulk was unreachable without retyping) at zero
migration cost, and running it for a while is the cheapest way to find out whether
a stored default is even wanted.

**To close.** A nullable `priceTier` enum (`RETAIL`/`BULK`) on `ThirdParty`,
surfaced on the third-party form; `addLine`'s default tier reads it via the
selected customer instead of the hardcoded `"retail"`. The clickable cells stay —
a default is a starting point, not a lock, exactly like `ThirdParty.currency`.

## Price-history tooltip is per-party only

**What.** `getPartyPriceHistory` answers "what did THIS customer pay" and "what
did THIS vendor charge". It cannot answer "what is the best price anyone has
quoted me for this part", which is the other question a buyer asks.

**Why it's still open.** Chosen deliberately for symmetry with the sales side
(2026-08-14): a per-vendor figure is the one you quote back while negotiating
with that vendor. Cross-vendor comparison is a genuinely different feature with a
different UI — a column or a page, not three lines in a tooltip.

**To close.** A separate query (drop the `customerId` filter, group by vendor,
carry the vendor name), surfaced somewhere with room for it. Do NOT bolt it onto
the tooltip; the per-party list is already at the limit of what a hover can hold.

## Only the company NAME is bilingual

**What.** `Organization.nameAr` (2026-08-18) gives the company an Arabic name,
resolved everywhere by `orgName()` in `lib/org-name.ts`. `legalName` has no
Arabic sibling, so an Arabic invoice for a company that filled one in prints an
Arabic trading name stacked over a Latin legal name.

**Why it's still open.** Deliberate. A second copy of the legal name — and of
the address, which has the same property — is a second thing to keep in sync,
and unlike the trading name it is a registered string that is often only
*issued* in one script. The name is what a customer reads; the legal name is
what a lawyer reads.

**To close.** One nullable column and one more `orgName`-style fallback, if
somebody actually asks. Do not extend it to the address without a reason: four
more columns to keep in sync buys nothing a transcription does not.

## `loanDueAlertDays` has no data behind it

**What.** `AppSettings.loanDueAlertDays` ("alert this many days before a loan
falls due") is configurable on `/settings/preferences` and no code reads it —
because `Loan` has no due date and no installment schedule. A loan is a
principal and a running `outstanding`, settled whenever money arrives.

**Why it's still open.** Found during the 2026-08-18 dashboard rework, which
wired up its sibling `overdueInvoiceAlertDays` and could not wire this one. The
missing piece is a schedule model, not a query.

**To close.** Either a `LoanInstallment` model (due date + amount, repayments
allocated against installments the way invoice payments are) — at which point
the dashboard widget is a ten-line query — or drop the setting. Leaving a
configurable field that governs nothing is the worst of the three.

## Password reset has never been sent through a real SMTP server

**What.** The reset flow (spec §7.1, shipped 2026-08-31) is covered end to end
by `tests/auth/password-reset.test.ts` — token issue, single use, expiry,
session revocation, both locales, the audit rows — but every one of those tests
runs on the **log driver**. `lib/mail/smtp.ts` has never moved a byte.

**Why it's still open.** The suite deliberately never sends mail, and this
environment has no relay and no browser, so neither the SMTP handshake nor the
rendered email in a real client has been observed. The parts most likely to be
wrong are the ones a test cannot reach: TLS on port 587 vs 465, a relay that
rejects the `From` because it does not match the authenticated user, and the
Arabic template's rendering in Outlook — whose engine is Word's, not a browser's.

**To close.** On a real install: set `SMTP_HOST`/`SMTP_PORT`/`SMTP_USER`/
`SMTP_PASS`, turn `mailEnabled` on with a `mailFromEmail` the relay will accept,
then run one reset for an `ar` user and one for an `en` user and open both in a
real client. §7.1's "send test email" button is the tool for this and is not
built yet — it belongs with the rest of Phase 5.

## Duplicate detection stops at the two create forms

**What.** `findPartyDuplicates` / `findProductDuplicates` warn on
`/third-parties/new` and `/products/new` and nowhere else. Two doors into the
same tables do not pass through them:

1. **The import wizard.** `modules/products/import.ts` calls the shared
   `toData`, so imported rows ARE keyed and can be *found* by a later warning —
   but the import itself never asks. Importing the same price list twice
   creates every product twice, silently.
2. **Editing.** Renaming an existing party into the name of another one is not
   checked at all. Only `create` runs the check.

**How we found it.** Building the feature (2026-08-31) — both were scoped out
in the design rather than discovered afterwards.

**Why they're still open.** (1) is a different interaction, not a missing call.
A warning is a conversation with one person about one record; an import is 400
rows, and the answer has to be a per-row decision made in the wizard's existing
error/skip table — "12 of these already exist, skip them / create them anyway"
— which is a screen, not a branch. (2) is genuinely rarer (names are typed once)
and would fire on every save of an unchanged record unless the check excludes
the row being edited, which is a parameter the finder does not take.

**To close.** (1) call `findProductDuplicates` per row during the import's dry
run and surface the matches as a new skip reason alongside the existing ones.
(2) an `excludeId` on both finders, plus the same panel on the edit forms.

**Blast radius if wrong.** Bounded and visible: a duplicate that the form would
have caught, created by a route that does not. The keys are still written, so
nothing has to be re-derived once either door is closed.

---

## Duplicate overrides are audited for parties and not for products

**What.** `createThirdParty` records `meta.duplicateOverride` — the ids that
matched and were knowingly ignored — so "who deliberately created the second
شركة النور" is a query. `createProduct` records nothing, because products are
not on the command envelope yet (spec §8.1) and there is no audit row to put it
on.

**Why it's still open.** Not a decision about auditing; a consequence of the
envelope migration being unfinished. Adding a bespoke audit write to
`createProduct` would be a second way of writing audit rows, which is exactly
what `lib/command.ts` exists to prevent.

**To close.** Nothing on its own — it closes when products move onto the
envelope. The one thing to remember at that point: `createProduct` already
computes the duplicate list in the ACTION and throws it away, so the marker is
a parameter, not a new query.

## Hijri dates are read-only — every picker is still Gregorian

**What.** `lib/calendar/` renders dates in the Hijri calendar (architecture §23),
and nothing accepts one. Every `<input type="date">` in the app — invoice date,
payment date, the report period pickers — is the browser's native Gregorian
control. A user in Hijri mode reads ١٩ ربيع الأول and types 2026-09-01.

**How we found it.** Building the feature (2026-09-01). Scoped out in the design
rather than discovered afterwards.

**Why it's still open.** A Hijri picker is conversion-on-write, which is a
different feature from conversion-on-read and has a failure mode this design does
not: a wrong conversion on DISPLAY is visibly wrong and fixed by a re-render, and
a wrong conversion on INPUT is stored and silently wrong forever. It also needs a
custom control — no browser ships a Hijri date input — which means a calendar
popover, keyboard handling and RTL layout, none of which exist here yet.

**To close.** A `HijriDateInput` that keeps a Gregorian ISO value in a hidden
field and displays/parses Hijri, used only where a business date is entered.
Never on report period pickers, whose boundaries are Gregorian by design. The
conversion must go through `lib/calendar/config.ts`'s one constant so display and
input can never disagree about which variant this is.

**Blast radius if wrong.** Bounded today: the pickers are the same Gregorian
controls everyone has always used, and no stored date is affected either way.

---

## The Hijri variant has not been checked against a Libyan calendar

**What.** `HIJRI_CALENDAR = "islamic-umalqura"` (`lib/calendar/config.ts`) is the
civil Umm al-Qura calendar. ICU also offers `islamic`, `islamic-civil` and
`islamic-tbla`, and they disagree by up to a day on some months.

**Why it's still open.** Nobody has held the app's output next to the calendar
on the office wall. This is a local question, not a technical one, and guessing
harder does not answer it.

**To close.** Show an Arabic-speaking user a handful of dates spanning a few
months and ask. Because no Hijri value is ever persisted, changing the constant
re-renders history and migrates nothing — the whole reason it is one constant.

---

## `main-cost` orders overlapping transactions by timestamp

**What.** The `main-cost` reconcile check (`lib/reconcile/cost-usd.ts`) replays
each product's events in `createdAt` / `validatedAt` order. Two transactions
that overlap in time are replayed in that order, which need not match what
each one read. For example, a delivery commits while a receipt is still in
flight: the delivery read the old average, but its movement is stamped after
the receipt's. When that happens the check reports a `main-cost` failure on
live writes that were correct.

The clocks also differ by column. `validatedAt`, `receivedAt` and a BACKFILL
row's `createdAt` come from the app clock. Stock movements and
`ProductCostChange.createdAt` use the database default, which is the
transaction's start. If the two clocks disagree, back-to-back actions can swap
order in the replay. On one host today they agree, so this is harmless.

**How we found it.** Review of books Phase 1b, Task 5 (2026-11-28).

**Why it's still open.** It needs two stock writes on the same product within
milliseconds of each other, which is rare for this business. The cure costs
more than the gap.

**To close.** Record a commit order the replay can trust, such as a sequence
taken under the product row lock. Or have the check retry and whitelist a
failure whose events sit within one transaction's span.

---

## Imported opening stock gets no USD cost

**What.** An opening-stock row in the product import carries `unitCost` but no
`sourceType`, so its movement's `unitCostMain` stays null. The same opening
stock typed in the UI (an INITIAL movement with a cost, source MANUAL) gets a
USD cost. The main-cost replay agrees with each write, so the check passes, but
the two paths differ.

**How we found it.** Final review of books Phase 1b (2026-11-28).

**Why it's still open.** Phase 1b promised no change to import behaviour, and
nothing reads the column yet.

**To close.** Give import movements a source, or have the import fill
`unitCostMain` the way the UI path does, and teach the replay the same rule.

---

## A USD sale paid in dinars by transfer can only be refunded in dollars

**What.** A USD invoice paid in dinars by transfer is settled at the bank rate,
and its payment books a bank rate difference (`bankRateDiffUsd`, books Phase
1c). A refund of it is a credit note in USD, and a credit note can only be
refunded from an account in its own currency (`postRefund` refuses anything
else with `CURRENCY_MISMATCH`), at the note's frozen rate with no typed rate.
So the customer who paid dinars can only be given dollars back, and the
payment's `bankRateDiffUsd` is never reversed: the books keep a bank rate
difference on dinars that, in effect, went back out as dollars.

**How we found it.** Planning books Phase 1c (2026-11-29); mechanism corrected
in the Phase 1c final review.

**Why it's still open.** Refunds of paid USD sale invoices are rare, and the
user chose to keep 1c to payments and the counter.

**To close.** Allow a USD credit note to be refunded from a base-currency
account by the method the customer originally paid (cash or transfer), at that
method's rate, and reverse the original payment's bank rate difference in
proportion to what is refunded.

---

## A corrected bank rate does not restate past payments

**Closed 2026-12-28.** No longer applies: there is one rate per currency and nothing reads bank rates.

**What.** Correcting a bank rate (Settings › Exchange rates) only affects later
lookups. Payments and counter sales already settled at the wrong rate keep
it, with their `bankRateDiffUsd`. Unlike a cash-rate correction, the
correction screen does not list them.

**How we found it.** Planning books Phase 1c (2026-11-29).

**Why it's still open.** Payments are never edited here (Rule 9); the cure is a
reversing entry, and nothing needs it yet.

**To close.** List the payments that used a corrected bank rate, and offer a
reversal and re-entry.

---

## A backdated bank payment mixes two day boundaries, and forms preview today's rates

**What.** A transfer payment dated an earlier day takes that business day's
latest bank rate (capped at now), but its cash rate is read at the end of the
UTC day of the date, so the two rates can come from different moments of the
day. Separately, the payment and counter forms preview today's rates even when
the date is backdated; the server's figure is the one stored. (The screens
send the bank rate they showed, and a transfer dated today is refused with
`BANK_RATE_CHANGED` if it changed; a backdated one is deliberately not
compared, since the screen showed today's rate, not that day's.)

**How we found it.** Review of books Phase 1c, Task 3 (2026-11-29).

**Why it's still open.** Backdated transfers are rare and the difference is a
few minutes of a day's rates. The stored figures are consistent, only the
preview differs.

**To close.** Read both rates through one day window, and have the forms ask
the server for the rates of the chosen date.

---


## A cash-rate correction moves a counter sale's gap but not its credit note's

**What.** Correcting a cash rate recomputes the bank rate difference of the
counter sales that used it (`Invoice.bankRateDiffUsd`), but not that of their
credit notes. After the correction, a sale and its full refund no longer cancel
exactly.

**How we found it.** Review of books Phase 1c, Task 4 (2026-11-29).

**Why it's still open.** It needs a cash-rate correction on a day that also had
a refunded counter sale paid by transfer.

**To close.** Recompute the credit notes' gaps in the same correction.

---


## The credit-notes test "fills only the gaps" is flaky

**What.** The test orders its rows by `description`, which is not unique, so
the order can differ between runs. It failed once during 1c and passed on a
re-run.

**How we found it.** Task 3 of books Phase 1c (2026-11-29).

**Why it's still open.** It is a test-ordering problem, not a product bug.

**To close.** Order by a unique column, or give the rows distinct descriptions.

**Done in 2b.** The test orders by quantity (its two lines differ there), and
it and its sibling pick the invoice's lines by quantity rather than position,
since `getInvoiceCreditables` reads them unordered.

---


## Reports in dollars: small leftovers from 1d

**What.**

- The bank rate difference card is not in the export or on the print sheet.
- Credit-note refund payouts are summed without a sign on that card. None
  carries a bank rate difference today.
- The before/after page shows raw currency codes, its months carry the sales
  report's own label (a bare "2026-05", not a month name), and its "uncosted"
  note wording is terse.

**How we found it.** Review of books Phase 1d (2026-12-01).

**Why it's still open.** None changes a figure; they are wording and
completeness.

**To close.** Add the card to the export if the client wants it, and tidy the
wording.

---

## Journal: known loose ends from Phase 2a

**What.**

- The purge bypass (`makhzan.ledger_purge`) is a convention, not access
  control. Any database role can `SET` it, and the app role owns the tables
  anyway.
- The PENDING_APPROVAL to POSTED paths (unbalanced, closed period) and the
  REJECTED path are untested. REJECTED is not terminal; Phase 3 decides what
  it means.
- The cash account code range 1101-1199 caps the business at 99 bank
  accounts. After that `createAccount` fails with an untranslated
  `LEDGER_CODE_RANGE_FULL`.
- ~~`TRUNCATE` bypasses the immutability triggers~~ Done in 2b (migration
  `20261203100000_journal_truncate_guard`).
- ~~`systemAccountId` does a `createMany` on every call~~ Done in 2b.
- ~~`postJournal` accepts an amount of 0 and JS numbers for money~~ Done in 2b
  (positive amounts, `Money` narrowed).

**How we found it.** Final review of books Phase 2a (2026-12-02).

**Why it's still open.** None of it can bite while the journal is empty and
only `postJournal` writes to it.

**To close.** A translated error for the full code range when the 99th bank
account is in sight.

---

## Books 2b: rules refuse rows with no USD figure or cost

**What.** Every posting rule reads stored figures only. A row with no USD
figure (`RuleError` `MISSING_USD`) or no unit cost (`MISSING_COST`) is refused,
never booked as zero. A manual stock movement worth less than a cent is refused
too (`INVALID_FACTS`), because it would post no lines. Old rows from before the
USD measurement hit these.

**Why it's still open.** Nothing calls the rules yet.

**To close.** In 2d, decide how history replay treats such rows (skip and list
them, or fill them first).

**How we found it.** Planning books Phase 2b (2026-12-02).


**Done in 2d.** The loaders fill old rows instead (the user chose this on 2026-12-05): rows from before the first USD rate take the first rate ever entered, cost-less stock takes the product's average at the time. Nothing stored is written; the replay lists every fill. Delivery lines with no cost and cross-currency expense payments with no settledAmount are not filled and stay failures (see "Books 2d: what the fill leaves out").
---

## Books 2b: transfers post nothing while stock is one account

**What.** A warehouse transfer moves stock between warehouses with no
journal entry. There is one `stock` account, and journal lines carry
`productId` but no `warehouseId`.

**Why it's still open.** Correct while the books do not split stock by
warehouse. If they ever do, transfers need a rule.

**To close.** Add a `warehouseId` tag to journal lines and a transfer rule, if
the business asks for stock by warehouse in the books.

**How we found it.** Planning books Phase 2b (2026-12-02).

---

## Books 2b: USD-cost reconcile skips stock corrections too

**What.** `adjustStock` now records the product's `costPriceUsd` on the
`ADJUSTMENT` movement. The USD-cost reconcile expects null there, so
`expectedCostUsd` skips manual `ADJUSTMENT` movements, as it does credit-note
returns. They still count toward stock on hand.

**Why it's still open.** Nothing checks the stored cost on a correction, and
the backfill will not fill old nulls on them.

**To close.** In 2d, compare each correction's cost with the product's average
cost at its time.

**How we found it.** Task 6 of books Phase 2b (2026-12-03).

---

## Books 2b: USD-cost reconcile skips credit-note return movements

**What.** Return movements from a credit note (`SALE_RETURN_IN`,
`PURCHASE_RETURN_OUT`) now carry a `unitCostMain` (the credited delivery's or
receipt's average cost, else `Product.costPriceUsd`). The USD-cost reconcile
(`lib/reconcile/cost-usd.ts`) replays a running average and has nothing to
compare that with, so it skips those movements.

**Why it's still open.** Nothing checks the stored cost, and the backfill will
not fill old nulls on them.

**To close.** In 2d, check each return movement against the delivery or receipt
cost it was taken from.

**How we found it.** Task 4 of books Phase 2b (2026-12-03).

---

## Books 2b: a landed-cost payment slice can round to 0.00 USD

**What.** `landedCostPayment` drops a line whose USD is 0.00, so a payment slice
whose booked USD (`landedShareUsd`) rounds to 0.00 leaves no `landedCostsToPay`
debit, and its held amount in the line's currency goes with it.

**Why it's still open.** Nothing shows whether stored data can produce such a
slice (a tiny instalment against a large line).

**To close.** In 2d, check whether any `LandedCostPayment` has a zero booked
share, and decide how to book it.

**How we found it.** Review of books Phase 2b, Task 5 (2026-12-03).


**Done in 2d.** A line that holds an amount never drops to 0.00: `keepCents` (applied in `postRule`) books it at 0.01 and sends the cent to `rounding`.
---

## Books 2b: partial payments of a dinar invoice can leave a cent in receivables

**What.** `invoicePayment` books each `PaymentAllocation.amountUsd` on its own,
and `paymentFx` rounds each allocation separately. An invoice of 100 LYD at 7
(14.29 USD in receivables) paid in three parts of 33.33, 33.33 and 33.34
clears 4.76 + 4.76 + 4.76 = 14.28, leaving 0.01 USD in receivables with
nothing held. Refunds and landed-cost payments avoid this with a cumulative
curve; invoice payments do not.

**Why it's still open.** The fix belongs in the service (book each
allocation's USD as the cumulative booked USD minus what earlier allocations
cleared) or in a 2d rounding sweep, not in the rule, which only reads stored
figures.

**To close.** Make the payment service store the cumulative share, or have 2d
sweep zero-held USD residues on control accounts to `rounding`.

**How we found it.** Final review of books Phase 2b (2026-12-03).


**Done in 2d.** Not swept. The nightly check compares held amounts, so a USD-only residue never fails it; Phase 3's revaluation clears it.
---

## Books 2b: the 2d stock check must add up movements, not qty x average cost

**What.** The `stock` account is built from each movement's own cost: deliveries
at their frozen cost, returns at the historical delivery or receipt cost,
manual stock-ins at `Product.costPriceUsd` without moving the average. So the
balance will not equal on-hand quantity x `costPriceUsd`.

**Why it's still open.** 2d has not written the check yet.

**To close.** In 2d, compare the `stock` account per product with the sum of
that product's movement values (qty x `unitCostMain`, rounded per movement as
the rules round), not with quantity x average cost.

**How we found it.** Final review of books Phase 2b (2026-12-03).


**Done in 2d.** `journal-stock` in `lib/reconcile/journal.ts`.
---

## Books 2b: one unreproduced full-suite failure under load

**What.** During Task 2 of books Phase 2b, one full `pnpm test` run failed a
test that passed on re-run and in isolation. The machine was running other
test suites at the same time. It has not happened since and the failing test
was not recorded.

**Why it's still open.** It could not be reproduced.

**To close.** If a full-suite failure shows up again, record the test name and
the run's load, and look for a missing `orderBy` or a shared-row race.

**How we found it.** Task 2 of books Phase 2b (2026-12-02).

---

## Books 2b: a tiny refund instalment can round to 0.00 USD

**What.** `creditNoteRefund` drops a line whose USD is 0.00, so a refund of a few
dirhams (0.03 LYD at 7) leaves no `customerCredit` or `receivables` line, and its
held amount in the note's currency goes with it. The USD still adds up.

**Why it's still open.** Same case as the landed-cost payment slice above, and
just as unlikely in real data.

**To close.** Decide it together with the landed-cost slice in 2d.

**How we found it.** Re-reading the final 2b review fixes (2026-12-04).


**Done in 2d.** Kept at 0.01 by `keepCents`.
---

## Books 2c: Phase 3's revaluation must include salary advances

**Closed 2026-12-28.** No longer applies: month close does not revalue any more.

**What.** `giveAdvance`, `repayAdvance` and the deduction in `paySalary` move
`salaryAdvances` at each event's own rate. After a rate move, an advance repaid
in full leaves a USD balance with no dinars behind it.

**Why it's still open.** Revaluation is Phase 3, and the spec's account list
does not name `salaryAdvances`.

**To close.** Add `salaryAdvances` to the accounts the month-end revaluation
covers.

**How we found it.** Planning books Phase 2c (2026-12-05).

---

## Books 2c: what the 2d nightly check must compare

**What.** Loans share `CreditBalance` with trade debt, and a hand-entered
receipt can pay down either, so account by account the books will not match it.
Compare groups, per party and currency: RECEIVABLE = `receivables` +
`loansGiven`; PAYABLE = `payables` + `customerCredit` + `loansTaken`. Also
check:

- `expensesToPay` per currency = sum of `amount − paidAmount`
- `salariesToPay` per employee and currency = sum of `grossSalary − paidAmount − advanceDeducted`
- `salaryAdvances` per employee = `advanceOutstanding`

**Why it's still open.** 2d has not written the check yet.

**To close.** Write the 2d check with these groups.

**How we found it.** Planning books Phase 2c (2026-12-05).


**Done in 2d.** `journal-parties` (the groups), `journal-to-pay` (the three lists plus `landedCostsToPay`), and `journal-cash`, `journal-stock`, `journal-transit`, `journal-coverage`.
---

## Books 2c: correcting an exchange rate changes invoices already posted

**What.** A rate correction rewrites the stored USD figures on invoices. A
journal entry already posted from the old figures will no longer match.

**Why it's still open.** Nothing posts yet, so there is nothing to repost.

**To close.** In 2d, make the correction reverse and repost the entries it
affects.

**How we found it.** Planning books Phase 2c (2026-12-05).


**Done in 2d.** `correctExchangeRate` reposts each touched invoice or credit note, its discounts, its payments and its refunds (`repostIfPosted`), keeping the entries' dates. Closed months are Phase 3's question.
---

## Books 2c: 2d must pair the two rows of an undone party balance

**What.** Undoing a party's opening balance or adjustment after the balance has
moved writes two `CreditEntry` rows, one on each side. `partyEntry` needs both
together, at the original row's rates. Only one of them carries `reversalOfId`
(the column is unique), so the other has no link back. Booked apart, at its own
day's rate, it can leave hundreds of dollars in opening balances.

**Why it's still open.** Reading the rows is 2d's job.

**To close.** When posting live, pass both rows, since they come from one call.
For the history replay, the missing part is the original amount less the linked
row: find the MANUAL row with no cash for the same party, currency, type and
value date, on the other side, for exactly that amount. Or store the link in a
new column.

**How we found it.** Final review of books Phase 2c (2026-12-05).


**Done in 2d.** New column `CreditEntry.pairedWithId`, set on every crossing. Old rows are paired by matching (same party, currency, type and value date, within a second, for exactly the remainder); an unmatched one fails as "unpaired crossed reversal" and the replay counts it.
---

## Books 2c: rows worth nothing have nothing to post

**What.** A payslip with a zero gross salary, or any row worth less than a cent,
gives an entry with no lines, which `postJournal` refuses as `EMPTY_ENTRY`.

**Why it's still open.** The rules only turn facts into lines; deciding what to
skip is the caller's job.

**To close.** In 2d, skip these rows instead of recording a failure.

**How we found it.** Planning books Phase 2c (2026-12-05).


**Done in 2d.** `postSource` returns EMPTY and records nothing; the coverage check accepts a source whose rule gives no lines.
---

## Books 2c: old expenses on credit have no rule

**What.** `ACCRUED` credit rows with `sourceType` `EXPENSE` came from an older
expense flow. No rule books them.

**Why it's still open.** Today's code no longer writes them, and we have not
checked whether production has any.

**To close.** Count them on a production copy before the 2d replay. If there are
any, add a rule.

**How we found it.** Planning books Phase 2c (2026-12-05).


**Done in 2d.** Rule `oldExpenseCredit` (source `OLD_EXPENSE_CREDIT`); the replay prints the count. Still to do: read the count on a production copy.
---

## Two future-date tests fail just after midnight on a PC east of UTC

**What.** In `tests/banking/manual.test.ts`, "rejects any manual entry dated in
the future" and "rejects a party opening dated in the future" build tomorrow's
date in UTC, while `rejectFutureDate` uses the machine's local day. At UTC+4
they fail between 00:00 and 04:00. With `TZ=UTC` they pass.

**Why it's still open.** Unrelated to the books work.

**To close.** Use the business timezone (`businessIsoDay`) in both the tests and
`rejectFutureDate`.

**How we found it.** Running the suite at 00:51 during books Phase 2c
(2026-12-05).

---

## Books 2c: someone who is both customer and vendor can show two wrong lines

**What.** A sale return opens `customerCredit`. Paying that credit back by hand
debits `payables`, because the party is a vendor. Both lines stay wrong by the
same amount, in opposite directions. Changing `isVendor` between an entry and
its undo does the same. Total debts and profit are right.

**Why it's still open.** `CreditBalance` does not say which kind of debt a
PAYABLE is.

**To close.** Reclassify per party when reporting, or keep one payable account
per party.

**How we found it.** Final review of books Phase 2c (2026-12-05).

---

## Books 2c: a party share worth under half a cent loses its line

**What.** A 500 LYD receipt against a 0.02 LYD debt posts no `receivables` line,
so the books keep 0.02 LYD that `CreditBalance` does not have.

**Why it's still open.** Same family as the tiny refund and landed-cost slices
above.

**To close.** Decide it with those in 2d: give the small side 0.01, or give the
check a tolerance.

**How we found it.** Final review of books Phase 2c (2026-12-05).


**Done in 2d.** Kept at 0.01 by `keepCents`.
---

## Books 2c: old salary cash rows may have no payslip payment

**What.** Migration `20260713010000_payroll` deleted old `SalaryPayment` rows
and kept their `SALARY` cash rows. `paySalary` has no facts for those, so the
replayed cash account would not match `BankAccount.balance`.

**Why it's still open.** We have not checked whether production has any.

**To close.** Count them on a production copy before the 2d replay. If there are
any, add a rule.

**How we found it.** Final review of books Phase 2c (2026-12-05).


**Done in 2d.** Rule `oldSalaryCash` (source `OLD_SALARY_CASH`); the replay prints the count. Still to do: read the count on a production copy.
---

## A bank account's currency can be changed after it has movements

**What.** `updateAccount` accepts a new currency at any time. The balance then
reads as the new currency, and `manualCash` would undo an old entry at the wrong
USD value.

**Why it's still open.** It is older than the books and needs a decision on the
form.

**To close.** Refuse a currency change once the account has transactions.

**How we found it.** Final review of books Phase 2c (2026-12-05).

---

## A payslip month such as 2026-13 is accepted

**What.** The payslip form's check allows any two digits for the month.
`payslipDate` would date 2026-13 in January 2027.

**Why it's still open.** Only reachable in a browser without a month picker.

**To close.** Tighten the pattern in `modules/banking/schema.ts` and refuse it
in `payslipDate`.

**How we found it.** Final review of books Phase 2c (2026-12-05).

---

## Books 2d: what the fill leaves out

**What.** Two kinds of old row are not filled and fail with a recorded reason:
a delivery line with no `unitCostMain` (its cost is the product's average, which
is unknown exactly when a fill would be), and an expense paid from an account in
another currency whose `settledAmount` could not be read back. The stock check
also takes a filled cost from the entry it was booked in, so the fill itself is
not cross-checked.

**Why it's still open.** None of them can be counted without a production copy.

**To close.** Read the replay's failed list on staging; fix the rows or add a
fill if there are many.

**How we found it.** Building books Phase 2d (2026-12-05).

---

## Books 2d: stock movements from older code paths have no rule

**What.** The journal books stock movements with source `MANUAL`, none (the
import), `RECEIPT`, `DELIVERY` and `CREDIT_NOTE`. A movement with another source
(older code wrote `PURCHASE`, `INVOICE` and `ADJUSTMENT`) is booked by nothing.
The stock check shows it as a difference.

**Why it's still open.** Not known whether production has any.

**To close.** Count them on a production copy; book them like manual movements
if there are any.

**How we found it.** Building books Phase 2d (2026-12-05).

---

## Books 2d: a big product import posts one entry per opening row

**What.** In shadow mode the import posts every opening-stock movement inside
its own transaction. Its timeout was raised to 120 s for this; an import of
many thousands of rows could still run out.

**Why it's still open.** Imports that large are rare, and with the mode OFF
nothing changes.

**To close.** Post an import's opening stock as one entry, if it ever bites.

**How we found it.** Building books Phase 2d (2026-12-05).

---

## Books 3a: the journal's date filter uses the server's midnight

**What.** The journal list's date filter goes through `dateBounds`, like every
other list, which reads a picked day from the server's own midnight. An entry
made between 00:00 and 02:00 Tripoli time can fall outside the day it belongs
to. The trial balance and the account ledgers filter on the entry's month
(`period`), which is always the business-timezone month, so they are not
affected.

**Why it's still open.** Every list in the app shares this behaviour; fixing
one would make the journal disagree with the others.

**To close.** Make `dateBounds` use the business timezone, for every list at
once.

**How we found it.** Planning books Phase 3a (2026-12-07).

---

## Books 3a: smaller things left on the books screens

**What.**

- The account ledger has no search box, on purpose: a running balance over the
  lines that match a word would be a made-up number. Party and currency filters
  narrow it instead.
- An income or expense account whose lines are all from before the fiscal year
  still shows in the trial balance as a row of zeros; its result sits on the
  "Prior years' result" line.
- The ledger's opening balance is the first row of page one, so page one shows
  one row more than the page size.
- The journal search finds an entry by its number, its reason or the name of
  its document type ("فاتورة", "Goods receipt"), but not by the document's own
  reference (an invoice number such as INV-0042). That needs a lookup through
  every source table.

**Why it's still open.** None changes a figure.

**To close.** Revisit if the client finds any of them confusing.

**How we found it.** Building books Phase 3a (2026-12-07).

---

## Books 3b: manual entry approval (deferred)

**What.** Every manual entry posts as POSTED at once. There is no approval limit
and no `journal:approve` permission. PENDING_APPROVAL and REJECTED exist in the
enum but nothing uses them. Two things must be decided when approval is built:

- A pending entry needs a number. `JournalEntry.number` is unique and required.
  Moving an entry from PENDING_APPROVAL to POSTED is an UPDATE, and both the
  balance trigger and the period trigger fire on UPDATE, so a pending entry whose
  month has since closed can never be approved.
- REJECTED is not immutable. The immutability trigger guards POSTED only (see
  "Journal: known loose ends"). Decide whether REJECTED is final and, if it is,
  extend the trigger. The paths PENDING_APPROVAL to POSTED and to REJECTED are
  untested.

**Why it's still open.** The client chose to start without approval (2026-12-08).
One trusted permission holder posts directly.

**To close.** Add an approval limit setting and a `journal:approve` permission,
settle the two points above, and test both paths. The month-close checklist in
3c should then also require that no entry is left pending in the month.

**How we found it.** Planning books Phase 3a (2026-12-07); deferred in 3b
(2026-12-08).

---

## Books 3b: partners in owner money

**What.** Owner deposits and withdrawals post to one pair of accounts, owner's
capital and owner's drawings. There is no way to say which partner put money in
or took it out.

**Why it's still open.** The client has one owner (2026-12-08).

**To close.** Give each partner a capital and a drawings account (user accounts
can hold them already) and add a partner choice to the owner kinds in "Add
transaction", with the rule posting to that partner's pair.

**How we found it.** Planning books Phase 3b (2026-12-08).

---

## Books 3b: no fixed-asset register

**What.** Buying equipment, a vehicle or a shop fit-out has no place in the app.
It can be booked by hand with a manual entry to a user asset account, but nothing
tracks the asset, its cost or its depreciation.

**Why it's still open.** Out of scope for 3b, and the client has not asked for
it.

**To close.** Plan a fixed-asset register: assets, purchase date and cost,
a depreciation schedule that posts monthly entries, and disposal.

**How we found it.** Planning books Phase 3b (2026-12-08).

---

## Books 3c: journal mode can be set to OFF after months are closed

**What.** Closing a month needs the journal mode to be SHADOW or LIVE, but nothing stops someone setting it to OFF afterwards. While it is OFF nothing posts to the journal, so documents dated in a closed month are accepted by the app and never reach the books.

Rerunning the history replay (`pnpm db:replay:journal`) after months are closed aborts the whole replay with PERIOD_CLOSED when any source without an entry (one written while the mode was OFF, say) is dated in a closed month: the replay goes through the same guard, which re-throws a closed month even in forced SHADOW.

**Why it's still open.** Switching the journal off is a rare, deliberate act by the owner, and the Periods page shows a note while it is OFF. The replay is an operator tool, run once at go-live.

**To close.** Refuse the switch to OFF once any month is closed, or at least ask for confirmation that names the closed months.

**How we found it.** Building books Phase 3c (2026-12-08).


---

## Books 3c: revaluation reads every money account; a new money account type must be added to its list

**Closed 2026-12-28.** No longer applies: month close does not revalue any more.

**What.** The revaluation covers every cash account and a fixed list of party and employee accounts (receivables, customer credit, payables, loans given and taken, salary advances, salaries to pay, expenses to pay, landed costs to pay). A new kind of account that holds a foreign currency would be left out of the revaluation without any warning.

**Why it's still open.** The list is short and every account in it is known today.

**To close.** When a new foreign-currency account type is added, add it to the list in `lib/ledger/revaluation.ts`, and add a test that the new type is revalued.

**How we found it.** Building books Phase 3c (2026-12-08).


---

## Books 3c: the revaluation rate counts the end of the UTC day

**Closed 2026-12-28.** No longer applies: month close does not revalue any more.

**What.** The month-end revaluation reads the rate through the end of the UTC day of the month's last day. The business timezone is Tripoli, two hours ahead, so a rate entered between 00:00 and 02:00 Tripoli time on the 1st of the next month is used to value the closing month.

**Why it's still open.** The window is two hours, and nobody normally enters a rate then. The preview before the close does not show the rate, so a wrong one shows only as unexpected new USD figures.

**To close.** Read the rate at the real end of the month in the business timezone, the same way the period dates are built.

**How we found it.** Building books Phase 3c (2026-12-08).


---

## Books 3c: failing check titles show in English on the close review

**What.** On the close review page, when a nightly journal check fails, its title shows in English even in the Arabic screen. The reason line next to it is translated.

**Why it's still open.** The titles come from the check definitions, which have no Arabic text. It only appears when a check fails.

**To close.** Give each journal check an Arabic title in the dictionaries and look it up by the check's key.

**How we found it.** Building books Phase 3c (2026-12-08).


---

## Books 3c: the close does not lock out postings already in flight

**What.** Closing does not stop a posting that is already running. A back-dated post that commits while the close is running can land in the month being closed after the revaluation was worked out, so that month closes with a figure the revaluation did not cover.

**Why it's still open.** The window is a few seconds, and it needs a back-dated post at the same moment as a close, by a different person.

**To close.** Take a table lock on the journal inside the close transaction so postings wait until it finishes.

**How we found it.** Building books Phase 3c (2026-12-08).


---

## Books 3d: the dinar cost does not move with a late landed cost

**What.** A landed cost added, edited or deleted after goods were received moves only the dollar cost (the average dollar cost of the product, the stock and the cost of goods sold in the books). The dinar cost (`costPriceBase`), the receipts, the stock movements' unit cost and the margins of invoices already issued stay as they were.

**Why it's still open.** This was the user's decision on 2026-12-08: the dinar side is left alone until the Phase 4 reports decide how a dinar cost should follow a dollar one.

**To close.** Decide whether the dinar cost should follow, then move `costPriceBase` and the stock movements by the same share, and say what happens to past margins.

**How we found it.** Building books Phase 3d (2026-12-08).


---

## Books 3d: Sales & margin does not show the cost-of-goods-sold share until the Phase 4 P&L

**What.** The part of a late landed cost that belongs to goods already sold is booked to Cost of goods sold in the journal. The Sales & margin screen reads the cost from the invoices, so it does not show that part.

**Why it's still open.** The share exists only in the journal. The profit and loss report in Phase 4 is where it will show.

**To close.** Build the Phase 4 profit and loss, and make sure it reads cost of goods sold from the journal. Decide whether Sales & margin should note the difference.

**How we found it.** Building books Phase 3d (2026-12-08).


---

## Books 3d: a late landed cost can make the main-cost check flag an old receipt

**What.** A receipt with no stored dollar rate (made before Phase 1b) is still costed from the invoice's current landed cost lines. This happens in the main-cost check (`receiptRatesFromInvoice` in `lib/reconcile/cost-usd.ts`) and in the backfill (`loadReceiptInvoiceRates`). A late landed cost on such an invoice changes those lines, so the check would flag that receipt's lines.

**Why it's still open.** Only invoices received before Phase 1b with no stored rate are affected, and only when a late cost is entered on them.

**To close.** Store the rate on those old receipts (a one-off backfill), or make the check use the lines as they stood at receipt time.

**How we found it.** Building books Phase 3d (2026-12-08).


---

## Books 3d: goods in transit orders adjustments by insert time, receipts by receipt date

**What.** To work out the landed costs "before" a receipt, the transit check orders landed cost adjustments by `createdAt` and receipts by `receivedAt`. A receipt entered with an earlier date could see a different "before" set than the one used when it was posted.

**Why it's not a problem today.** `Receipt.receivedAt` is always `new Date()` (`modules/invoices/service/purchases.ts`), so a back-dated receipt cannot happen, and an adjustment is always inserted after the invoice lock is taken. The two clocks agree.

**To close.** Only if receipts ever get a user-entered date: then store on each receipt which adjustments existed when it was posted, or order everything by one clock.

**How we found it.** Building books Phase 3d (2026-12-08).


---

## Books 3d: there is no delete button for landed costs

**What.** `deleteLandedCostAction` exists and works (it books the reversal, or an adjustment after a receipt), but no screen calls it. A landed cost cannot be deleted from the app. This was already true before 3d.

**Why it's still open.** It was never added to the landed cost page, and 3d did not change screens beyond the lock.

**To close.** Add a Delete button on the landed cost page using the ConfirmAction dialog, shown only while no payment exists.

**Addendum.** The adjustments of a deleted landed cost are not visible on any screen: `landedCostId` is cleared on delete, and the purchase invoice page has no adjustments list. They remain only in the journal (linked to the invoice).

**How we found it.** Building books Phase 3d (2026-12-08).


---

## Books 3d: goods returned to the vendor still count as received

**What.** When a late landed cost is split, the quantity "received" is what the receipts say. Goods later returned to the vendor still count as received, so their share of the cost is treated as belonging to goods no longer on hand and goes to Cost of goods sold.

**Why it's still open.** Treating returns as reducing the received quantity needs a decision on how a return interacts with the oldest-sold-first rule.

**To close.** Net returned quantities off the received quantity per product when splitting.

**How we found it.** Final review of books Phase 3d (2026-12-08).


---

## Books 3d: product dollar cost is updated without a product row lock

**What.** A late landed cost reads `Product.costPriceUsd`, changes it and writes it back without locking the product row. A concurrent receipt on another purchase order for the same product can lose one of the two updates. The same race already existed between two receipts.

**Why it's still open.** It needs a row lock (or an atomic update) on the product in both the receipt and the adjustment paths.

**To close.** Lock the product rows (`SELECT ... FOR UPDATE`) before reading the cost in both paths.

**How we found it.** Final review of books Phase 3d (2026-12-08).
