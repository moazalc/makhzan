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

---

## Two address renderers with different behaviour

**What.** `AddressLines` in `components/document/document-sheet.tsx` resolves a
stored ISO country code to a name (`CN` → `China`) when given a locale.
`modules/invoices/components/invoice-document.tsx` has its own local
`AddressBlock` that prints the bare code.

**How we found it.** The statement's first render against real data printed
`JIANGSU / CN` in a customer's address block.

**Why it's still open.** Fixing the invoice's copy means changing what the four
existing print pages put on paper, which belongs with the refactor that puts
them on the shared primitives — not with a statement build.

**To close.** Part of the `invoice-document.tsx` refactor onto
`components/document/` (spec §6.2). Keep the resolving version, delete the local
one, and re-check the four print pages.

---

## `components/document/` is four primitives, not eight

**What.** Spec §6.2 lists eight primitives. We have `DocumentSheet`,
`DocumentHeader`, `DocumentFooter`, `DocumentToolbar`. Missing: `party-block`,
`line-items-table`, `totals-block`, `signature-block`. The `@page` rules also
still live in `app/(print)/layout.tsx` rather than in `DocumentSheet`, so paper
size is global (A4) rather than per document.

**Why it's still open.** Deliberate. Extracting a generic `line-items-table` from
exactly one caller is guessing at an interface; documents 2–4 will show what the
shape actually needs to be. Moving `@page` only matters once a document wants a
different size.

**To close.** Comes with the A5 payment receipt (spec §6.4 item 2), which is the
first document that needs both. `invoice-document.tsx` gets refactored onto the
primitives in the same pass, with a visual-identity check on all four existing
print pages.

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
