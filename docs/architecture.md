# Makhzan — Architecture

> Status: **draft / pre-implementation.** This document captures the agreed architecture and design decisions for Makhzan before feature code is written. It is the reference for how the project is structured and why. Update it as decisions evolve.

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
- All business logic and all authorization live in the module's **`service.ts`**, which is the single entry point to the data layer. Server Actions and Route Handlers are thin wrappers over services — they never duplicate logic.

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

The Products module ships **catalog-only** and **goods-only** (no service type), opinionated for a spare-parts business. Warehouses, stock-on-hand, movement ledgers, valuation, per-supplier pricing, price tiers, variants and batch/lot tracking are **deferred to a later inventory pass**.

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
- **Currency scope:** **per-product** (`Product.currency`, default USD) — not a single org-wide currency — because the catalog mixes imported (USD) and local (LYD) parts. `Organization.baseCurrency` remains the org default; `ThirdParty.currency` is the customer's invoicing preference.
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

## 14. Open / upcoming decisions

- Whether a user may hold **multiple roles** eventually (start with one).
- Reporting approach (materialized views vs. on-the-fly queries) — deferred until modules exist.
- **Products inventory pass:** warehouses, stock-on-hand per warehouse, movement ledger, valuation, low-stock alerts (using the `minStock`/`maxStock` thresholds already on `Product`).
- Whether `company`/manufacturer should later relate to a **vendor** (`ThirdParty`) instead of standing alone.
- **Banking ↔ Invoices:** wire `INVOICE_PAYMENT_*` transaction types + a `PaymentAllocation` join when Invoices lands (the `sourceType`/`counterparty` hooks are already in place).
- **Employee entity** for salaries (currently free-text `payeeName`).
```

## Current status

| Area | Decision |
|------|----------|
| App shape | Modular monolith, feature-first under `modules/` |
| Routing | Thin `app/`, `(auth)` + `(app)` route groups, shell in `(app)/layout.tsx` |
| Writes / reads / APIs | Actions for writes, Server Components for reads, Route Handlers only where HTTP is required |
| Pagination | URL-driven offset by default; keyset for large/infinite tables |
| RBAC | Single super admin manages roles → permissions → users; permissions in a dedicated table |
| UI | shadcn on Base UI, bilingual ar/en, RTL via logical properties |
| Products | Catalog-only, goods-only; simple pricing (bulk/retail/cost) with per-product currency; hierarchical categories + manufacturer table; automotive/spare-parts fields; inventory deferred |
| Money & countries | Currency (USD/LYD/AED) and country are shared dropdowns; per-product currency; `formatMoney` renders ISO-code-prefixed amounts; country names via `Intl.DisplayNames` |
| Banking | Single-entry, two parallel ledgers (cash + الآجل credit), warehouses ledger pattern; accounts CASH/CURRENT/SAVINGS, one currency each, overdraft blocked in service; cross-currency transfers with manual rate; loans running-balance-only; salaries free-text payee; counterparty FK + loose source hooks for Invoices |
