# Makhzan — Architecture

> Status: **implemented.** This document records how Makhzan is built and the decisions behind it. It is the reference for how the project is structured and why, and it changes in the same commit as the decision it describes.

## 1. What Makhzan is

Makhzan (مخزن — *store / depot*) is a self-hosted ERP, built as a personal, opinionated alternative to Dolibarr. The goal is not feature-parity with Dolibarr but a system that bends to the owner's workflow, with clean, maintainable, SDLC-standard code.

**Initial modules (high level, will evolve):**

1. **Third parties** — customers and vendors (the Dolibarr `societe` equivalent). The backbone entity most other modules reference.
2. **Products** — products plus warehouses / inventory.
3. **Banking** — bank accounts, salaries, loans, expenses.
4. **Invoices** — customer invoices and vendor invoices.
5. **Reports** — cross-module reporting.

**Cross-cutting requirements:**

- Multi-user with **role-based access control (RBAC)**.
- **RTL** (Arabic) and English, bilingual UI.
- **shadcn/ui on Base UI** primitives (not Radix), with first-class RTL.
- Extremely dynamic (configuration- and component-driven, not hardcoded per screen), clean, professional code.

## 2. Platform notes (important, non-standard)

This project runs on a **customized Next.js 16** and **Prisma 7**. Two consequences that differ from older/common setups:

- **Middleware is called `proxy`** in Next 16. The root file is `proxy.ts` (not `middleware.ts`); functionality is otherwise the same.
- **Prisma 7 is driver-adapter based** (no bundled query engine). The client is instantiated with a Postgres driver adapter (`@prisma/adapter-pg`), the generated client lives at `lib/generated/prisma`, and the datasource URL is provided via `prisma.config.ts` (CLI) and at runtime from the environment. `.env` is **not** auto-loaded by the Prisma CLI — `prisma.config.ts` imports `dotenv/config`.

Always read the bundled docs in `node_modules/next/dist/docs/` before using a Next API; assume APIs may differ from general knowledge.

## 3. Architecture philosophy: modular monolith, feature-first

One deployable application, but each business domain is a **self-contained module** owning its UI, business logic, validation, and types. The `app/` directory is intentionally **thin** — it does routing and composition only. The real work lives in `modules/`.

**The core dependency rule — dependencies point inward and downward:**

```
app/ (pages)  →  modules/*/components  →  modules/*/actions
                                       →  modules/*/queries
                                                └→ modules/*/service  →  lib/prisma
```

Enforced conventions that follow from this:

- A React component **never** imports Prisma.
- A page **never** contains a database query.
- All business logic and all authorization live in the module's **`service.ts`**, which is the single entry point to the data layer. Server Actions and Route Handlers are thin wrappers over services — they never duplicate logic. A module whose service outgrows one file becomes a `service/` folder split by flow, with an `index.ts` that names the public surface (Invoices: `modules/invoices/service/`), so importers never change.

This single discipline is the foundation of the "professional, SDLC-standard" goal.

## 4. Project structure

```
makhzan/
├─ app/                              # ROUTING ONLY — thin, composes from modules/
│  ├─ (auth)/
│  │  └─ login/page.tsx              # public, no shell
│  ├─ (app)/                         # authenticated route group
│  │  ├─ layout.tsx                  # THE SHELL: topbar + contextual sidebar
│  │  ├─ page.tsx                    # dashboard
│  │  ├─ third-parties/
│  │  │  ├─ page.tsx                 # list  (renders <ThirdPartyTable/>)
│  │  │  ├─ new/page.tsx             # create
│  │  │  └─ [id]/
│  │  │     ├─ page.tsx              # detail / overview
│  │  │     └─ edit/page.tsx
│  │  ├─ products/…
│  │  ├─ banking/…
│  │  ├─ invoices/…
│  │  ├─ reports/…
│  │  └─ admin/                      # super-admin only: users, roles, permissions
│  └─ api/
│     ├─ auth/[...all]/route.ts      # Better Auth handler
│     └─ …                           # ONLY route handlers that truly need HTTP (see §6)
│
├─ modules/                          # THE ACTUAL APP — one folder per business domain
│  ├─ third-parties/
│  │  ├─ components/                 # ThirdPartyTable, ThirdPartyForm, filters…
│  │  ├─ actions.ts                  # 'use server' mutations (create/update/delete)
│  │  ├─ queries.ts                  # read functions for Server Components
│  │  ├─ service.ts                  # business logic + RBAC checks + transactions
│  │  ├─ schema.ts                   # Zod schemas (shared client + server validation)
│  │  ├─ types.ts
│  │  └─ nav.ts                      # this module's topbar + sidebar entries (see §5)
│  ├─ products/…
│  ├─ banking/…
│  ├─ invoices/…
│  └─ reports/…
│
├─ components/
│  ├─ ui/                            # shadcn primitives (Base UI) — generated, shared
│  ├─ layout/                        # Topbar, Sidebar, ModuleNav, UserMenu
│  └─ data-table/                    # the ONE generic table (sort / filter / paginate)
│
├─ lib/
│  ├─ auth.ts  auth-client.ts  prisma.ts
│  ├─ rbac/                          # permission catalog + enforce() helper (see §7)
│  ├─ navigation.ts                  # module registry — assembles all modules/*/nav.ts
│  ├─ i18n/                          # ar / en dictionaries + direction
│  └─ utils.ts
│
├─ prisma/                           # schema split per module (§8), migrations, seed
├─ docs/                             # this document and future design docs
└─ proxy.ts                          # optimistic auth + role gate
```

**Why this shape:** adding a module touches **one folder** plus one registration point. Everything about a domain is colocated under `modules/<domain>/`. The dynamism comes from *configuration and generic components*, not clever per-screen JSX.

## 5. Navigation shell (topbar + contextual sidebar)

Modeled on Dolibarr: a **topbar** of module icons/labels, and a **sidebar** showing the pages within the currently active module. It is driven by a **module registry**, not hand-written markup.

Each module exports a nav descriptor (illustrative, not final):

```ts
// modules/invoices/nav.ts
{
  id: "invoices",
  label: { en: "Invoices", ar: "الفواتير" },
  icon: FileText,
  href: "/invoices",
  permission: "invoices:read",          // hides the whole module if the user lacks it
  pages: [                               // → becomes the sidebar when this module is active
    { label: { en: "Customer Invoices", ar: "..." }, href: "/invoices/customer", permission: "invoices:read" },
    { label: { en: "Vendor Invoices",   ar: "..." }, href: "/invoices/vendor",   permission: "invoices:read" },
    { label: { en: "New Invoice",        ar: "..." }, href: "/invoices/new",      permission: "invoices:create" },
  ],
}
```

`lib/navigation.ts` collects every module's descriptor into one registry. Then:

- **Topbar** = the modules the current user may see (permission-filtered), each rendered as icon + label. The active module is derived from the URL.
- **Sidebar** = the active module's `pages`, permission-filtered.

The shell lives in `app/(app)/layout.tsx`, so it renders once and persists across navigation; switching modules swaps the sidebar automatically. Adding a page to a module = one line in its `nav.ts`.

## 6. Server Actions vs Route Handlers

Three tools, one rule.

- **Server Actions** (`'use server'`): RPC-style, called directly from components, fully typed end to end, progressive-enhancement friendly, integrate with `useActionState`. POST-only; not a real external API.
- **Route Handlers** (`app/api/**/route.ts`): real HTTP endpoints, cacheable/streamable, callable by anyone. More request-parsing/validation boilerplate.
- **Direct query in a Server Component**: for *reads*, a Server Component calls a `queries.ts` function in-process (no HTTP) and reads filters from URL `searchParams`. Most list/detail pages need no API at all.

**The rule for Makhzan:**

| Need | Use | Why |
|------|-----|-----|
| Render a list / detail page | **Server Component + `queries.ts`** | No HTTP hop; filters live in the URL |
| Create / update / delete, forms | **Server Actions** | Typed, progressive enhancement, `useActionState` |
| Typeahead / autocomplete (e.g. pick a customer on an invoice) | **Route Handler (GET)** | A client component needs a JSON endpoint to hit as the user types |
| Webhooks, payment callbacks, file / PDF export & download, future mobile or public API | **Route Handler** | Must be real, externally callable HTTP |

Summary: **actions for writes, Server Components for reads, Route Handlers only where HTTP is genuinely required.** All three call the same `service.ts`, so logic and authorization are never duplicated.

## 7. RBAC

**Model:** `User → Role → Permission`, with permissions stored in a dedicated **permissions table**. Permission names follow a `resource:action` convention (e.g. `invoices:create`, `banking:read`, `third-parties:delete`).

**Administration model (agreed):**

- There is a single **super admin**.
- The super admin can **create roles**, **assign permissions to a role**, and **assign a user to a role**.
- Regular users receive their capabilities entirely through their assigned role.
- The permission catalog is defined in code (`lib/rbac/`) and reflected into the permissions table; the super admin composes roles from that catalog.

**Data model (indicative):**

```
User        id, name, email, ...            (existing Better Auth user)
Role        id, name, description
Permission  id, key (e.g. "invoices:create"), description
RolePermission   roleId, permissionId       (many-to-many)
UserRole    userId, roleId                   (a user has a role; start with one role per user)
```

**Enforcement is layered:**

- `proxy.ts` performs an **optimistic** check (cheap cookie/role signal) to redirect unauthenticated or clearly-unauthorized requests early. It is not authoritative.
- **`service.ts` is authoritative.** Every mutation and sensitive query calls an `enforce(user, "resource:action")` helper before doing work. The client is never trusted.
- The **navigation registry** uses the same permission keys to hide modules/pages the user cannot access — presentation only, backed by real server-side checks.

**Bootstrap:** the seed provisions the super admin account and a super-admin role that implicitly holds all permissions.

## 8. Data, validation, pagination & search

**Schema organization:** Prisma 7 supports splitting `schema.prisma` across multiple files — one per module (`third-parties.prisma`, `banking.prisma`, …) so the data model is as modular as the code.

**Validation:** each module's `schema.ts` holds Zod schemas imported by **both** the client form and the server action — one source of truth for validation.

**Pagination (default = offset):**

- **Offset pagination** (`page` / `pageSize`) is the default for list views, because an ERP needs total counts, "Page X of N," and jump-to-page. Fine to hundreds of thousands of rows with proper indexes.
- **Keyset / cursor pagination** is reserved for infinite-scroll surfaces or very large tables (e.g. bank transaction ledgers). Chosen per table.

**State lives in the URL** (`?page=2&q=acme&status=active&sort=name.asc`): shareable, bookmarkable, back-button friendly, and readable directly by Server Components — no client state library for table state. A small typed `searchParams` parser keeps this clean.

**Search:** start with Postgres `ILIKE` + appropriate indexes; upgrade hot columns to `pg_trgm` (fuzzy) or `tsvector` (full-text) when needed. All filtering happens in `service.ts`, so the strategy is swappable without touching the UI.

**Generic table:** one `<DataTable>` in `components/data-table/` implements sort/filter/paginate UI and simply reflects the URL. Every module's list view reuses it with a column config. This is the primary "dynamic" surface.

**Export falls out of the same contract.** Because list state lives in the URL and every list funnels through `parseListParams` → `service.list*()`, `/api/export/[resource]` parses the *same* searchParams and calls the *same* query — so a CSV/XLSX download is exactly what the user is looking at, filters and sort included, with no second query per resource. A column becomes exportable by declaring `exportValue` beside its `cell` (`cell` returns a `ReactNode`, useless to a spreadsheet); the catalog lives in `lib/export/registry.ts`, and a list page opts in with `export={{ resource }}`.

## 9. UI, i18n & RTL

- **shadcn/ui on Base UI** primitives (not Radix). Base UI has first-class RTL support.
- `dir="rtl"` (or `ltr`) on `<html>`, driven by the active language, wrapped in Base UI's direction provider.
- **Tailwind logical properties** (`ms-`/`me-`, `ps-`/`pe-`, `start`/`end`) instead of physical `ml`/`pl`/`left`/`right`, so one stylesheet serves both directions.
- Dictionaries in `lib/i18n/` (`ar` / `en`); language and direction are a user/app setting.

**Why cookie-based i18n (hand-rolled) instead of next-intl:**

- **Locale is a user preference, not a URL fact.** This is an internal authed ERP — nobody shares `/ar/invoices/42` links or SEO-indexes them. Locale belongs on the session/cookie, like a theme. next-intl's whole ergonomic advantage is URL-based routing (`[locale]` segment + its middleware), which we deliberately don't want.
- **The middleware slot is taken.** In this Next, `proxy.ts` already owns auth redirects. next-intl wants to own middleware for locale negotiation/rewrites; stacking the two is a fragile interaction we avoid.
- **Type safety is already stronger here.** `Dictionary = typeof en` makes `tsc` fail if any locale is missing a key — no extra config needed.
- **The gap we knowingly accept:** flat string interpolation. When we hit real ICU needs — pluralization (Arabic has dual + complex plural rules), `"Invoice {number} for {customer}"`, per-locale currency/number formatting — dictionaries are plain objects (the exact shape `Intl.*` and next-intl consume), so `useDict()` is the migration seam. We drop in a small ICU/`Intl.NumberFormat` helper for the affected keys, or move to next-intl's cookie mode, without rewriting components.
- **Reconsider trigger:** the day invoices/reports render money and quantities. Locale-aware number/currency formatting is the first real ICU need; the money/country layer in §12 is the first step down that path (an `Intl.NumberFormat`/`Intl.DisplayNames` helper behind `lib/format.ts` + `lib/countries.ts`), still short of full ICU pluralization.

## 10. SDLC & quality conventions

- **Layering discipline:** UI → actions/handlers → service → prisma; no shortcuts across layers.
- **Single source of truth:** Zod schemas shared client/server; permission keys shared between RBAC enforcement and navigation.
- **Authorization is server-side and authoritative;** the client only ever hides UI.
- **Migrations** are versioned via Prisma migrate; the database is never hand-edited.
- **Colocation:** each module is independently understandable and modifiable in its own folder.
- This document is kept current as the architecture evolves; significant decisions are recorded here.

## 11. Products module — decisions (implemented)

The Products module ships **catalog-only** and **goods-only** (no service type), opinionated for a spare-parts business. It defined the catalog; **stock-on-hand, movement ledgers and low-stock thresholds have since shipped in the Warehouses module (§14)**. Still deferred: valuation, per-supplier pricing, price tiers, variants and batch/lot tracking.

- **Entity:** a single `Product` with a human `ref` (auto `P0001`, **editable** in the create form — pre-filled from `peekNextProductRef()`, overridable, uniqueness enforced in `service.ts`). Bilingual labels: `label` (Arabic, primary) + `labelEn`.
- **Identifiers:** `alternativeNumber` (الرقم البديل, indexed), `oemNumber` (indexed), unique `barcode`.
- **Pricing (simple):** `sellPrice` (bulk), `retailPrice` (per piece), `costPrice`, `taxRate` — all Prisma `Decimal`. Each product carries its **own `currency`** (USD/LYD), since imported parts are quoted in USD and local ones in LYD (see §12). Price tiers revisited with Invoices.
- **Classification:** many-to-many **hierarchical categories** (`ProductCategory` self-relation + `ProductCategoryOnProduct` join) and a dedicated **`Manufacturer`** table (الشركة).
- **Domain attributes:** `nature` (oil/gas/raw/manufactured), per-part measurements (size/volume/weight/area, each value + unit enum), automotive fields (`carName`, `position` Front/Rear, `side` Right/Left, `boxType` A–Z), and `minStock`/`maxStock` threshold config.
- **Permissions:** `products:read|create|update|archive`, `product-categories:manage`, `manufacturers:manage`.
- **Decimal boundary:** `lib/format.ts` centralizes Decimal→display (`formatNumber`, `formatMoney`) and Decimal→prop serialization (`decimalToString`); the form receives a flattened, serializable `ProductFormValues` (Decimals are non-serializable across the server→client boundary).
- **Enum dropdowns:** a styled **native `<select>`** (`components/ui/select.tsx`) — submits with FormData, no client state — rather than the Base UI popover Select.

## 12. Money, currency & countries (implemented)

Currency and country are **dropdowns everywhere** (previously free-text inputs), sharing one source of truth so the set can't drift between org / third-party / product / manufacturer.

- **Currencies:** `lib/currencies.ts` lists the supported set (**USD**, **LYD**, **AED**) with per-currency `decimals`. `LYD` is officially 3 fraction digits but we render **2** by decision, so the list overrides Intl's default. Extending the set is a one-line addition. `components/ui/currency-select.tsx` is the shared native `<select>` (with `allowEmpty` for optional fields like a third party's preferred currency).
- **Currency scope:** ~~per-product, no org-wide currency~~ — **superseded by §20 (Phase 3.5)**. That decision is what failed: with no accounting base currency in the data, `receivePurchaseOrder` averaged a USD unit cost into an LYD one and produced a number in no currency. There is now ONE base currency (`AppSettings.baseCurrency`, LYD). `Product.currency` survives as the **list-price** currency only; `ThirdParty.currency` is a *suggestion* that prefills a new document, never a lock.
- **Money formatting:** `formatMoney(value, currency, locale)` in `lib/format.ts` renders **the ISO code always, prefixed** — `USD 120.00`, `LYD 1,250.00` — with the currency's fixed decimals. Code-first (not Intl's locale-dependent symbol position) so columns align. `formatNumber` stays for non-money quantities (tax %, measurements).
- **Countries:** `lib/countries.ts` holds only the ISO 3166-1 alpha-2 **codes**; localized names come from `Intl.DisplayNames` at render (`countryName`, `countryOptions`), so we never hand-maintain ~250 names in two languages. `components/ui/country-select.tsx` is the shared native `<select>`. Stored value is the alpha-2 code; detail pages localize on display.

## 13. Banking module — decisions (implemented)

The Banking module (bank accounts, transfers, salaries, loans, misc expenses) is **single-entry** and reuses the warehouses ledger pattern (immutable append-only rows + a denormalized balance + one atomic post-helper), applied to money across **two parallel ledgers**.

- **Two ledgers.** A **cash ledger** — `BankAccount` (the anchor, holding a denormalized `balance` since it's 1:1 with the account) + `AccountTransaction` (immutable, signed `amountDelta` + `balanceAfter`), written atomically by `postTransaction`. And **الآجل / credit ledger** — obligations keyed by counterparty: `CreditBalance` (denormalized, unique on `(counterparty, currency, direction)`) + `CreditEntry` (immutable), written by `postCreditEntry`. One real event can touch one or both inside a single DB transaction.
- **الآجل** = a parallel credit/debt book (receivable/payable), *not* a per-account field. Loans always write both ledgers; expenses/salaries are cash by default with an on-credit option. This is the same seam the future Invoices module reuses (invoice → `CreditEntry`; payment → settles against cash).
- **Accounts:** `type` = CASH | CURRENT | SAVINGS; single **currency per account**, never mixed. Overdraft **blocked in `service.ts`, allowed in the schema** — same rule as negative stock (corrections can always be written). Opening balance writes one `OPENING` row. Auto `ref` `A0001` (editable); transfers `X`, expenses `E`, salaries `S`, loans `L`.
- **Transfers** mirror `StockTransfer` Option A (OUT leg then IN leg, atomic). **Cross-currency** transfers capture an explicit **manual rate** (`fromAmount`, `toAmount`, `rate`); same-currency forces rate 1.
- **Loans** track a **running balance only** (no installment schedule). `direction` RECEIVABLE (lent) / PAYABLE (borrowed); a cash leg is optional (pure credit → no cash). Per-loan `outstanding` lives on `Loan` (so a party with several loans settles each independently), while `CreditBalance` is the party-level aggregate; both move on repayment, and a loan flips to `SETTLED` at zero.
- **Salaries:** employee identity **deferred** — `payeeName` is free text now (swaps to an `employeeId` FK later with no ledger change).
- **Counterparty** on transactions/credit is a nullable FK to `ThirdParty` (the "who"); the originating doc is a loose `sourceType`/`sourceId` (like `StockMovement`), leaving an `INVOICE_PAYMENT` slot for later with no migration.
- **Permissions:** `banking:read|create|update|archive`, `banking:transfer`, `expenses:manage`, `salaries:manage`, `loans:manage`.
- **Currencies:** **AED** added alongside USD/LYD in `lib/currencies.ts`.

## 14. Warehouses & inventory module — decisions (implemented)

The inventory pass deferred by §11 is now shipped, applying the **same ledger pattern** as banking/stock everywhere else: immutable append-only movements + a denormalized balance + one atomic post-helper.

- **Entities:** `Warehouse` (auto `ref` `W0001`); `StockLevel` (denormalized on-hand per `(product, warehouse)`, unique) — the balance; `StockMovement` (immutable, signed, typed). All writes go through one helper, **`applyMovement(tx, …)`**, inside a DB transaction.
- **Movement types:** `INITIAL`, `PURCHASE_IN`, `SALE_OUT`, `TRANSFER_IN`/`TRANSFER_OUT`, `SALE_RETURN_IN`, `PURCHASE_RETURN_OUT`, `ADJUSTMENT`. The originating doc is a loose `sourceType`/`sourceId` (e.g. `CREDIT_NOTE`), same as banking.
- **Negative stock blocked in `service.ts`, allowed in the schema** — identical rule to banking overdraft (corrections can always be written).
- **Thresholds are global per product** (`Product.minStock`/`maxStock`), **not per-warehouse**. Low-stock is total on-hand across all warehouses vs. `minStock`, surfaced on the dashboard (§16) — the thresholds §11 defined but didn't yet act on.
- **Transfers:** `StockTransfer` **Option A** — OUT leg then IN leg, atomic (auto `ref` `T…`). This is the pattern banking transfers (§13) were modelled on.
- **Placement:** lives under `/products/warehouses` (nested in the Products nav) rather than as a top-level module.
- **Permissions:** `warehouses:read|create|update|archive`, `stock:read|adjust|transfer`.

## 15. Invoices module — decisions (implemented)

A **two-directional** document pipeline (SALE = customer, PURCHASE = vendor), an opinionated trim of Dolibarr 3.6. It's the surface that ties Products, Warehouses and Banking together.

- **Sales flow:** `Order → Invoice → Delivery → Payment`, plus **Credit notes**. Reservation = `CONFIRMED` order lines (no stock move yet); **stock moves at delivery** (via `applyMovement`). Validating an invoice posts a `CreditEntry` (receivable, §13); payment settles it against cash.
- **Purchase flow:** `Purchase Order → Vendor Invoice → (Landed costs) → Goods Receipt → Payment`, with **landed costs** (freight/customs/clearing allocated onto the shipment) and vendor credit notes. Receiving needs a validated vendor invoice (`RECEIPT_NEEDS_INVOICE`), so the landed costs are known before the goods are costed. Double entry, USD measurement and the books are planned in `docs/superpowers/specs/2026-11-17-books-usd-double-entry-design.md`. The vendor's own invoice number is transcribed (`vendorRef`), not issued.
- **Status & money:** `DRAFT → VALIDATED → PARTIALLY_PAID → PAID` (paid is **derived** from allocations, never set by hand) + `CANCELLED` via correction. Totals (`subtotal`/`taxTotal`/`total`/`paidAmount`) are denormalized onto the row at validation, when a permanent `number` (`INV-2026-0001`) is also assigned (SALE).
- **Banking ↔ Invoices wiring** (the hook §13/old-§14 reserved) is **done:** `INVOICE_PAYMENT_IN`/`INVOICE_PAYMENT_OUT` transaction types + a `PaymentAllocation` join that **splits one real cash movement across several open invoices** (multi-invoice payment). Credit-note refunds move cash as `REFUND_OUT`, capped at the note's total.
- **Printing:** a dedicated `(print)` route group renders invoices, deliveries and receipts.
- **Permissions:** `invoices:read|create|update|validate|delete`.

## 16. Dashboard (implemented)

The landing page is a Server Component composed of **permission-gated widgets** — each widget only runs its (enforced) query and renders when the viewer may read that module, all fetched in one `Promise.all`.

- **Money KPIs** (cash on hand, الآجل receivable/payable) render **one line per currency** — money never crosses currency, so nothing is totalled across USD/LYD/AED.
- **Unpaid invoices** (outstanding + overdue by direction/currency) is kept as a *document* lens, deliberately distinct from the الآجل *ledger* KPI so the same receivables aren't double-counted.
- **Low-stock** finally surfaces the §14 threshold check; plus recent-activity feeds and permission-gated quick actions.
- Aggregates live in each module's `service.ts`/`queries.ts` as cheap grouped `count`/`sum` queries — no new tables, no materialized views yet (see §17).

## 17. The command envelope & audit trail (implemented)

`lib/command.ts` is the mutation seam every migrated service function passes
through: **permission → transaction → handler → audit row in the same
transaction → commit → post-commit event dispatch.** It exists because RBAC
survived being one `enforce()` line per function and audit would not: doing it
per call site means touching ~168 service functions today and every new one
forever.

- **Adoption is incremental.** `enforce()` stays exported and authoritative; a
  function that hasn't migrated is untouched and correct. `third-parties` and
  `organization` are on the envelope; products is next, banking and invoices
  last (they have the most complex transactions and the most to lose).
- **`command()` takes one input value**, so multi-arg functions keep a one-line
  shim (`updateThirdParty(id, input)` → `cmd({ id, input })`) and call sites
  never change.
- **It observes; it never swallows.** `ForbiddenError` and the domain errors
  propagate unchanged, because the action layer catches them by type.
- **Never call a command from inside a command** — that opens a nested
  transaction. Share logic as a plain `async function core(tx, …)`.

`AuditLog` (`prisma/schema/audit.prisma`) complements, and does not replace, the
domain ledgers (`StockMovement` / `AccountTransaction` / `CreditEntry`), which
remain the financial record. It answers "who changed this row, when, from what,
to what" for everything else, plus auth events and denials.

- **Diffs are minimal** (`lib/audit.ts` → `diff`): changed fields only, with
  `updatedAt`/`createdAt` always ignored. A full snapshot per save would make
  this the largest table in the database within a year.
- **Values are redacted and JSON-safed on the way in** — `Decimal` → string,
  `Date` → ISO, secret-shaped keys → `[REDACTED]`. An audit row is permanent and
  is the row most likely to be exported and emailed.
- **Four outcomes, each tested:** `OK` (row commits with the change), `FORBIDDEN`
  (written outside the transaction — a denial is the intrusion signal), `ERROR`
  (the `OK` row rolls back with the failed handler; a separate `ERROR` row
  records the failure), and no row at all for `audit: false`.
- **Actions come from a fixed vocabulary** (`lib/audit-actions.ts`, typed the way
  `lib/rbac/permissions.ts` is) so filters and future reports stay stable.
- **Reads are not commands.** `list*`/`get*` keep plain `enforce()`; an audit row
  per page view would dwarf every other row.
- Auth events (`lib/auth-events.ts`) go straight to `writeAudit` — there is no
  permission to enforce and, on a failed sign-in, no user yet. A **failed**
  sign-in cannot be seen by any Better Auth hook (the endpoint throws first), so
  it is caught by wrapping the route handler; the attempted email is recorded,
  the attempted password never is.
- UI: `/settings/audit` (permission `audit:read`, granted to no seeded role —
  super admin sees it via `isSuperAdmin`) plus an **Activity card** on detail
  pages, which is where it actually gets read.

**`guardPage` is now on every page** under `app/(app)` except `/`, `/profile`
and `/settings`, enforced by `tests/rbac/guard-pages.test.ts`. Still
presentation, not security — it only decides whether a denial renders the 403
card or the generic "try again" boundary.

## 18. Settings, configuration & per-user preferences (implemented)

Shipped 2026-07-27 (spec §4). Turns three kinds of buried decision — a hardcoded
business rule, a duplicated numbering helper, a cookie-only preference — into
data with a screen in front of it.

**Settings is a module like any other.** `modules/settings/nav.ts` is registered
last in `lib/navigation.ts` (administration, not daily work, so it sits at the
end of the topbar). `/settings` is a hub **generated from that same descriptor**,
not hand-written JSX: a new settings page is one entry and appears in both the
sidebar and the hub. It is intentionally not `guardPage`d — it renders only the
cards the viewer can open, so someone with no settings permissions sees an empty
state rather than a denial from a page that denies nothing.

**`AppSettings` is a policy singleton** (id `"app"`), the sibling of
`Organization`, which holds *identity*. `getSettings()` is `cache()`d and
carries **no `enforce()`**: it is called from inside `applyMovement` and
`postTransaction`, and gating it would mean a clerk's own movement can't read
the rule that governs it. The page and the write are gated instead.
`DEFAULT_SETTINGS` mirrors the schema defaults so an unseeded database never
changes behaviour — the path every test runs, since `resetDb()` leaves no row.

Two rules that were literals are now policy: `allowNegativeStock` and
`allowOverdraft`. The **schema still permits** negative stock and sub-floor
balances — corrections must always be writable (§13, §14) — the flags govern the
guard, not the column.

**`lib/sequences.ts` + `lib/sequence.ts` are the only document numbering.**
`nextRef` existed twice and `peekNext*Ref` three times, all `max(ref) + 1`. That
raced (two concurrent creates computed the same number; the `@unique` turned it
into a failed save) and it was **already wrong on real data**: text sorting puts
a hand-typed `A-REFUND-DEMO` after `A0003`, and stripping its non-digits yields
`A0001`, a ref that exists. Now one locked counter row per series, taken with
`SELECT … FOR UPDATE` inside the caller's transaction. The catalog is an
`as const` map mirrored into `DocumentSequence` — the `lib/rbac/permissions.ts`
pattern — split across two files because the allocator needs `server-only` while
the seed script and the numbering form's live preview do not. Counters seed
themselves from existing documents on first use, so a database that never ran
`seed-sequences.ts` still cannot reissue a number. `nextValue` is **not editable
in the UI**: rewinding it duplicates invoice numbers, which is a legal problem
rather than a UX one.

**`UserPreference`** puts locale and theme somewhere that survives a new device.
The cookie stays the fast path (it is read in the root layout on every request);
resolution is cookie → `UserPreference` → `AppSettings` → hardcoded default, and
a successful sign-in mirrors the stored preference back into the cookie.
`lib/preferences.ts` talks to Prisma directly rather than through
`modules/settings/service.ts`, which would have dragged `lib/command` and the
audit machinery under `lib/i18n/locale.ts`.

**Multi-role is UI-only**, as predicted: `UserRole` was always many-to-many and
`getCurrentUser` already unioned permissions across roles. The users list shows
read-only chips (an in-cell picker for several roles would have to be a popover
in a table cell) and assignment moved to the user's page. Role changes audit
role **names**, not ids, so the record survives a rename; `setRoles` runs in the
caller's transaction with an explicit `writeAudit` rather than as a `command()`,
because roles must land atomically with the name/email change beside them.

**Active sessions** on `/profile` revoke through Better Auth's own endpoints,
which are already in `lib/auth.ts`'s `BEFORE_ACTIONS` — so each revoke lands in
the audit log. Deleting `Session` rows directly would be invisible to both the
library's caches and the trail.

## 20. Money & currency — the base-currency rework (implemented, Phase 3.5)

Supersedes the per-product-currency decision in §12. Shipped 2026-07-31, ahead of
the document layer, because printed documents carry the rate and the base totals.

**The bug that forced it.** `receivePurchaseOrder` wrote a moving weighted average
of `Product.costPrice` using the PO's unit cost **with no conversion**. A $10 part
and a 95 LYD part averaged to 54 — a number in no currency at all — and every
margin read off it was wrong by roughly the exchange rate, by a different factor
each time the dinar moved. There was no accounting base in the data
(`Organization.baseCurrency` was free text nothing read), so each module had
invented its own coping mechanism: seven answers to one question.

**The rule, in two halves, both load-bearing:**

1. **Every time money moves, record what it was worth in base that day, and never
   recompute it.** Three values, never one: what happened (`$1,000`), the rate
   (`9`), what it was worth (`9,000`). The third is frozen — history is not
   restated when the rate moves, and the spread between the purchase rate and the
   sale rate is real money that now shows up by itself.
2. **Holdings keep their own currency; measurements are in base.** A USD account
   holds dollars and a customer's آجل balance is owed in the currency it was
   raised in — those are *positions* and stay per-currency. Cost, margin, stock
   value and "how did we do this month" are *measurements* and are always base.
   This is the rule that settles which columns exist.

**The pieces:**

- **`prisma/schema/money.prisma`** — `enum Currency` moved here out of
  `banking.prisma` (it is not a banking concept) plus **`ExchangeRate`**:
  manually maintained, append-only, one row per (currency, day). There is no
  market feed and there will not be one — an import business agrees a rate with
  an exchange house. A correction is a NEW row, so a document that quoted
  yesterday's rate keeps quoting it.
- **`AppSettings.baseCurrency`** (enum, default LYD) replaces the dead
  `Organization.baseCurrency` string, which is **dropped**. Deliberately not
  editable from the settings UI: every frozen `*Base` value in history was
  computed against it, so changing it is a re-costing exercise, not a preference.
- **`lib/fx.ts` — the chokepoint.** Same role `lib/command.ts` plays for
  mutations: one place, so a module added in two years cannot invent an eighth
  answer. `getBaseCurrency()` (cache()d), `rateOn(currency, date)`,
  `resolveRate(from, to, supplied)`, `toBase(amount, rate)`. **`rateOn` throws
  rather than defaulting to 1** — a silent 1 is how a $1,000 freight bill becomes
  1,000 dinars. `getCurrency()` in `lib/currencies.ts` likewise throws on an
  unknown code, and the three duplicated currency lists now import `CURRENCIES`.
- **Storage rule that keeps the schema small:** store a `*Base` column **only
  where the rate can differ from the parent document's rate**. Invoice and order
  lines share the invoice's frozen rate, so they derive — that is not
  "recomputing history", because the multiplier they use is itself frozen.
  Payments happen on a different day, so they carry their own.
- **The two ledger post-helpers freeze it.** `postTransaction` and
  `postCreditEntry` compute `exchangeRate` + `amountDeltaBase` themselves, so no
  call site can forget — the same reasoning that put audit in the command
  envelope rather than at ~40 call sites. `BankAccount.balance` and
  `CreditBalance.balance` get **no** base sibling: a running base balance would
  drift as rates move, so an account's base value is a report-time question.
- **`Product.costPrice` → `costPriceBase`**, always base. The rename is the
  point: the old name lied. `sellPrice`/`retailPrice` stay in `Product.currency`,
  because pricing an imported part at $10 so it follows the rate is a commercial
  decision. **Cost is accounting; price is policy.**
- **Landed costs convert to BASE, not to the invoice's currency**, which deletes
  a lossy double hop — a genuinely-LYD customs bill used to be converted into USD
  to sit on a USD invoice, to uplift a USD cost, which then had to become LYD to
  mean anything. `LandedCost.currency` is dropped (the document is always base);
  `LandedCostLine.amountConverted` → `amountBase`. The multiplier is computed
  base-on-base, and the receipt costs at the **PO/invoice's** frozen rate, not the
  receipt date's: goods arriving six weeks later did not change what was owed.
- **Cross-currency payment.** The `CURRENCY_MISMATCH` hard block is gone. A USD
  invoice is payable from an LYD account; the difference between the rate the
  obligation was booked at and the rate the cash moved at is a **realized FX gain
  or loss**, stored once as `PaymentAllocation.fxGainLossBase`. One column, no
  journal entries, surfaced in reporting.
- **Landed costs got a front door** (`/invoices/purchases/landed-costs` list +
  `[id]` detail). They were previously reachable only from inside a single vendor
  bill — create and edit existed, but there was no detail page at all, so a
  shipment could not be found unless you already knew which invoice it was buried
  under. The list is only honestly summable *because* every total is now base.
- **Reporting.** `getWarehouseStockSummary` sums base and dropped its `currency`
  field (it used to add mixed currencies and null out the label). Dashboard money
  KPIs stay per-currency because every one of them is a position; a future flow
  KPI must be a single base figure.

**Verification.** `tests/money/{fx,costing,fx-payment}.test.ts` — 21 tests. The
acceptance test for the whole phase is the §3.5.2 worked example: 100 filters at
$10, $200 freight, 1,500 LYD customs, rate 9 → **`costPriceBase = 123.00 LYD`**
(it was 13.67, in no currency). A later local purchase then averages two base
numbers; a rate recorded afterwards leaves every frozen total untouched.

**Data was reset, not migrated** — local dev only, confirmed disposable. Existing
blended `costPrice` values were unrecoverable by any formula, because the
information needed to reverse the blend was never stored.

## 21. Statement of account (implemented)

Spec §6.4 lists the statement of account (كشف حساب) as document 1 and §11 names
it the highest value per hour left in the plan. It shipped **on screen first**,
as a tab on the third-party detail page, ahead of the Phase 4 document
primitives: the hard part is the assembly query, which the print layer does not
touch. `modules/third-parties/statement.ts` is that assembly.

**Shape follows Phase 3.5's holdings rule.** An obligation is a position, so the
statement is one block per `(currency, direction)`, each with its own opening
balance, running balance, debit/credit totals and closing balance. Those
balances are **never totalled across currencies**, and RECEIVABLE never nets
against PAYABLE for a party that is both customer and vendor — netting is مقاصة,
a deliberate act, and it arrives later as its own settlement document.

**Debit/credit, not a signed amount.** The classic كشف حساب layout, because it
is what a customer disputing a balance expects. Which column a row lands in
**flips with direction** (a RECEIVABLE is an asset, a PAYABLE a liability), so
that flip is an exported pure function, `splitDebitCredit`, with its own test
rather than a ternary inside a cell renderer.

**The running balance is accumulated, not read.** `CreditEntry.balanceAfter` is
computed by `postCreditEntry` in *insertion* order against the live
`CreditBalance`. A statement orders by **`valueDate`**, which callers genuinely
set themselves (`modules/banking/service.ts:1500`, an invoice's issue date), so
printing the stored `balanceAfter` in date order would produce a balance column
that jumps around. The balance is accumulated from the opening figure instead,
and `opening + debits − credits = closing` holds by construction. Opening
balances for every block come from one `groupBy`, not one query per block.

**One place currencies meet, and it says so.** The summary block converts each
closing balance at the rate on file for the statement's `to` date and totals
receivable and payable *separately*. It is display-only: computed at read time,
printed with its rate and date, never persisted, never fed back into a stored
base column. `lib/fx.ts` gained `rateOnOrNull` for exactly this — a party
holding a currency with no rate on file must render the statement and omit that
figure, not 500. `rateOn` still throws for anything that *writes* a base amount.

**Blocks with an opening balance but no movement in range still render** (a
customer who owed 3,000 and did nothing this month still owes 3,000); blocks
that are zero *and* had no activity are suppressed as noise.

- **Permission:** the credit ledger is banking data wherever it renders, so
  `getPartyStatement` enforces `banking:read`. The page gates the *fetch* on it
  too — `?tab=statement` is user-typable, and hiding the tab alone would let a
  third-parties-only viewer trip the service's throw.
- **Rate column toggle** (`?rates=1`) adds each row's frozen rate and base value.
  Off by default: useful internally, noise on the copy handed to a customer.
- **Filters** — date range, currency, direction, and "hide settled" (`?settled=1`),
  all URL-driven through the tables' own `useTableUrl`, so a statement for a
  period is a shareable, reproducible link. Currency and direction narrow the
  Prisma `where` rather than the result; `hideSettled` is applied after closing
  balances are known, and is deliberately opt-in — a bucket that reached zero
  *during* the period is exactly what someone auditing it wants to see. The
  currency dropdown is fed by an unfiltered `groupBy` so it cannot collapse to
  the option you just picked, and is hidden entirely for a single-currency party.
- **Export** (`party-statement`) — the first registry resource that is not a
  paged list service. `getPartyStatement` computes a whole document, so the
  loader builds it and slices `flattenStatement`, which turns the blocks into one
  flat row stream: currency and direction become columns (a sheet has no
  per-block headings) and each block's opening balance becomes a synthetic row,
  so the sheet reconciles on its own after a filter or a pivot. Rate and base are
  always included — the screen toggle exists to keep a customer's copy clean, and
  a spreadsheet has room.
- **Source refs** resolve in one batch per `sourceType`, and an *unknown*
  `sourceType` degrades to a row with no link — deliberate, so the coming
  settlement type is a label change rather than a statement rewrite.
- Shared primitives gained a `footer` slot on `StaticTable` (totals must live
  inside the table to align with its columns) and a `ReactNode` title on
  `SectionCard`.
- **One URL contract, three readers.** `modules/third-parties/statement-params.ts`
  is the only place the statement's query string is parsed. The screen tab, the
  export loader and the print route all call `parseStatementUrl` +
  `statementQuery`, and `statementSearchParams` is its inverse (used by the Print
  button to carry the view over, and by the print page to link back). Three
  hand-rolled parsers is how the paper a customer is holding comes to disagree
  with the screen that produced it. `tests/third-parties/statement-params.test.ts`
  covers the enum rejection, repeated params, and the round trip.
- **Printable statement** — `/(print)/third-parties/[id]/statement`, built on the
  first `components/document/` primitives (`DocumentSheet`, `DocumentHeader`,
  `DocumentFooter`, `DocumentToolbar`) with `getStatementForPrint` in the owning
  module returning statement + party + org in one round trip. It is a *separate*
  component from `PartyStatementView`, not a wrapper: the screen version is built
  from `SectionCard`/`StaticTable`, which carry theme tokens that follow the
  viewer's dark mode and render as grey slabs on white paper. The two share their
  meaning, not their CSS. The rate columns are off on paper regardless of
  `?rates=1` — showing a customer the rate we booked each line at invites an
  argument about a rate already agreed. Opening balances are suppressed when the
  statement is unbounded (they are zero by definition), matching the screen.
- **Page breaks.** A statement is the one document here that routinely runs past
  one sheet, so `app/(print)/layout.tsx` gained `.doc-table` print rules —
  `thead { display: table-header-group }` (repeat the header on every page),
  `tfoot { display: table-row-group }` (totals follow the rows rather than being
  pinned — likely a no-op, since that is already the default) and
  `tr { break-inside: avoid }`. Scoped to `.doc-table` so the one-page invoice is
  untouched. **Unverified:** no statement in the database is long enough to span
  a page (the largest is 7 rows), and an HTTP render check cannot see print
  pagination. It needs a real print preview or a headless `page.pdf` on a
  long statement.
- **`guardPage` now covers `app/(print)` too.** The four invoice print pages
  relied on the service's throw, which renders "something went wrong — try
  again" on a page where trying again cannot help; a print URL is exactly the
  kind of link that gets forwarded to someone who cannot open it. All five print
  pages gate themselves, and `tests/rbac/guard-pages.test.ts` sweeps both route
  groups.
- **Deferred, deliberately:** the full spec §6.2 extraction. `party-block`,
  `line-items-table`, `totals-block` and `signature-block` wait until documents
  2–4 show what they actually need, and the `@page` rules stay in the print
  layout until A5 receipts give size a reason to vary. `invoice-document.tsx` is
  *not* refactored onto the new primitives in this pass — that carries a
  four-page visual-identity check that buys the statement nothing. **Two address
  renderers now exist**: `AddressLines` in `components/document/` resolves the
  ISO code to a country name (`CN` → `China`) given a locale; the invoice's own
  local `AddressBlock` still prints the bare code. The refactor must keep the
  resolving one, and will change what the invoice prints — intentionally.
- **Verification:** `tests/third-parties/statement.test.ts` — 12 tests, including
  entries posted out of date order, the opening-balance identity, the
  missing-rate path and both filter behaviours. Rendered against the real
  database on the standalone server in **both locales**: `dir="rtl"` with
  مدين/دائن/الرصيد and `dir="ltr"`, `<tfoot>` spans matching the header count in
  both 6- and 8-column modes, and `Totals 172,960 − 166,160 = Closing 6,800`
  reconciling on screen. The printed sheet was verified the same way against
  three real parties in both locales — arithmetic reconciling
  (`26,600 − 16,266 = 10,334`, and with an opening of `−50`,
  `12,352 − 1,852 − 50 = 10,450`), the filter round trip landing back on the
  statement tab it came from, `?rates=1` correctly *not* reaching the paper,
  signed-out → `/login`, unknown party → 404, and the invoice print pages still
  200 after their new guard.

**One thing real data corrected.** The running balance *can* go negative:
`postCreditEntry`'s non-negative guard is bypassable via `allowNegative` and
credit notes use it, so a live statement runs 5,600 → 0 → −560 → 0 across an
invoice, its payment, a credit note and the refund. That is faithful to the
ledger and is rendered as it stands — the balance is an obligation magnitude and
is never negated for display, but it is not clamped either.

## 22. Settlements between third parties (implemented)

`PartySettlement` + `modules/banking/settlements.ts`. Moving an obligation from
one party to another (**حوالة**) and netting one party's receivable against its
own payable (**مقاصة**) are the same operation, so there is **no kind enum**:
the two legs say what happened, and same-party netting is simply the case where
both name the same party.

**The invariant.** Measure each leg by its effect on our net position —

```
effect = direction === RECEIVABLE ? amountDelta : −amountDelta
```

A settlement requires `effect(from) + effect(to) === 0` in base: the `from` leg
costs us, the `to` leg gains. Without it this screen is a way to write off a
debt and call it a transfer. `positionEffect` and `legDelta` are exported pure
functions with their own tests, for the same reason `splitDebitCredit` is: an
inverted sign balances arithmetically while meaning the opposite.

Because `legDelta` *derives* each delta from its side, the invariant holds by
construction and no user input can violate it. The runtime check in
`createPartySettlement` is therefore an **assertion against a future refactor**,
not a validation of the form — the code says so, and
`tests/banking/settlements.test.ts` is what actually proves the property.

- **No cash.** Both legs post with `cashTxnId: null`. No `AccountTransaction` is
  written and no bank account is touched — the money, if it moved at all, moved
  between two other people.
- **`allowNegative` stays off on both legs**, so a settlement can never take a
  position past zero: you cannot hand over more than a party owes you. The
  costing leg posts first, so an over-settlement aborts before anything is
  credited, and the whole thing is one transaction.
- **Cross-currency** takes the rate the *parties agreed*; each leg still freezes
  its own base value at the day's **book** rate, per the Phase 3.5 contract for
  `amountDeltaBase`. When those disagree the legs don't balance in base, and
  that gap is stored as `fxDifferenceBase`. It is **not** a realized gain like
  `PaymentAllocation.fxGainLossBase` — no cash moved and nothing was realized —
  which is why it has its own name and its own copy on the detail page. Always
  exactly 0 for a same-currency settlement, and the service refuses to post if
  it isn't.
- **Guarded no-op:** same party *and* same currency *and* same direction. Note
  that same party alone is fine — that is the netting case, supported on purpose,
  which is the opposite of `createTransfer`'s `SAME_ACCOUNT` rule.
- **Permission:** `banking:settle`, new. Distinct from `banking:transfer`, which
  moves our own cash. Reading the list is `banking:read` like the rest of the
  الآجل ledger.
- **On the statement**, a settlement is one row per party with a link to the
  document. This cost exactly one arm in `resolveRefs` — which is what the
  "unknown `sourceType` degrades to a linkless row" note in §21 was written for.
- **Verification:** 14 tests covering the three business cases (customer pays our
  vendor, debt moved to a third party, same-party netting), the refusals, and
  the cross-currency arithmetic — a hand-computed `fxDifferenceBase` of −104 on
  1,000 USD → 3,600 AED at book rates 5 and 1.36. Rendered against the real
  database by writing one settlement in, checking the list, detail and statement
  pages, then rolling it back and confirming both balances returned to their
  exact prior values.

**Deferred: reversal.** `AccountTransfer` has `reversalOf`/`reversedBy`; a
settlement has neither, so a mistake currently needs a compensating settlement in
the opposite direction. See `docs/gaps.md`.

## 23. Calendars — Hijri as a display preference (implemented)

`lib/calendar/` + `formatDate`/`formatDateCell` in `lib/format.ts`. A user can
read the app in the Gregorian calendar, the Hijri one, or both.

**Nothing is stored, grouped or compared in a Hijri calendar.** Every date
column stays a timestamp; the calendar decides only how one is rendered. That is
the whole design, and three consequences follow from it: switching the Hijri
variant is a one-line change with no migration, report periods are unaffected,
and a stored date can never disagree with itself.

**One chokepoint, because there were thirty-five.** Before this, each column
file, document and detail page carried its own
`new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", …)`. That is why a
calendar preference was a 35-file change rather than a branch, and why the first
commit here is an extraction. `formatDate` is now to dates what `lib/fx.ts` is
to money: the only door.

**Three modes, and a rule for narrow columns.** `gregorian` | `hijri` | `dual`.
Dual inlines both (`Sep 1, 2026 — Rab. I 19, 1448 AH`) on detail pages and on
paper, where there is room. In a table it would roughly triple the Date column
and push the money off screen, so `formatDateCell` renders ONE calendar and
hangs the other off the cell's `title`. The hover always shows the calendar you
are *not* reading — which is what makes `hijri` mode practical, since the
Gregorian date is what a row is matched against on a bank statement.

**Resolution mirrors the locale and the theme**, and reuses their plumbing:
cookie → `UserPreference.calendar` → `AppSettings.defaultCalendar` → Gregorian.
The cookie is mirrored on save (`profile-actions`) and on sign-in (the Better
Auth route), exactly as locale and theme are. Client Components read it from
`I18nProvider` (`useCalendar()`); list cells read it from `CellContext`, which is
why adding it cost no per-column signature change.

**Paper does not follow the user.** `AppSettings.documentCalendar` is a separate
setting, resolved by `documentCalendar()` in `lib/preferences.ts`, which
deliberately never consults `UserPreference`. An invoice is the company's paper:
if it followed whoever pressed Print, the same invoice would reprint differently
for a different clerk and two people would have a document to argue about.
`tests/format/document-calendar.test.ts` sweeps `app/(print)` and fails if a
print page reaches for `getCalendar()` — the failure is otherwise invisible to
anyone who only ever prints as themselves.

**Four places stay Gregorian, on purpose:**

| Place | Why |
|---|---|
| `lib/reports/period.ts` | It *parses* with `Intl`, and its month grouping is a Gregorian month. A period that changed meaning with a display preference would make two users' exports disagree. |
| Date inputs | Native `<input type="date">`. A Hijri picker is conversion-on-write, a different feature with a different class of bug. Users in Hijri mode therefore READ Hijri and TYPE Gregorian — the one acknowledged wart. |
| Exports | `ExportContext` is pinned to `gregorian` at the single place it is built, and `exportValue` still hands back a real `Date`. A Hijri string in a date column stops being sortable, filterable and summable the moment it reaches Excel. |
| The audit log | One unambiguous clock for forensics. |

**`islamic-umalqura`, in one constant.** The civil Umm al-Qura calendar. The
other ICU variants (`islamic`, `islamic-civil`, `islamic-tbla`) can land a day
either side on a given month, and which one a business considers correct is a
local question. It lives in `lib/calendar/config.ts` alone so the answer can
change without a migration.

## 19. Open / upcoming decisions

- **Reporting / analytics module** — not built. Now **unblocked** (all operational modules exist); the dashboard uses on-the-fly grouped queries, and the open question is when hot reports justify materialized views. This is the next major build.
- Whether `company`/manufacturer should later relate to a **vendor** (`ThirdParty`) instead of standing alone.
```

## Current status

| Area | Decision |
|------|----------|
| App shape | Modular monolith, feature-first under `modules/` |
| Routing | Thin `app/`, `(auth)` + `(app)` route groups, shell in `(app)/layout.tsx` |
| Writes / reads / APIs | Actions for writes, Server Components for reads, Route Handlers only where HTTP is required |
| Pagination | URL-driven offset by default; keyset for large/infinite tables |
| RBAC | Single super admin manages roles → permissions → users; permissions in a dedicated table. **Enforced:** server-authoritative `enforce()` in services, `can()` hides nav/dashboard as presentation only |
| UI | shadcn on Base UI, bilingual ar/en, RTL via logical properties |
| Products | Catalog-only, goods-only; simple pricing (bulk/retail/cost) with per-product currency; hierarchical categories + manufacturer table; automotive/spare-parts fields; inventory now shipped in Warehouses |
| Money & countries | **ONE base currency** (`AppSettings.baseCurrency`, LYD) + an append-only manual `ExchangeRate` table; `lib/fx.ts` is the single conversion chokepoint and refuses to guess a missing rate. Every transaction freezes currency + rate + base value. Holdings stay per-currency, measurements are base. `Product.currency` is list-price only; cost is `costPriceBase`. Country names via `Intl.DisplayNames` (§20) |
| Banking | Single-entry, two parallel ledgers (cash + الآجل credit), warehouses ledger pattern; accounts CASH/CURRENT/SAVINGS, one currency each, overdraft blocked in service; cross-currency transfers with manual rate; loans running-balance-only; **payroll shipped (Employee + advances + payslips)**; INVOICE_PAYMENT + PaymentAllocation wired to Invoices |
| Warehouses | Ledger pattern (immutable movements + denormalized StockLevel + `applyMovement`); negative stock blocked in service; global per-product thresholds; transfers Option A; nested under Products |
| Invoices | Two-directional (SALE/PURCHASE); sales Order→Invoice→Delivery→Payment + credit notes, purchases PO→Receipt→VendorInvoice→Payment + landed costs; stock moves at delivery; status/paid derived from allocations; multi-invoice payment; `(print)` route group |
| Dashboard | Server Component of permission-gated widgets; money KPIs per-currency (never totalled); low-stock + unpaid-invoice + activity feeds via cheap grouped queries |
| Settings & preferences | `AppSettings` policy singleton read through an ungated `cache()`d `getSettings()`; `allowNegativeStock`/`allowOverdraft` drive the stock and cash guards; one locked `DocumentSequence` counter per series replaces every `max(ref)+1` helper; `UserPreference` under the locale/theme cookie; multi-role assignment; active-session revocation on `/profile` |
| Commands & audit | `lib/command.ts` seam (permission → tx → handler → audit row in the same tx → post-commit events), adopted incrementally; `AuditLog` complements the domain ledgers, minimal diffs, redacted values, fixed action vocabulary; auth events + denials recorded; `/settings/audit` + per-entity Activity card |
