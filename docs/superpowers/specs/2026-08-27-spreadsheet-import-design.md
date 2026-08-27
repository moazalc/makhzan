# Spreadsheet import — bringing an existing catalogue into makhzan

**Date:** 2026-08-27
**Status:** Design
**Modules:** new `lib/import`, `products`, `warehouses`, later `third-parties`, `rbac`, `storage`, `audit`
**Follows:** `2026-08-26-product-detail-tabs-design.md` (decision numbering continues from D39)

---

## 1. Why

A shop adopting makhzan already has its catalogue. It is in a spreadsheet a
cousin made three years ago, or an export from whatever ran the business before.
Today the only way in is the create form, once per product. At three hundred
parts that is a week of typing, and it is the week during which the shop decides
this software is not worth it.

Nothing in the app reads a file the user supplies. `lib/export` writes
spreadsheets — seventeen resources, streaming XLSX and CSV — and there is no
counterpart. That asymmetry is the whole gap: makhzan can hand you your data and
cannot take it back.

### 1.1 What makes this harder than it looks

The parsing is not the hard part. `exceljs` is already a dependency and reads
`.xlsx` as happily as it writes it. The hard part is that **no two users' files
look alike**, and every difference is silent:

- **Headers are theirs, not ours.** `رقم القطعة`, `Part No`, `PN`, `الرقم البديل`
  all mean `alternativeNumber`. A strict-header import rejects all but one.
- **The header is not row 1.** Real files carry a title, a shop name, a blank
  spacer. The first three rows are decoration.
- **Numbers are not numbers.** `"1,250.00"`, `"1.250,00"`, `"$12.50"`,
  `"12.50 د.ل"`, `١٢٥٠` in Arabic-Indic digits, and prices stored as text cells
  because someone once formatted the column that way.
- **CSV encoding is a coin flip.** Excel on an Arabic Windows install writes
  Windows-1256 as often as UTF-8-with-BOM. Guessing wrong does not raise an
  error — it writes three hundred products whose names are mojibake, and the
  user discovers this later, one product at a time. This is Shopify's single
  largest import support burden and it is thirty lines of code to avoid.
- **Relations arrive as names.** The sheet says `Bosch`; the database wants a
  `manufacturerId`. Worse, the same sheet says `Bosch` in one row and `بوش` in
  another, because two people maintained it. Imported naively that is two
  brands forever.

### 1.2 The shape the industry converged on

Dolibarr (whose product schema this one descends from), ERPNext, and the
commercial importers all ship the same flow: **upload → pick sheet → pick header
row → map columns → review → commit**. Shopify is the counter-example — it is
template-only, headers must match exactly and case-sensitively, and the result
is a permanent cottage industry of blog posts about fixing its import errors.

The lesson taken here is that a template and a mapping step are not alternatives.
A template makes the easy case trivial; the mapping step makes the messy case
possible. And they are cheap together, because **they are the same field
definitions read in two directions** — the template generator emits the fields,
the matcher consumes arbitrary headers against them.

---

## 2. Decisions taken

| # | Decision |
|---|---|
| D40 | One import **engine** in `lib/import`, with a **resource registry** mirroring `lib/export/registry.ts`. Products is the first entry; third parties is a second entry of ~40 lines. Building products-only and generalising later would mean rewriting when third parties arrives, which is already asked for. |
| D41 | **Both** a downloadable template and a column-mapping step, over one **field registry**. The registry is the single source of truth for: the template's headers, its instructions sheet, its dropdown validations, the header matcher's aliases, and the per-value parsers. |
| D42 | The field registry is **not** derived from `productInputSchema`. It is a sibling that reuses the same enum lists and feeds the same schema. A Zod schema cannot carry aliases, a bilingual header, or an example value, and bolting those onto it would make the form's validation harder to read for the sake of a file format. |
| D43 | **Forgiving coercion is where the effort goes**, not an editable review grid. Arabic-Indic digits, thousands separators in both conventions, currency symbols and suffixes, enum matching by label in both languages, country names to ISO codes, and Arabic orthographic normalisation before any name match. Every value these absorb is a row the user never has to go fix. |
| D44 | Errors do **not** block the import. The review step reports them, the good rows commit, and the failures come back as a **re-importable file** — the same columns plus an `Error` column. The round trip is one click each way and the user fixes it in Excel, where they are already fluent. |
| D45 | **All-or-nothing within a commit.** Validation completes before a single write. The commit is one transaction of ~7 statements regardless of row count (see §9), so there is no half-written catalogue and no chunk-boundary failure to explain. |
| D46 | **Create only, v1.** A row whose `ref` or `barcode` already exists is reported as a duplicate, not written. Export-edit-reimport as a bulk *edit* path is a different feature; the registry does not preclude it (§13). |
| D47 | **No `ImportJob` table, no queue.** The file is capped at **2,000 data rows** and the whole thing runs in server actions. A queue is infrastructure for a scale that does not exist; the cap is stated to the user at upload, not discovered at row 2,001. |
| D48 | Wizard state is **stateless**: the file is stored once under a new `import` storage namespace, and every step re-reads and re-parses it. The mapping and the user's decisions travel as form state. Re-parsing 2,000 rows is milliseconds and it means no draft table, no expiry logic, and no way for the review to disagree with the commit. |
| D49 | Unknown **manufacturers and categories are auto-created**, but never silently: the review step names every one that will be created and lets the user point it at an existing record instead. This is the screen that catches `Bosch` and `بوش`. |
| D50 | Manufacturer/category matching is **normalise-then-exact**, not fuzzy-scored. Trim, casefold, strip tatweel, unify alef and hamza forms, collapse whitespace. A scored match that decides `بوش` is `بوشر` at 0.85 is worse than no match at all — the user can merge, but cannot un-merge. |
| D51 | **Header** matching may be fuzzy, because it is proposed rather than applied — every mapping is visible and overridable on screen 3 before it does anything. |
| D52 | New permission **`data:import`**, enforced alongside the resource's own `:create`. It mirrors `data:export` and is separable for the same reason: reading three hundred products one at a time and creating three hundred at once are different amounts of trust. |
| D53 | **One audit entry per import**, not per row — `products.import` with `{ created, skipped, failed, manufacturersCreated, fileName }`. Three hundred rows in the audit log would bury the day's real activity. |
| D54 | Refs are allocated in **one bulk reservation** (`reserveRefs`), a new function in `lib/sequence.ts` that takes the counter lock once and advances it by `n`. Calling `nextRef` three hundred times would be three hundred locked round trips inside one transaction. |
| D55 | The template's enum columns carry **Excel data validation dropdowns**, so `unit`, `nature`, the four measurement units, `position`, `side` and `boxType` cannot be typed wrong by a user who took the template. |
| D56 | **Stock quantity IS importable, as an `INITIAL` movement.** A row's quantity writes the same `StockLevel` + `StockMovement` pair the warehouses module writes, using the movement type the schema already reserves for exactly this (`INITIAL // opening balance when a product is first stocked`). Nothing bypasses the ledger. See §9.2 for why the write is bulk rather than per-row `applyMovement`, and D57–D59 for the constraints that make it safe. |
| D57 | The sheet says *how many*, never *where*. **One warehouse picker on the review screen** applies to the whole file. A warehouse column in the file is not supported in v1 — a shop with stock in three warehouses imports three files, which is honest work rather than a compromise. |
| D58 | Opening quantities are **`INITIAL`-on-create only**, which is what makes them safe. Every product receiving one was created milliseconds earlier by the same transaction (D46), so there is no existing count to race with and no "is this a receipt or a correction?" ambiguity. That ambiguity is precisely what makes *updating* stock by spreadsheet dangerous, and it stays out of scope (§13). |
| D59 | A mapped quantity column additionally requires **`stock:adjust`** — receiving goods that really exist — and explicitly **not** `stock:adjust-count`, the guarded permission for asserting a count with no document behind it (D30). An opening balance on a product that did not exist a second ago is a receipt. Someone without stock permissions can still import a catalogue; the quantity column is simply unavailable to them in the mapping screen. |
| D60 | An imported **`unitCost` rides along with the quantity** onto the `INITIAL` movement, so `costPriceBase` is correct from day one instead of materialising the first time a purchase order is received. Old catalogues almost always carry a cost column; leaving it on the floor would mean every margin reads wrong until the first receipt. |

---

## 3. The field registry

`lib/import/fields.ts`. One definition per importable field:

```ts
export type ImportField<T = unknown> = {
  /** Matches the ProductInput key it feeds. */
  key: string;
  /** Template header + the mapping screen's label. */
  header: Record<Locale, string>;
  /** What the instructions sheet says about it. */
  help: Record<Locale, string>;
  /** Shown in the template's example row. */
  example?: string;
  required?: boolean;
  /**
   * Everything this column has ever been called, both languages, lowercased.
   * The header matcher's whole knowledge base.
   */
  aliases: string[];
  /** Raw cell → typed value, or a failure carrying a message code. */
  parse: (raw: CellValue, ctx: ParseContext) => Parsed<T>;
  /** Fixed value set — drives the template's dropdown. */
  options?: { value: string; label: Record<Locale, string> }[];
};
```

`Parsed<T>` is `{ ok: true; value: T } | { ok: false; code: string }`, where
`code` is a message key the UI localises — the same convention
`productInputSchema` already uses (`INVALID_NUMBER`, `REQUIRED`).

Three consumers, one definition:

| Consumer | Reads |
|---|---|
| `template.ts` | `header`, `help`, `example`, `options`, `required` |
| `match.ts` | `header`, `aliases` |
| `plan.ts` | `parse`, `required` |

Adding a field to the import is one entry. Forgetting to update the template
is not possible.

### 3.1 The products entry

`modules/products/import.ts` declares the field list. Every scalar on
`ProductInput` is importable except the three handled specially:

- **`ref`** — optional in the file. Blank rows draw from the sequence (D54).
- **`manufacturerId`** — the file carries a manufacturer *name*; resolution is
  §7.
- **`categoryIds`** — one `Categories` column, comma or `؛`/`;` separated.
  Resolved the same way as manufacturers.
- **`quantity`** — not a `Product` column at all. It becomes an `INITIAL`
  movement into the warehouse chosen on the review screen (D56–D58). Offered in
  the mapping screen only to a user holding `stock:adjust` (D59), and coerced by
  the same `toNumber` as everything else, so `"١٢"` and `"12 pcs"` both land.
- **`unitCost`** — likewise not a `Product` column. It rides onto the same
  `INITIAL` movement (D60) and is distinct from `costPriceBase`, which the file
  may also carry: `costPriceBase` states what the product costs *now*,
  `unitCost` states what *this opening quantity* cost. Mapping only the former
  is normal and leaves the movement's `unitCost` null.

`sellPrice`/`retailPrice`/`costPriceBase`/`bulkMarginPct`/`retailMarginPct` are
all importable and pass through `reconcileMargin` exactly as the form does — the
service is called with a `ProductInput`, so the price/margin reconciliation is
inherited rather than reimplemented.

---

## 4. Reading the file

`lib/import/parse.ts` turns an uploaded file into a `Sheet[]`, each
`{ name, rows: CellValue[][] }`.

### 4.1 XLSX

`exceljs`'s reader. Merged cells are read as the merge's top-left value repeated
— which is what a human reading the sheet sees. Formula cells are read by their
cached **result**, never their formula. Dates arrive as `Date` because exceljs
resolves Excel serials.

### 4.2 CSV and the encoding problem

Bytes, in order:

1. **BOM.** `EF BB BF` → UTF-8. `FF FE` / `FE FF` → UTF-16LE/BE. Decode, done.
2. **UTF-8 validity.** Attempt a strict decode. Valid UTF-8 that contains any
   multi-byte sequence is UTF-8 — the probability of Windows-1256 text
   accidentally forming valid UTF-8 sequences is negligible.
3. **Otherwise Windows-1256**, decoded via `TextDecoder("windows-1256")`, which
   Node supports natively with full ICU.

The delimiter is sniffed by counting `,`, `;` and `\t` outside quotes across the
first ten lines and taking the winner — Excel in a locale with a comma decimal
separator writes semicolons, and that file is otherwise unreadable.

Quoting follows RFC 4180: doubled quotes escape, newlines inside quotes are data.

### 4.3 Choosing the sheet

Default to the sheet with the most non-empty rows, not the first — `Sheet1` is
often a cover page. Every sheet is offered in a dropdown with its row count.

### 4.4 Finding the header row

Scan the first 20 rows and score each: number of non-empty cells, penalty for
cells that parse as numbers (a header is text), bonus for cells matching a known
alias, bonus for the row below it being denser. The best-scoring row wins, and
the user can override with a row-number input. A wrong guess is visible on the
very next screen, so this needs to be usually-right, not always-right.

---

## 5. Coercion

`lib/import/coerce.ts`. Pure, exhaustively unit-tested, no database. This is
D43's substance.

**`toNumber(raw)`**

1. Already a `number` → done.
2. Map Arabic-Indic `٠١٢٣٤٥٦٧٨٩` and Eastern Arabic-Indic `۰۱۲۳۴۵۶۷۸۹` to ASCII.
3. Strip currency symbols and codes: `$ € £ د.ل ر.س LYD USD EUR`, leading or
   trailing.
4. Strip whitespace including U+00A0 and the Arabic thousands separator U+066C.
5. Decide the decimal separator: if both `,` and `.` are present, the **last one**
   is the decimal and the other is a grouper. If only `,` is present, it is a
   decimal when it is followed by exactly 1–2 digits at the end and there is no
   other `,`; otherwise it is a grouper.
6. Handle a trailing or leading `-`, and `(1,250)` as negative.
7. `""`, `"-"`, `"—"`, `"N/A"`, `"غير محدد"` → absent, not an error.

**`toEnum(raw, options)`** — normalise, then match against the value, both
localised labels, and a per-option alias list. `PIECE` accepts
`piece / pc / pcs / each / قطعة / حبة / وحدة`.

**`toBool(raw)`** — `yes/no`, `y/n`, `true/false`, `1/0`, `نعم/لا`, `✓`, and an
Excel boolean cell.

**`toCountry(raw)`** — ISO alpha-2 pass-through, else a name match. There is no
name table to match against: `lib/countries.ts` deliberately keeps codes only and
derives display names at render time with `Intl.DisplayNames`, so that 200+ names
in two languages are never hand-maintained. The import builds the reverse map the
same way — one memoized pass over `COUNTRY_CODES` through `Intl.DisplayNames` in
both locales, normalised — which keeps that decision intact rather than
reintroducing the table it exists to avoid.

**`normalizeName(raw)`** — the D50 key for relation matching: trim, collapse
internal whitespace, casefold, strip tatweel `ـ` and Arabic diacritics, unify
`أإآ` → `ا`, `ى` → `ي`, `ة` → `ه`. Used for matching **only**; the stored name is
always the user's original text.

---

## 6. Header matching

`lib/import/match.ts`. For each column in the file, against each field:

1. Exact match on the normalised header in either locale → accept.
2. Exact match on a normalised alias → accept.
3. Levenshtein distance ≤ 2 on a header of ≥ 5 characters → **propose**, flagged
   as a guess in the UI.
4. Otherwise unmapped, defaulting to *Ignore*.

Matching is greedy by score with each field claimed at most once, so two columns
cannot both map to `label`.

Reserved headers are ignored without comment: `Error` / `الخطأ` and `Row` /
`الصف`, which is what makes the failed-rows file (D44) re-importable as-is.

---

## 7. The plan

`lib/import/plan.ts` is the heart. Given the parsed rows and a mapping it
produces an `ImportPlan` — everything the review screen renders and everything
the commit needs — and it **touches the database read-only**.

```ts
type ImportPlan = {
  rows: PlannedRow[];              // one per data row, in file order
  newManufacturers: string[];      // original spelling, deduped
  newCategories: string[];
  counts: { ready: number; failed: number; empty: number };
};

type PlannedRow =
  | { n: number; status: "ready";  input: ProductInput }
  | { n: number; status: "failed"; raw: CellValue[]; errors: RowError[] }
  | { n: number; status: "empty" };
```

Per row: coerce each mapped cell, collect failures, then hand the assembled
object to **`productInputSchema.safeParse`**. The coercion turns `"١٢٥٠"` into
`"1250"`; the schema is still what decides whether `"1250"` is acceptable. A row
that survives both carries a `ProductInput` that is valid by the same definition
the create form is valid by — there is no second notion of a valid product, and
a Zod issue maps onto a `RowError` unchanged because both already speak in
message codes (`INVALID_NUMBER`, `REQUIRED`).

Entirely blank rows are `empty` and reported separately — a trailing block of
them is normal and must not read as three hundred errors.

Then three whole-file passes that a per-row check cannot do:

- **In-file duplicates.** Two rows with the same `ref` or the same `barcode`.
  Both are marked failed; the file is wrong and picking a winner would hide it.
- **Existing records.** One `findMany` over all refs and one over all barcodes in
  the file. Hits become `failed` with `DUPLICATE_REF` / `DUPLICATE_BARCODE`
  (D46).
- **Relations.** Collect every distinct manufacturer and category name,
  `normalizeName` them, and match against the existing rows in one query each.
  Unmatched names populate `newManufacturers` / `newCategories`.

The review screen's manufacturer merge (D49) is an override map
`{ "Bosch": "<id of بوش>" }` carried in form state and applied at the top of the
next `plan()` call, so the counts the user sees always reflect their decisions.

---

## 8. The template

`lib/import/template.ts`, `exceljs`, two sheets.

**Sheet 1 — the data sheet.** Header row from the field registry in the user's
locale, bold and frozen. One example row beneath it, in a muted italic style,
with a note in A2's comment that it should be deleted. Column widths from the
field's format. RTL worksheet view on Arabic, exactly as `lib/export/xlsx.ts`
already does.

**Enum columns get `dataValidation`** of type `list` with an explicit formula
listing the localised labels (D55) — `unit`, `nature`, `sizeUnit`, `volumeUnit`,
`weightUnit`, `areaUnit`, `position`, `side`, `boxType`, `currency`. A dropdown
arrow appears in Excel and free text is rejected by Excel itself, before the file
ever reaches us.

**Sheet 2 — instructions.** One row per field: header, required or optional,
the `help` text, the example, and the accepted values for enums. Bilingual is
not needed here — it is written in the requesting locale, and the user downloads
it again if they switch.

Served from `app/api/import/[resource]/template/route.ts`, guarded by
`data:import` and the resource's `:create`, with the same RFC 5987 filename
handling `lib/export` already uses for Arabic file names.

---

## 9. Commit

`lib/import/commit.ts`, one `prisma.$transaction`, constant statement count:

1. `reserveRefs(tx, "product", n)` for the rows with no `ref` of their own (D54).
2. `createMany` the new manufacturers, `skipDuplicates: true`.
3. `createMany` the new categories, `skipDuplicates: true`.
4. `findMany` manufacturers and categories by the names in play → `name → id`.
5. `createMany` the products.
6. `findMany` products by the refs just written → `ref → id`.
7. `createMany` the `ProductCategoryOnProduct` join rows.
8. `createMany` the `StockLevel` rows, when a quantity column was mapped (§9.2).
9. `createMany` the `INITIAL` `StockMovement` rows.

Two round trips more than the minimum, and it is the right trade: `createMany`
cannot return ids, and generating cuids in application code to avoid step 6 would
put a second id format in the `Product` table forever.

### 9.2 Why the stock write is bulk, not `applyMovement` per row

`applyMovement` (`modules/warehouses/service.ts:611`) is the right function for
every caller that exists today, and it is three statements per row: read the
current `StockLevel`, check the resulting quantity against `allowNegativeStock`,
upsert the level, then insert the movement. At 2,000 rows that is 6,000 queries
inside one transaction, which turns a two-second commit into a minute-long one.

It is also, here, three statements whose answers are known before they are asked.
Because of D46 and D58 the import writes opening balances for products **created
by the same transaction**:

| What `applyMovement` computes | What it is, here | Why |
|---|---|---|
| current quantity | always `0` | the product was created seconds ago; no `StockLevel` row can exist |
| `qtyAfter` | always `qtyDelta` | follows from the above |
| the negative-stock check | always passes | an opening quantity is validated positive in the plan |
| upsert level | always an insert | see the first row |

So the commit writes the same two rows `applyMovement` would write, via
`createMany`, in two statements total. **This is a bypass of the function, not of
the ledger** — the `StockLevel` and the immutable `StockMovement` are identical
in every column, and the movement shows up on the product's Movement tab like any
other.

That claim is load-bearing enough to be a test rather than a comment.
`commit.test.ts` asserts equivalence directly: import N products with quantities,
separately create the same N products and call `applyMovement` N times, and
compare both tables column for column. If `applyMovement` ever grows a fourth
responsibility, that test fails and this section gets revisited — which is the
only safe way to hold a shortcut like this open.

`createProduct` in `modules/products/service.ts` is *not* called per row — it is a
transaction per product with its own `nextRef`. What the import reuses instead is
`toData(input)`, the mapping from validated input to persisted row, which is
where `reconcileMargin` lives. That function is currently module-private and
becomes exported. That is the whole extent of the change to the products module:
**the pricing rule stays defined in exactly one place.**

### 9.1 `reserveRefs`

New in `lib/sequence.ts`, alongside `nextRef` and `peekRef`, sharing their lock
and rollover logic:

```ts
export async function reserveRefs(
  tx: Prisma.TransactionClient,
  key: SequenceKey,
  count: number,
): Promise<string[]>
```

Takes the counter lock once, resolves period rollover once, advances `nextValue`
by `count` in a single update, and renders `count` refs. `nextRef` becomes
`reserveRefs(tx, key, 1)[0]` so there is one allocator, not two that can drift.

---

## 10. Permissions

`data:import` joins `lib/rbac/permissions.ts` next to `data:export`, described as
*"Import records from a spreadsheet"*. Every entry point enforces **both**
`data:import` and the resource's own create permission:

| Entry point | Enforces |
|---|---|
| Template download | `data:import` + `products:create` |
| Upload / parse / plan | `data:import` + `products:create` |
| Commit | `data:import` + `products:create` |
| …with a quantity column mapped | the above **+ `stock:adjust`** (D59) |

The quantity field is filtered out of the mapping screen's options for a user
without `stock:adjust`, so the permission is a missing choice rather than a
failure at the end of a wizard. The commit re-checks it regardless — a filtered
`<select>` is a courtesy, not a guard.

Enforced in `lib/import/*`, not in the actions, following the module convention
that the service is the authoritative guard.

Seeded onto the admin and manager roles in `prisma/seed-rbac.ts`. Not onto
whatever role a counter clerk holds — bulk creation is not a counter action.

---

## 11. The screens

`app/(app)/products/import/`, four steps on one route driven by a `step` param,
so the browser back button works and a refresh loses nothing. Step 2 is
auto-skipped when it has nothing to ask (§11.2), so the ordinary path is three
screens; it remains reachable by going back.

### 11.1 Upload

A drop area, an *or download our template* link, and the row cap stated plainly:
*"Excel or CSV, up to 2,000 products."*

The file goes to storage under a new `import` namespace
(`lib/storage/config.ts`), accepting
`.xlsx`/`.csv`/`text/csv`/`application/vnd.openxmlformats-…` up to 10 MB. Files
are swept after 24 hours by the existing `prisma/storage-sweep.ts`, extended
with the new namespace.

### 11.2 Sheet and header

Shown **only when there is something to decide** — more than one sheet, or a
header row that is not the first row. The common case skips it silently rather
than asking a question whose answer is already right.

> Found **312 rows** in sheet *"Sheet1"*. Reading column names from **row 4**.

A sheet dropdown, a header-row number input, and the ten rows around the detected
header rendered as a small table so the choice is visible rather than abstract.

### 11.3 Mapping

Two columns — their header, our field — one `<select>` per row, pre-filled from
`match.ts`. Confident matches are quiet; guesses (§6 step 3) carry a badge;
unmapped rows show *Ignore* and are visually distinct. Three sample values from
the file sit beside each of their headers, because `الرقم` means nothing and
`الرقم · 4711130266 · 4711130191` means everything.

Missing required fields disable Continue and say which. Unmapped optional fields
are noted in one line, not flagged per row.

### 11.4 Review

The `ImportPlan`, rendered.

> **294 products ready** · **11 rows have a problem** · **7 empty rows** skipped
>
> This will also create **4 new manufacturers** — Bosch, Denso, بوش, NGK

The manufacturer line expands to a list where each new name can be pointed at an
existing record (D49). Then the first 20 ready rows as they will be saved, and
the full error list — row number, column, and the localised reason.

When a quantity column is mapped, one more control sits above the button, and
Continue is disabled until it is answered (D57):

> Opening quantities go into: **[ المستودع الرئيسي ▾ ]**
> 294 products · 3,180 pieces will be recorded as opening stock.

The piece total is there because it is the number someone notices is wrong. A
misread thousands separator turning 1,250 into 1250000 is invisible row by row
and obvious in a total.

**[Import 294 products]** · **[Download the 11 problem rows]**

The problem-rows download is the user's original columns plus a trailing `Error`
column, in their file's own header language, and it re-imports without touching
the mapping screen (§6).

### 11.5 Done

Counts, a link to the products list, and the problem-rows download offered again
— the moment people actually click it is after the good rows have landed.

---

## 12. Third parties

A second registry entry once products ships, `modules/third-parties/import.ts`.
The differences are small and worth naming now because they test whether the
engine is actually general:

- `kind` is required (`INDIVIDUAL` / `COMPANY`) and is an enum column.
- `isCustomer` / `isVendor` are booleans, at least one of which must be true — a
  cross-field rule, so the field registry needs the row-level hook the plan
  already has for required checks.
- `code` mirrors `ref`, drawing on the `third-party` sequence.
- **`isWalkIn` is not importable.** A partial unique index enforces one, and a
  spreadsheet is not how the second one should be discovered.
- No relations at all, so §7's third pass is a no-op — which is the property that
  proves the engine's relation handling is a per-resource concern and not baked
  into the plan.

---

## 13. Explicitly out of scope

- **Update / upsert.** D46. Export-edit-reimport is a genuinely good feature and
  a different one; it needs a match-key choice, a per-field "blank means leave
  alone" rule, and a diff preview. Nothing here forecloses it: the field registry
  and the plan are where it would land.
- **Updating stock by spreadsheet.** Opening balances on new products are in
  (D56); re-importing a file to *change* an existing count is not. That is the
  case where "12" means either "we received 12 more" or "the shelf says 12, fix
  it", the file cannot say which, and guessing wrong corrupts the ledger
  silently. It belongs to the warehouses module, needs a `StockAdjustReason`,
  and answers to `stock:adjust-count`.
- **A warehouse column in the file.** D57. One picker for the whole file in v1.
- **Saved mapping profiles.** Dolibarr has them; they earn their keep on a
  recurring supplier feed, not on a one-time migration. Revisit if anyone imports
  the same file shape twice.
- **Product photos.** Attachments are a per-file upload flow; a URL column would
  mean fetching arbitrary remote images from the server.
- **Invoices, stock movements, anything with lines.** A parent/child import is a
  different problem (Shopify's `Handle` column exists solely to solve it).
- **An editable review grid.** D44. It earns its keep at 40,000 rows.
- **Background jobs.** D47.

---

## 14. Tests

`tests/import/`, matching the existing per-module layout.

**`coerce.test.ts`** — the largest file, and deliberately so. Table-driven over
every case in §5: `"1,250.00"`, `"1.250,00"`, `"1 250"`, `"١٢٥٠"`, `"$12.50"`,
`"12.50 د.ل"`, `"(1,250)"`, `"-"`, `"غير محدد"`, `""`; every enum alias in both
languages; `normalizeName` over `بوش` / `بوش ` / `بـوش` / `BOSCH` / `Bosch `.

**`parse.test.ts`** — a UTF-8 CSV, a UTF-8-with-BOM CSV, a **Windows-1256 CSV
with Arabic labels** (the regression that matters most), a semicolon-delimited
file, quoted fields containing commas and newlines, and an XLSX with a formula
cell and a merged cell.

**`header.test.ts`** — header detection over files with 0, 1 and 3 junk rows
above the header, and a file whose first row is data.

**`match.test.ts`** — the products alias set against realistic Arabic and English
headers; the greedy claim rule; `Error`/`الخطأ` ignored.

**`plan.test.ts`** — in-file duplicate ref and barcode; existing ref and barcode;
required-field failure; empty-row classification; new-relation collection;
override map applied.

**`commit.test.ts`** — 200 products in one transaction, statement count constant;
`reserveRefs` allocates a contiguous block and leaves the counter at
`start + n`; two concurrent imports do not collide; a failure mid-transaction
leaves zero products; margins land identically to the same input through
`createProduct`.

**`stock.test.ts`** — the D56 equivalence claim of §9.2, stated as a test:
N products imported with quantities produce `StockLevel` and `StockMovement`
rows identical, column for column, to the same N products created and passed
through `applyMovement`. Plus: no quantity column mapped writes no stock rows at
all; a mapped `unitCost` lands on the movement (D60); the commit is rejected
without `stock:adjust` (D59) and specifically does **not** require
`stock:adjust-count`.

**`template.test.ts`** — every registry field appears as a header; every enum
column carries a `dataValidation`; the instructions sheet has one row per field.

**`permissions.test.ts`** — each entry point rejects without `data:import` and
without `products:create`.

---

## 15. Open questions

1. **The 2,000-row cap** (D47) is chosen to make the single-transaction commit
   safe, not from a measurement. Worth confirming against the largest real
   catalogue on hand — if shops routinely carry 8,000 parts, the cap is the
   wrong number and §9 needs chunking with a resume point.
2. **Categories in a single comma-separated column** (§3.1) assumes migrating
   files carry categories at all. If they generally do not, the column is
   template-only and the mapping screen never sees it — which is fine, but it
   changes where the effort is worth spending.
3. **`data:import` as its own permission** (D52) versus folding it into each
   resource's `:create`. The split follows `data:export`'s precedent; if roles
   are already numerous enough to be annoying, folding it in is defensible.
