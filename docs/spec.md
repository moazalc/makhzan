# Makhzan — Cross-Cutting Platform Spec

> Status: **specification / not yet implemented.** This document specifies the
> cross-cutting platform work agreed on 2026-07-25: the command envelope, audit,
> settings/configuration, export/import, the document (print/PDF) layer,
> notifications/email, and the foundational gaps found during the codebase audit.
> **Phase 3.5 (money & currency) shipped 2026-07-31** — it supersedes the
> per-product-currency decision in `architecture.md` §12 (see the new §20) and
> fixed a live inventory-costing bug. **Phase 4 (the document layer) is
> substantially done: §6.3 shipped 2026-08-18, and §6.2 + §6.4 shipped
> 2026-08-18 — the primitives, branding on paper, and all eight documents.
> §6.3.4 (attachments as a tab) and §6.3.5 (orphan sweep, `@page` per document)
> followed on 2026-08-19. §6.5 (server-side PDF) remains, deliberately deferred
> to Phase 5, which is the only thing that needs it.**
>
> `docs/architecture.md` remains the record of *what has been built and why*.
> **This file is the record of what to build next.** When a phase here ships,
> summarize the outcome as a new numbered section in `architecture.md` and mark
> the phase DONE here — do not delete it (the rationale stays useful).
>
> It is written to be picked up cold by another session. Every section states
> the current reality, the target, the exact files to create, and how to verify.

---

## 0. How to work through this document

**Read first:** `docs/architecture.md` §3 (layering), §6 (actions vs handlers),
§7 (RBAC), §8 (lists/validation). This spec assumes those conventions and never
overrides them.

**Non-negotiable conventions inherited from the architecture:**

- Layering: `app/` (routing only) → `modules/*/components` → `modules/*/actions|queries` → `modules/*/service.ts` → `lib/prisma`.
- A component never imports Prisma. A page never contains a query.
- **All authorization lives in `service.ts`.** Actions/handlers are thin wrappers.
- Zod schema per module, shared client + server. Error messages are short CODES
  the UI localizes (e.g. `"REQUIRED"`, `"FORBIDDEN"`).
- Money is Prisma `Decimal`; it never crosses the server→client boundary
  un-serialized (`lib/format.ts` → `decimalToString`, `formatMoney`).
- Tailwind **logical** properties only (`ms-`/`me-`/`ps-`/`pe-`/`start`/`end`).
- Every user-visible string exists in **both** `lib/i18n/dictionaries/en.ts` and
  `ar.ts`. `Dictionary = typeof en`, so a missing Arabic key is a type error.
- Native `<select>` for enum dropdowns (`components/ui/select.tsx`), not popovers.

**Verification without a dev server** (important — `next dev` gets killed in this
environment):

```bash
npx prisma migrate dev --name <name>   # after schema edits
npx prisma generate                    # ALWAYS, explicitly, or build type-checks a stale client
npx next build                         # the real type check
npx eslint .
npx tsx scripts/<probe>.ts             # ad-hoc runtime probes against the dev DB
```

**Phase discipline:** phases 0→7 are ordered by dependency. Do not start a phase
before its predecessors are green (`next build` + `eslint` clean, migrations
applied, probes pass). Each phase ends with an explicit **Done when** list.

**Keep the graph current:** run `graphify update .` after each phase.

---

## 1. Audit findings — the state of the codebase (2026-07-25)

Recorded so a later session doesn't have to re-derive it.

| Area | Reality |
|---|---|
| RBAC | Strong. `lib/rbac/permissions.ts` = 38-key `as const` catalog → reflected into `Permission` table by `prisma/seed-rbac.ts`. `enforce(key)` in `lib/rbac/enforce.ts` throws `ForbiddenError`; called at the top of every service function. `can()`/`accessChecker()` in `lib/rbac/access.ts` filter nav (presentation only). `getCurrentUser()` is `cache()`d, flattens all roles' permissions into a `Set`, and treats a `disabled` user as no session. |
| Users / roles | Full CRUD: `app/(app)/settings/users/**`, `app/(app)/settings/roles/**`, `modules/rbac/*`. System-role guard (`SystemRoleError`), self-disable guard (`SelfActionError`), session revoke on disable. UI assigns **one** role; `UserRole` join is already many-to-many. |
| Company | `Organization` singleton, `id = "org"`, 14 fields + `baseCurrency`, upsert-on-save. **No logo.** |
| Profile | `/profile`: details form + password change (reuses Better Auth). No session list. |
| Settings hub | `app/(app)/settings/page.tsx` = **one card with a language toggle**, and it is **unreachable from the UI** — settings is not in `lib/navigation.ts` and `components/layout/user-menu.tsx` links only `/profile`. |
| Printing | 4 hand-written pages in `app/(print)/**`, invoices only (invoice, delivery, purchase bill, purchase receipt). `@page` CSS inlined in `app/(print)/layout.tsx`. `modules/invoices/components/invoice-document.tsx` = 260 lines, invoice-specific. Browser print only. |
| PDF | None. |
| Export / import | **None.** No CSV, no XLSX, no lib in `package.json`. |
| Email | **None.** `lib/auth.ts` has no transport → no password reset, no verification, `disableSignUp: true`. |
| Notifications | **None** beyond `components/ui/toast.tsx` (in-page only). |
| Audit | **No global audit.** Domain ledgers (`StockMovement`, `AccountTransaction`, `CreditEntry`) are immutable and carry a nullable `userId` — that is the *financial* trail. There is **no** record of who edited a product price, changed a role, disabled a user, or logged in. |
| Tests | **None.** No test runner in `package.json`. ~168 exported service functions holding money/stock invariants. |
| Backups | **None documented.** |
| Logging | None. No `requestId`, no structured logger, no error tracking. |
| Boundaries | `app/(app)/error.tsx` + several `loading.tsx` exist. **`forbidden.tsx` does not** — despite `enforce.ts`'s comment claiming reads bubble to it. |
| Sequences | `nextRef(tx, model, prefix)` is **duplicated** in `modules/banking/service.ts:1634` and `modules/invoices/service.ts`; `peekNext*Ref()` exists in banking, products, warehouses. Max+1 style → collides under concurrency. |
| Hardcoded policy | Negative stock blocked in `modules/warehouses/service.ts`; overdraft blocked in `modules/banking/service.ts`; low-stock thresholds are `Product.minStock`. All literals — not admin-configurable. |
| Rate limiting | `proxy.ts` checks cookie **presence** only. Better Auth rate-limit config not enabled. |

**Scale of the surface** (matters for any per-call-site change):

```
modules/invoices/service.ts    54 exported fns    actions.ts   30
modules/banking/service.ts     52                              22
modules/warehouses/service.ts  20                               7
modules/products/service.ts    18                               8
modules/rbac (2 services)      12                               7
modules/third-parties          8                                4
modules/organization           2                                1
modules/profile                2                                1
                              ───                             ───
                              168 service fns                  80 actions
```

### 1.1 The structural gap

There is **no chokepoint**. RBAC survives this because `enforce()` is one cheap
line per function. Audit, notifications, and export do **not** — implementing
them per-call-site means touching ~168 functions now and every new function
forever, which will silently rot.

**Therefore Phase 1 builds the seam (`lib/command.ts`) before any of the four
requested features.** Audit and notifications then arrive as a property of the
seam rather than as scattered calls.

---

## 2. Phase 0 — Foundations  ✅ DONE (2026-07-25)

Small, cheap, and everything else is unsafe without them. Done first even though
none of it was on the original feature list.

**What shipped:**

| Item | Files |
|---|---|
| Backup + restore + runbook | `deploy/backup.sh`, `deploy/restore.sh`, `docs/runbook.md` |
| Vitest harness | `vitest.config.ts`, `tests/{env,global-setup,setup}.ts`, `tests/helpers/*`, `.env.test.example` |
| Invariant tests | `tests/{harness,logger}.test.ts`, `tests/{warehouses,banking,invoices,rbac}/**` — **89 tests, ~4s** |
| Forbidden boundary | `app/(app)/forbidden.tsx`, `lib/rbac/guard.ts`, `experimental.authInterrupts` in `next.config.ts`, 7 settings pages |
| Logger + requestId | `lib/logger.ts`, `lib/request-context.ts`, `proxy.ts`, `lib/rbac/enforce.ts` |

**Findings worth carrying forward:**

1. **`resetDb` uses dependency-ordered `DELETE`, not `TRUNCATE`.** Measured on
   this schema: `TRUNCATE … RESTART IDENTITY CASCADE` across 45 tables costs
   **~1.3 s**; `DELETE FROM` in FK order costs **~2 ms**. The suite went from
   10.1 s to 0.2 s for the same 7 tests. No model uses `autoincrement()`, so
   nothing needs `RESTART IDENTITY`.
2. **Money and quantities are `string` at every schema boundary** (they're
   form-derived, validated by regex, converted to `Decimal` in the service).
   Tests must pass strings — `tests/helpers/invoice-flow.ts` is the adapter that
   lets test bodies read as numbers.
3. **The Prisma adapter issues concurrent queries on one transaction client.**
   Any nested `create` (`lines: { create: [...] }`) triggers
   `DeprecationWarning: Calling client.query() when the client is already
   executing a query … will be removed in pg@9.0` — from Prisma's own query
   interpreter (`Array.map` over `interpretNode`), not from app code. **This
   becomes an error in pg@9.** Not actionable here; pin `pg` and re-check before
   any Prisma/pg major upgrade.
4. **`forbidden()` is opt-in, not automatic.** A thrown `ForbiddenError` does
   **not** reach `forbidden.tsx` — only Next's `forbidden()` interrupt does.
   Hence `guardPage()`. Verified over HTTP: a page calling `guardPage` produces
   `HTTP_ERROR_FALLBACK` in the RSC payload and renders the forbidden card; a
   page without it throws `ForbiddenError` and renders `error.tsx`.
5. **The 403 arrives as HTTP 200.** The shell streams before the boundary
   throws, so the status is already committed. The UI is correct; the status code
   is not. Acceptable, and unavoidable without blocking the shell.
6. **65 of 72 pages still lack `guardPage`.** Only the 7 settings/admin pages
   have it (two of which were wrongly using `notFound()` for a permission
   denial). Hand-mapping the rest to correct permissions is error-prone and is
   superseded by Phase 1 — see §3.10.
7. **`next start` is broken by `output: "standalone"`** and fails in a way that
   looks like an app bug (every page renders the error boundary). Use
   `node .next/standalone/server.js`; documented in `docs/runbook.md`.
8. **Mutation-tested.** Deleting the negative-stock guard and the overdraft guard
   produced 7 failures across 2 files — the suite does detect the invariants it
   claims to.

### 2.1 Backup & restore  ⚠ highest severity item in the project

A self-hosted ERP with money and stock and **no tested restore path**.

Create `deploy/backup.sh`:

- `pg_dump --format=custom --compress=9` of the app DB.
- Also tar `storage/` (**exists since §6.3, 2026-08-18**) — the DB alone won't
  restore logos/attachments, and the two halves must come from the same run.
- Write to `/backups/makhzan-YYYYMMDD-HHMMSS.dump` (a mounted volume, **not**
  inside the container's writable layer).
- Retention: keep 14 daily, 8 weekly, 12 monthly (prune by filename date).
- Exit non-zero and log loudly on failure; a silent backup failure is worse than none.

Create `deploy/restore.sh` — `pg_restore --clean --if-exists` into a target DB,
with a required `--confirm` flag so it can't be run by accident.

Create `docs/runbook.md` with, at minimum:

1. How to take a manual backup right now.
2. **A restore drill**: restore last night's dump into a scratch DB, run
   `npx prisma migrate status` against it, spot-check row counts. Do this drill
   once *for real* and record the date in the runbook. An untested backup is not a backup.
3. How to roll back a bad migration.
4. Where logs are and how to raise the log level.

Schedule via host cron/systemd timer (not in-container cron):
`0 2 * * * /opt/makhzan/deploy/backup.sh >> /var/log/makhzan-backup.log 2>&1`.

**Done when:** a dump exists on the host, `restore.sh` has been executed against
a scratch DB successfully, and the drill date is written in `docs/runbook.md`.

### 2.2 Test harness

`pnpm add -D vitest @vitest/coverage-v8 dotenv-cli`

- `vitest.config.ts` — `environment: "node"`, `setupFiles: ["tests/setup.ts"]`,
  `pool: "forks"`, `singleFork: true` (the DB is shared state; do not run
  integration tests concurrently).
- `tests/setup.ts` — load `.env.test`, assert `DATABASE_URL` contains `test`
  (a guard so a mistake can't truncate the dev DB), then
  `prisma migrate deploy` once per run.
- `tests/helpers/db.ts` — `resetDb()` truncating all tables in FK-safe order
  (`TRUNCATE ... RESTART IDENTITY CASCADE` over `information_schema`), plus
  seeding the permission catalog.
- `tests/helpers/auth.ts` — `asUser(permissions: PermissionKey[])` and
  `asSuperAdmin()`. `getCurrentUser` is `cache()`d over `headers()`, so the
  cleanest hook is a Vitest module mock of `@/lib/rbac/session` returning a
  fabricated `CurrentUser`. Do **not** add test-only branches to production code.

Scripts: `"test": "vitest run"`, `"test:watch": "vitest"`, `"test:cov": "vitest run --coverage"`.

**First tests — the invariants that are catastrophic when broken, not coverage padding:**

| File | Asserts |
|---|---|
| `tests/warehouses/movements.test.ts` | `applyMovement` rejects a movement driving `StockLevel` negative; `balanceAfter` chains correctly; a transfer is atomic (failed IN leg rolls back the OUT leg). |
| `tests/banking/ledger.test.ts` | `postTransaction` rejects overdraft; `balanceAfter` matches `BankAccount.balance`; cross-currency transfer honours the manual rate; same-currency forces rate 1. |
| `tests/banking/credit.test.ts` | `postCreditEntry` keeps `CreditBalance` unique on `(counterparty, currency, direction)` and equal to the sum of its entries. |
| `tests/invoices/payments.test.ts` | `paidAmount` is derived from `PaymentAllocation` and never set by hand; allocation across several invoices can't exceed the cash movement; a refund is capped at the credit note's total. |
| `tests/invoices/validate.test.ts` | Validation assigns a permanent `number` exactly once and denormalizes totals; a validated invoice can't be edited. |
| `tests/rbac/enforce.test.ts` | Each mutation throws `ForbiddenError` without its permission; `isSuperAdmin` bypasses; a `disabled` user is treated as signed out. |

**Done when:** `pnpm test` is green and CI-runnable, and each table row above has
at least one passing assertion.

### 2.3 `forbidden.tsx`

`enforce.ts` documents that a denied *read* bubbles to the nearest
`forbidden.tsx`. It doesn't exist, so denials render the generic error page.

Create `app/(app)/forbidden.tsx` — a small centered card: title, "you don't have
permission to view this", a link back to the dashboard. Localized via
`getLocale()`/`getDictionary()` (new `dict.common.forbidden.*` keys).

**As built (2026-07-25).** The convention exists in Next 16.2.10 and needs
`experimental.authInterrupts: true` (now set). The important discovery: it fires
**only** from Next's `forbidden()` call, never from a thrown `ForbiddenError` —
so `enforce.ts`'s old comment was simply wrong. Three consequences:

- `lib/rbac/guard.ts` exports **`guardPage(...keys)`**: a page-level gate that
  calls `forbidden()`. Services keep throwing `ForbiddenError`, because
  `forbidden()` inside a Server Action would replace the page with a 403 and
  destroy the field-level `FORBIDDEN` message the forms rely on — and it has no
  meaning outside a request (route handlers, scripts, tests).
- `guardPage` is **presentation, not security.** `enforce()` in the service is
  still authoritative; a page that forgets `guardPage` is not insecure, it just
  renders the wrong error page.
- Applied to the 7 settings/admin pages. **`/settings/users/new`,
  `/settings/users/[id]` and `/settings/roles/new` were using `notFound()` for a
  permission denial** — a 404 for something that exists. Replaced.

`app/(app)/error.tsx` keeps its "try again" for genuine faults; `forbidden.tsx`
deliberately has no retry, because retrying a denial just reproduces it.

### 2.4 Structured logging

`lib/logger.ts` — dependency-free, JSON to stdout (Docker collects stdout):

```ts
type Level = "debug" | "info" | "warn" | "error";
// { at, level, msg, requestId?, userId?, module?, ...fields }
export const logger = { debug, info, warn, error, child(bindings) };
```

- Level from `LOG_LEVEL` env (default `info`).
- **Redact** by key name on the way out: `password`, `passwordHash`, `token`,
  `secret`, `authorization`, `cookie`, `sessionToken`.
- `requestId`: generate in `proxy.ts` (`crypto.randomUUID()`), set it as an
  `x-request-id` response header **and** forward it as a request header so
  server components can read it via `headers()`. Wrap that read in a `cache()`d
  `getRequestId()` in `lib/request-context.ts` — Phase 1's envelope needs it.
- Log every `ForbiddenError` at `warn` and every unhandled service error at `error`.

Error tracking (Sentry or GlitchTip, self-hosted) is optional and can wait, but
leave `logger.error` as the single funnel so it's a one-file change later.

**Phase 0 done when:** backup drill recorded; `pnpm test` green with the
invariant tests above; `forbidden.tsx` (or the error.tsx fallback) renders;
`logger` in use in `enforce`/`error.tsx`; `next build` + `eslint` clean.

---

## 3. Phase 1 — The command envelope + audit log  ✅ DONE (2026-07-25)

The seam. Everything downstream depends on it.

**What shipped:**

| Item | Files |
|---|---|
| Audit schema | `prisma/schema/audit.prisma`, `User.auditLogs`, migration `…_audit_log` |
| Audit primitives | `lib/audit.ts` (`diff`, `auditSafe`, `writeAudit`), `lib/audit-actions.ts` (typed vocabulary) |
| The envelope | `lib/command.ts`, `lib/events.ts`, `getClientInfo()` in `lib/request-context.ts` |
| Migrated modules | `modules/third-parties` (4 mutations), `modules/organization` (1) |
| Auth events | `lib/auth-events.ts`, hooks in `lib/auth.ts`, failed-login wrapper in `app/api/auth/[...all]/route.ts` |
| Audit UI | `audit:read` permission, `modules/audit/**`, `app/(app)/settings/audit/page.tsx`, Activity card on third-party + company pages, `dict.audit.*` in en/ar |
| guardPage rollout | 62 pages patched + `tests/rbac/guard-pages.test.ts` |
| Tests | `tests/audit/{command,auth-events}.test.ts` — suite now **185 tests, ~5.6 s** |

**Findings worth carrying forward:**

1. **`command()` takes one input value.** Multi-arg service functions keep a
   one-line shim (`updateThirdParty(id, input)` → `cmd({ id, input })`). The
   shims turned out to be worth keeping permanently, not just during migration:
   they are where the module's public signature lives, and dropping them would
   push `{ id, input }` into every call site for no gain.
2. **The action vocabulary is a TYPE, not a string.** `AuditDraft["action"]` is a
   union over `lib/audit-actions.ts`, mirroring how `PermissionKey` works. A typo
   is now a compile error instead of a row no filter will ever match.
3. **A failed sign-in is invisible to every Better Auth hook.** The endpoint
   throws an `APIError` before `hooks.after` and before any database hook, so the
   only reliable signal is the response status — which is only visible outside
   the library. Hence the wrapper in the route handler. Verified against real
   endpoints in `tests/audit/auth-events.test.ts`.
4. **Sign-out and session revokes are recorded in `hooks.before`, not `after`**:
   each destroys the session that identifies the actor, so afterwards there is
   nobody left to name. They are therefore recorded as intent. Sign-in is caught
   at the *database* layer (`databaseHooks.session.create.after`) rather than by
   path, so a Better Auth upgrade that renames an endpoint can't silently stop
   recording logins.
5. **`getSettings`-style policy reads don't exist yet**, so the two hardcoded
   guards (negative stock, overdraft) are untouched — that is Phase 2 §4.2, as
   planned.
6. **The audit filter options are built from the data**, not declared: the action
   and entity vocabularies grow with the app, and offering a filter that matches
   nothing is worse than not offering it. `parseFilters` still validates against
   the generated defs, so nothing unvalidated reaches Prisma.
7. **65 pages became 62.** The remaining three (`/`, `/profile`, `/settings`) are
   the exempt list, and the coverage test asserts they still exist so the list
   can't quietly become a dumping ground.
8. **Retention (`/api/cron/audit-retention`) was deliberately not built**: it
   deletes by `AppSettings.auditRetentionMonths`, and `AppSettings` arrives in
   Phase 2 §4.2. Building it now would mean hardcoding the one number the whole
   feature exists to make configurable.

**Verified over HTTP** (standalone server, per `docs/runbook.md`): `/settings/audit`
lists real rows and filters by result; the third-party Activity card renders a
row with its localized action label; both `en` and `ar` render.

### 3.1 Design goals

1. One place that runs: permission check → transaction → handler → audit write
   (same transaction) → post-commit event dispatch.
2. **Adoptable incrementally.** A non-migrated service function must keep working
   untouched. `enforce()` stays exported and valid forever.
3. Zero magic in call sites: a migrated function is still
   `export const createProduct = ...` with the same signature callers already use.
4. Never swallow errors. `ForbiddenError` and domain errors
   (`SystemRoleError`, `SelfActionError`, …) must propagate unchanged, because
   actions catch them by type.

### 3.2 `lib/command.ts`

```ts
import "server-only";
import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { enforce } from "@/lib/rbac/enforce";
import { getCurrentUser, type CurrentUser } from "@/lib/rbac/session";

/** Everything a handler is allowed to know about its invocation. */
export type CommandCtx = {
  tx: Prisma.TransactionClient;
  user: CurrentUser;            // non-null: enforce() already ran
  requestId: string;
  /** Queue a domain event; dispatched AFTER the transaction commits. */
  emit: (event: DomainEvent) => void;
  /** Override/extend what gets written to the audit log. */
  audit: (patch: Partial<AuditDraft>) => void;
};

export type AuditDraft = {
  action: string;              // "product.update" — dot-namespaced, past-tense-able
  entityType: string;          // "Product"
  entityId?: string | null;
  entityRef?: string | null;   // human ref: "P0042", "INV-2026-0001"
  before?: unknown;
  after?: unknown;
  meta?: Record<string, unknown>;
};

export type CommandDef<I, O> = {
  permission: PermissionKey;
  /** Static part of the audit record; the handler refines it via ctx.audit(). */
  audit: Omit<AuditDraft, "before" | "after"> | false;  // false = do not log
  /** Prisma tx options — invoices/banking need Serializable in places. */
  txOptions?: { isolationLevel?: Prisma.TransactionIsolationLevel; timeout?: number };
  handler: (ctx: CommandCtx, input: I) => Promise<O>;
};

export function command<I, O>(def: CommandDef<I, O>): (input: I) => Promise<O>;
```

**Execution order — get this exactly right:**

1. `await enforce(def.permission)`. On `ForbiddenError`: write a
   `result: "FORBIDDEN"` audit row **outside** any transaction (there is none
   yet), `logger.warn`, rethrow. Denials are the single most valuable audit
   signal; do not skip them.
2. `const user = await getCurrentUser()` (already cached from step 1).
3. Open `prisma.$transaction`. Inside: run `handler`, collect the audit draft,
   `INSERT` the audit row **in the same tx**. If the handler throws, the audit
   row rolls back with it — then write a separate `result: "ERROR"` row
   afterwards (outside the tx) carrying the error name/message, and rethrow.
4. After commit: dispatch queued events (Phase 5 wires this; until then the
   dispatcher is a no-op that only logs). **Post-commit, never inside** — a
   notification about a rolled-back invoice is a bug.

**Nesting:** a command handler must be able to call another service function
that itself wants a tx. Pass `ctx.tx` down explicitly (the existing services
already take `tx` in their helpers — `applyMovement(tx, …)`, `postTransaction(tx, …)`,
`nextRef(tx, …)`). **Do not** let `command()` call another `command()`; that
would open a nested transaction. If a composite operation is needed, extract the
inner logic into a plain `async function core(tx, …)` and have both commands call it.

### 3.3 `lib/audit.ts`

```ts
export type AuditResult = "OK" | "FORBIDDEN" | "ERROR";

/** Shallow field-level diff. Returns null when nothing changed. */
export function diff<T extends object>(
  before: T | null | undefined,
  after: T | null | undefined,
  options?: { ignore?: string[] },
): { before: Record<string, unknown>; after: Record<string, unknown> } | null;

export const REDACTED_KEYS: readonly string[];  // password, passwordHash, token, secret, …

/** Prisma Decimal / Date / BigInt → JSON-safe. Applies redaction. */
export function auditSafe(value: unknown): unknown;

export async function writeAudit(
  db: Prisma.TransactionClient | PrismaClient,
  record: { /* full row */ },
): Promise<void>;
```

Rules:

- **Diff changed fields only.** A full row snapshot per product save bloats the
  table fast. `ignore: ["updatedAt"]` always.
- Always run values through `auditSafe` — `Decimal` is not JSON-serializable and
  a stray `passwordHash` in an audit row is a security incident.
- Denormalize `userEmail` onto the row so the trail survives user deletion.

### 3.4 Schema — `prisma/schema/audit.prisma`

```prisma
// ---------------------------------------------------------------------------
// Global administrative audit trail. Complements — does not replace — the
// domain ledgers (StockMovement / AccountTransaction / CreditEntry), which
// remain the financial record. This table answers "who changed this row, when,
// from what, to what" for everything else, plus auth events and denials.
//
// Append-only BY CONVENTION: no code path updates or deletes a row except the
// retention job. Written by lib/command.ts inside the same transaction as the
// change it describes.
// ---------------------------------------------------------------------------

enum AuditResult {
  OK
  FORBIDDEN
  ERROR
}

model AuditLog {
  id String @id @default(cuid())
  at DateTime @default(now())

  // Actor. userId is nullable + SetNull so deleting a user never deletes history;
  // userEmail/userName are denormalized snapshots that survive it.
  userId    String?
  userEmail String?
  userName  String?
  user      User?   @relation(fields: [userId], references: [id], onDelete: SetNull)

  action     String  // "product.update", "role.grant", "auth.login.failed"
  entityType String? // "Product"
  entityId   String?
  entityRef  String? // "P0042" — what a human searches for

  result AuditResult @default(OK)
  error  String?     // error name + message when result = ERROR

  before Json? // changed fields only, pre-image
  after  Json? // changed fields only, post-image
  meta   Json? // permission key on denial, amounts, counts, import batch id…

  ip        String?
  userAgent String?
  requestId String?

  @@index([at(sort: Desc)])
  @@index([entityType, entityId, at(sort: Desc)]) // the per-entity Activity tab
  @@index([userId, at(sort: Desc)])
  @@index([action, at(sort: Desc)])
  @@index([result, at(sort: Desc)])               // "show me all denials"
}
```

Add `auditLogs AuditLog[]` to `User` in `auth.prisma` (with the comment noting
it's additive and not Better-Auth-managed, matching the existing style).

### 3.5 Action naming convention

`<module>.<entity>.<verb>` collapsed to `<entity>.<verb>` where unambiguous.
Lowercase, dot-separated, verb last. Fix the vocabulary now — reports and
filters depend on it being stable:

```
third-party.create | .update | .archive | .restore
product.create | .update | .archive | .restore
product-category.create | .update | .delete
manufacturer.create | .update | .delete
warehouse.create | .update | .archive
stock.receive | .adjust | .transfer
bank-account.create | .update | .archive
transfer.create
expense.create | .pay
salary.pay | .advance | .advance-repay | .payslip.create
loan.create | .repay
order.create | .update | .confirm | .cancel | .delete
invoice.create | .update | .validate | .delete | .credit-note.create
delivery.create
payment.register | .refund
role.create | .update | .delete
user.create | .update | .disable | .enable | .role.assign
organization.update
settings.update
profile.update | .password.change
auth.login | .login.failed | .logout | .password.reset.request | .password.reset | .session.revoke
export.run
import.run
```

### 3.6 Migration example (verbatim shape to follow)

Before — `modules/third-parties/service.ts`:

```ts
export async function updateThirdParty(id: string, input: ThirdPartyInput) {
  await enforce("third-parties:update");
  return prisma.thirdParty.update({ where: { id }, data: toData(input) });
}
```

After:

```ts
export const updateThirdParty = command({
  permission: "third-parties:update",
  audit: { action: "third-party.update", entityType: "ThirdParty" },
  async handler(ctx, { id, input }: { id: string; input: ThirdPartyInput }) {
    const before = await ctx.tx.thirdParty.findUniqueOrThrow({ where: { id } });
    const after = await ctx.tx.thirdParty.update({ where: { id }, data: toData(input) });
    ctx.audit({ entityId: id, entityRef: after.code, ...diff(before, after) });
    ctx.emit({ type: "third-party.updated", entityId: id });
    return after;
  },
});
```

**Note the signature change:** `command()` takes a single input object, so
multi-arg functions become `{ id, input }`. Update the call sites in
`actions.ts`/`queries.ts` in the same commit. Alternatively keep a thin
`export async function updateThirdParty(id, input) { return updateThirdPartyCmd({ id, input }); }`
shim per function — **prefer the shim** during migration to keep diffs small,
then drop the shims module-by-module.

**Reads are not commands.** `list*`/`get*` keep plain `enforce()` — no audit row
per page view (it would dwarf every other row). The exception is deliberate:
if a specific report is sensitive enough to log, add an explicit `writeAudit`
call there.

### 3.7 Migration order

Phase 1 migrates the two smallest modules only, to prove the seam:
`modules/third-parties` (8 fns) and `modules/organization` (2 fns).
`modules/products` (18) follows in Phase 1b if the shape holds.
Banking (52) and invoices (54) are **Phase 6** — they have the most complex
transactions and the most to lose from a rushed conversion.

### 3.8 Auth events

Better Auth exposes lifecycle hooks; check the installed version's API in
`node_modules/better-auth` before writing code. Wire in `lib/auth.ts`:

- `auth.login` (success) with ip/userAgent from the request.
- `auth.login.failed` — **including the attempted email**, since this is the
  brute-force signal. Never log the attempted password.
- `auth.logout`, `auth.password.change`, `auth.session.revoke`.

These go through `writeAudit` directly (no permission to enforce — there's no
user yet on a failed login).

### 3.9 Audit UI

- **Permission:** add `"audit:read": "View the audit log"` to
  `lib/rbac/permissions.ts` and re-run `pnpm db:seed:rbac`. Grant it to no
  seeded role by default — super admin sees it via `isSuperAdmin`.
- **`/settings/audit`** — `DataTable` list, newest first. Columns: at, user,
  action, entity (ref, linked to the entity page when resolvable), result.
  Filters (reuse `components/data-table/data-table-filters.tsx`): action
  (multi-select, grouped by module prefix), user (select), result (select),
  entity type (select), date range. Search `q` over `entityRef` + `userEmail`.
  Row expands (or a detail drawer) to show the before/after diff as a two-column
  field table — render `Json` defensively, it's untyped.
- **Per-entity Activity tab** on detail pages — this is where it actually gets
  read. `getEntityAudit(entityType, entityId, take)` hits the
  `(entityType, entityId, at desc)` index. Add it to third-party, product,
  invoice, bank-account detail pages as a `StaticTable`
  (`components/data-table/static-table.tsx` — the primitive for fixed in-page
  sub-tables; `DataTable` is for list pages only).
- **Retention:** `POST /api/cron/audit-retention` (Phase 5's cron pattern) deleting
  `result = OK` rows older than `AppSettings.auditRetentionMonths` (default 24).
  Never auto-delete `FORBIDDEN`/`ERROR` rows.

### 3.10 Finish the `guardPage` rollout (carried over from Phase 0)

Phase 0 built the 403 boundary and applied it to the 7 settings/admin pages.
**65 of 72 pages under `app/(app)` still have no `guardPage`**, so a permission
denial on those renders `error.tsx` ("something went wrong / try again") instead
of the forbidden card. Not a security hole — `enforce()` still refuses — but the
wrong message, and "try again" is actively misleading.

It was deliberately *not* done by hand in Phase 0: mapping 65 pages to the right
key is error-prone (`/invoices/[id]/deliver` needs `invoices:update`,
`/banking/loans` needs `loans:manage`, `/products/warehouses/movements` needs
`stock:read`, …), and a wrong key here silently locks out a legitimate user.

Do it as part of this phase, when the audit envelope makes the permission for
each operation explicit and machine-readable:

1. Derive the mapping from `lib/navigation.ts` — every module nav page already
   declares its `permission`, so the page→key map mostly exists as data.
2. For pages absent from the nav (detail/edit routes), take the key from the
   service function the page's `queries.ts` call ends up in.
3. Add a test that walks `app/(app)/**/page.tsx` and asserts each file either
   calls `guardPage` or is on an explicit exempt list (`/`, `/profile`,
   `/settings`), so new pages can't silently skip it.

**Phase 1 done when:** migration applied + `prisma generate` run; `third-parties`
and `organization` fully on `command()`; an update writes exactly one audit row
with a minimal diff in the same transaction; a denied write writes a `FORBIDDEN`
row; a throwing handler leaves **no** `OK` row but one `ERROR` row; auth
login/failed-login rows appear; `/settings/audit` lists and filters; one entity
Activity tab renders; tests cover the four envelope outcomes; `next build` + `eslint` clean.

---

## 4. Phase 2 — Settings module & configuration store  ✅ DONE (2026-07-27)

**What shipped:**

| Item | Files |
|---|---|
| Settings module + hub | `modules/settings/nav.ts`, `settingsNav` in `lib/navigation.ts`, `viewerChecker()` in `lib/rbac/access.ts`, rewritten `app/(app)/settings/page.tsx`, `/settings` in `components/layout/user-menu.tsx` |
| New permissions | `settings:read`, `settings:manage`, `data:export`, `data:import` |
| `AppSettings` | `prisma/schema/settings.prisma`, migration `…_app_settings`, `modules/settings/{service,schema,actions,queries}.ts`, `app/(app)/settings/preferences/page.tsx`, seeded in `prisma/seed.ts` |
| Policy flags wired | `allowNegativeStock` → `applyMovement`, `allowOverdraft` → `postTransaction` |
| Unified numbering | `lib/sequences.ts` (catalog, client-safe) + `lib/sequence.ts` (allocator), `DocumentSequence` model, `prisma/seed-sequences.ts`, `/settings/numbering`, `sequence.update` audit action |
| `UserPreference` | model + migration, `lib/preferences.ts`, `getLocale`/`getTheme` fallbacks, Preferences card on `/profile`, cookie mirroring in `app/api/auth/[...all]/route.ts` |
| Multi-role | `roleIds: string[]` through `users-{schema,service,actions}.ts`, checkbox `user-role-select.tsx`, chips in `users-columns.tsx`, audited `setRoles` |
| Active sessions | `listMySessions()`, `modules/profile/components/sessions-card.tsx` |
| Tests | `tests/settings/{policy,sequence,preferences}.test.ts`, `tests/rbac/multi-role.test.ts` — suite now **224 tests, ~7.6 s** |

**Findings worth carrying forward:**

1. **The old `nextRef` was already broken on real data, and the backfill found
   it.** `max(ref)` sorted refs as *text*: under the database's collation
   `A-REFUND-DEMO` sorts **after** `A0003`, and stripping its non-digits leaves
   an empty string, so the "next" account ref computed as `A0001` — a ref that
   already existed. The old code would have hit the `@unique` and failed the
   user's save. `backfillValue` therefore does **not** reproduce the old read: it
   takes `MAX` over refs matching `^<prefix>[0-9]+$` and ignores the rest. A
   hand-typed ref is deliberately outside the sequence; the user named that
   document themselves and it was never a counter value.
2. **Verified counter-by-counter against the dev database** before the old
   helpers were deleted: `product` 21, `invoice.sale` 4, `bank-account` 4,
   `invoice.number` `INV-2026-0004`, 23 series in total. Re-running
   `pnpm db:seed:sequences` never rewinds an existing row.
3. **The catalog had to be split in two.** `lib/sequence.ts` needs `server-only`
   (it reads the database and the settings), but `prisma/seed-sequences.ts` runs
   under `tsx`, where importing `server-only` throws. So the catalog and its pure
   helpers live in **`lib/sequences.ts`** (client-safe, like
   `lib/rbac/permissions.ts`) and only the allocator is server-only. The
   numbering form's live preview calls the very same `renderRef`, so the preview
   cannot disagree with what gets issued.
4. **Sequences create themselves on first use**, seeded from `backfillValue`.
   Adding a series to `SEQUENCES` needs no deploy step, and — the real reason — a
   database that never ran `seed-sequences.ts` still cannot reissue a number.
5. **`getSettings()` carries no `enforce()`, on purpose.** It is called from
   inside `applyMovement`/`postTransaction`, so gating it would mean a clerk's
   own movement can't read the policy governing it. The page and the write are
   gated instead. It is `cache()`d, and `cache()` outside a request context
   (tests, scripts) neither throws nor stale-memoizes — verified.
6. **`DEFAULT_SETTINGS` earns its keep.** `resetDb()` leaves no `AppSettings`
   row, so every test runs the unseeded path — which is exactly the guarantee
   wanted: the app must never change behaviour because a seed didn't run.
7. **The inline role `<select>` in the users list had to go.** With several roles
   per user an in-cell control becomes a popover in a table cell; the list now
   shows read-only chips and assignment happens on the user's own page.
   `assignRolesAction` was deleted rather than left uncalled — an exported
   `"use server"` function is a reachable endpoint.
8. **Role changes audit NAMES, not ids**, so "who gave the new hire Accountant"
   survives that role being renamed or deleted. `setRoles` runs in the caller's
   transaction with an explicit `writeAudit` rather than being a `command()`:
   roles must land atomically with the name/email/disabled change beside them,
   and a command would open a nested transaction (§3.2).
9. **The cookie stays the fast path for locale/theme.** `lib/preferences.ts`
   talks to Prisma directly instead of calling `getSettings()` — that module
   pulls in `lib/command` and the audit machinery, and `lib/i18n/locale.ts` sits
   far enough beneath all of it that the import cycle was a real risk. Two
   columns of duplication was the cheaper trade.
10. **Session revocation goes through Better Auth's endpoints**, not a `DELETE`
    on `Session`: those paths are already in `lib/auth.ts`'s `BEFORE_ACTIONS`, so
    each revoke lands in the audit log as `auth.session.revoke`. Deleting rows
    would be invisible to both the library's caches and the trail.
11. **The `/settings` hub is not `guardPage`d.** It renders only the cards the
    viewer can open; a user with no settings permissions gets an empty state,
    which is the honest answer ("nothing here for you") rather than a denial from
    a page that denies nothing.
12. **`/settings/import`, `/settings/export` and `/settings/notifications` are
    deliberately absent** from the nav — they belong to Phases 3 and 5, and a
    link that 404s is worse than no link.

**Verified over HTTP** (standalone server, per `docs/runbook.md`): the hub
renders its permission-filtered cards; `/settings/numbering` shows the live
counters (`P0021`, `SI0004`, `INV-2026-0004`) matching the backfill;
`/settings/preferences` renders the policy switches; `/profile` shows the
sessions card with "This device"; the users list shows role chips; both `en` and
`ar` render; no server errors.

### 4.1 Make settings a real module

Currently `/settings/**` pages exist but nothing links to them.

Create `modules/settings/nav.ts`:

```ts
export const settingsNav: ModuleNav = {
  id: "settings",
  label: { en: "Settings", ar: "الإعدادات" },
  icon: Settings,          // lucide
  href: "/settings",
  permission: undefined,   // the hub itself is visible to all; pages are gated
  pages: [ /* sections below */ ],
};
```

Sections and pages (each with its `permission`, so the sidebar self-filters):

| Section | Page | Permission |
|---|---|---|
| Company | Company profile `/settings/company` | `organization:read` |
| Company | Preferences `/settings/preferences` | `settings:manage` |
| Company | Document numbering `/settings/numbering` | `settings:manage` |
| Access | Users `/settings/users`, New user | `users:read` / `users:manage` |
| Access | Roles `/settings/roles`, New role | `roles:read` / `roles:manage` |
| Data | Import `/settings/import` | `data:import` |
| Data | Export `/settings/export` (optional hub) | — |
| System | Audit log `/settings/audit` | `audit:read` |
| System | Email & notifications `/settings/notifications` | `settings:manage` |

Register `settingsNav` **last** in `lib/navigation.ts`'s `modules` array (topbar
order = registry order). Add a `/settings` item to
`components/layout/user-menu.tsx` above the profile link.

Rewrite `app/(app)/settings/page.tsx` as a **hub**: a permission-filtered grid
of cards (icon, title, description, link) generated from the nav descriptor —
not hand-written JSX. The language toggle moves to `/settings/preferences`.

New permissions to add to `lib/rbac/permissions.ts`:

```ts
"settings:read":  "View application settings",
"settings:manage":"Edit application settings, numbering and preferences",
"audit:read":     "View the audit log",
"data:export":    "Export list data to CSV/Excel",
"data:import":    "Import data from CSV/Excel",
```

(`data:export` is deliberately separate from per-module `:read` — see §5.3 for
why, and note the decision there.)

### 4.2 `AppSettings` — the configuration singleton

Today three real business rules are literals in service code. Make them policy.

`prisma/schema/settings.prisma`:

```prisma
// ---------------------------------------------------------------------------
// Application configuration singleton (id "app"), sibling to Organization
// (which holds *identity*: name, address, tax id). This holds *policy*.
// Read through a cache()d getSettings() — one query per request, same pattern
// as getCurrentUser(). Written only via /settings/preferences.
// ---------------------------------------------------------------------------

model AppSettings {
  id String @id @default("app")

  // ---- documents ----
  fiscalYearStartMonth Int     @default(1)  // 1–12
  defaultTaxRate       Decimal @default(0) @db.Decimal(6, 3)
  defaultPaymentTermDays Int   @default(30)
  invoiceFooterAr      String? // terms printed on documents
  invoiceFooterEn      String?
  showTaxColumn        Boolean @default(true)
  documentPaperSize    String  @default("A4") // A4 | A5

  // ---- policy (today hardcoded in service.ts) ----
  allowNegativeStock Boolean @default(false)
  allowOverdraft     Boolean @default(false)

  // ---- alerts ----
  lowStockAlertEnabled     Boolean @default(true)
  overdueInvoiceAlertDays  Int     @default(1)
  loanDueAlertDays         Int     @default(3)

  // ---- localization defaults (fallback when a user has no preference) ----
  defaultLocale String @default("ar")
  defaultTheme  String @default("light")

  // ---- mail (Phase 5) ----
  mailEnabled  Boolean @default(false)
  mailFromName String?
  mailFromEmail String?
  // SMTP host/port/user/pass live in ENV, not here — see §7.1.

  // ---- retention ----
  auditRetentionMonths Int @default(24)

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
}
```

`modules/settings/service.ts`:

```ts
const APP_ID = "app";

/** cache()d per request. Returns defaults if the row doesn't exist yet — the app
 *  must never crash because settings weren't seeded. */
export const getSettings = cache(async (): Promise<AppSettingsView> => { … });

export const updateSettings = command({
  permission: "settings:manage",
  audit: { action: "settings.update", entityType: "AppSettings" },
  …  // upsert on id "app", diff before/after
});
```

**Important:** `getSettings()` is called from the *service* layer (e.g. the stock
guard), not just pages. It must therefore be safe to call inside a transaction —
keep it a plain read with no `enforce()` (it's not user data; gating it would
break every service that needs policy). Gate only the **page** and the **write**.

Seed the row in `prisma/seed.ts`.

**Then wire the two policy flags:**

- `modules/warehouses/service.ts` — the negative-stock guard becomes
  `if (!settings.allowNegativeStock && next < 0) throw new NegativeStockError()`.
  Schema still allows negatives (corrections must always be writable) —
  unchanged from architecture §14.
- `modules/banking/service.ts` — same for overdraft (architecture §13).
- Log a `FORBIDDEN`-flavoured audit row (`result: ERROR`, action
  `stock.adjust`, meta with attempted delta) when a guard blocks a write.
  Blocked attempts are exactly what an owner wants to see.

### 4.3 `lib/sequence.ts` — unified document numbering

Current state: `nextRef` duplicated in banking + invoices, `peekNext*Ref` in
three modules, max+1 semantics that can collide under concurrency.

`prisma/schema/settings.prisma` (same file):

```prisma
model DocumentSequence {
  key         String @id  // "invoice.sale", "order.purchase", "product", "bank-account"
  labelEn     String
  labelAr     String
  prefix      String      // "SI", "P0", "INV-"
  padding     Int    @default(4)
  nextValue   Int    @default(1)
  resetPeriod SequenceReset @default(NEVER)
  periodKey   String?     // "2026" / "2026-07" — the period nextValue belongs to
  /** Template. Tokens: {PREFIX} {SEQ} {YYYY} {YY} {MM}. e.g. "INV-{YYYY}-{SEQ}" */
  format      String @default("{PREFIX}{SEQ}")
  updatedAt   DateTime @updatedAt
}

enum SequenceReset { NEVER YEARLY MONTHLY }
```

API:

```ts
/** Allocates and consumes the next number. MUST be called inside a transaction.
 *  Uses SELECT … FOR UPDATE on the sequence row so concurrent callers serialize
 *  — this is the fix for the current max+1 race. */
export async function nextRef(tx: Prisma.TransactionClient, key: SequenceKey): Promise<string>;

/** Renders what the next number WOULD be, without consuming it. For pre-filling
 *  a create form's editable ref field (the existing peekNext*Ref behaviour). */
export async function peekRef(key: SequenceKey): Promise<string>;

export type SequenceKey = keyof typeof SEQUENCES;  // as const catalog, like PERMISSIONS
```

Notes:

- `SEQUENCES` is an `as const` catalog in `lib/sequence.ts` mirrored into the
  `DocumentSequence` table by the seed — **exactly the pattern
  `lib/rbac/permissions.ts` uses for permissions.** Referencing an undeclared key
  is a compile error.
- On `resetPeriod`, compare the current period (derived with
  `AppSettings.fiscalYearStartMonth` for `YEARLY`) against `periodKey`; if it
  differs, reset `nextValue` to 1 and update `periodKey` in the same locked row.
- **Migration:** for each existing sequence, seed `nextValue` as
  `max(existing numeric suffix) + 1` so no ref is ever reissued. Write this as a
  one-off `prisma/seed-sequences.ts` and *verify counts against real data* before
  deleting the old `nextRef` helpers.
- Keep user-editable refs working: services already accept
  `input.ref?.trim() ? input.ref.trim() : await nextRef(...)`. Preserve that.
- `/settings/numbering` — a `StaticTable` of sequences with inline edit of
  prefix/padding/format/resetPeriod and a live preview of the rendered next
  number. **`nextValue` is not editable in the UI** (super-admin-only escape
  hatch at most); letting someone rewind a sequence creates duplicate invoice
  numbers, which is a legal problem, not a UX one.

### 4.4 `UserPreference` — per-user settings

Locale and theme are cookie-only today, so they reset on every new device.

```prisma
model UserPreference {
  userId String @id
  user   User   @relation(fields: [userId], references: [id], onDelete: Cascade)

  locale String? // null = follow AppSettings.defaultLocale
  theme  String?
  pageSize Int?  // default rows per page in DataTable

  // operational defaults — big quality-of-life win on data entry
  defaultWarehouseId  String?
  defaultBankAccountId String?

  // notifications (Phase 5)
  emailDigest  String  @default("immediate") // off | immediate | daily
  notifyChannels Json? // per-event-type opt-out

  updatedAt DateTime @updatedAt
}
```

Resolution order for locale/theme: **cookie → UserPreference → AppSettings →
hardcoded default.** Keep the cookie as the fast path (it's read in the root
layout on every request; a DB hit there is not worth it) and write it *from* the
preference on login. `/profile` gets a Preferences card that saves both.

### 4.5 Multi-role

`UserRole` is already many-to-many and `getCurrentUser` already unions
permissions across all of a user's roles — so this is a **UI-only** change:

- `modules/rbac/users-schema.ts` — `roleIds: string[]` instead of `roleId`.
- `modules/rbac/components/user-role-select.tsx` — multi-select (checkbox list is
  fine and matches the native-select philosophy; avoid a heavy combobox).
- `users-service.ts` — replace the "take the first role" projection with the full
  list; `UserRow.role` becomes `roles: {id,name}[]`; the list column renders chips.
- Audit `user.role.assign` with before/after role name arrays.

Do it: "warehouse clerk + cashier" is a real combination and the data model
already pays for it.

### 4.6 Profile completion

- **Active sessions** card: list `Session` rows (created, ip, userAgent, "this
  device"), with "sign out" per row and "sign out everywhere". Better Auth owns
  session revocation — use its API, don't delete rows directly.
- **Password reset** self-service arrives with Phase 5 (needs mail).
- Keep the existing details + password forms as they are.

**Phase 2 done when:** settings appears in the topbar and user menu; the hub
renders permission-filtered cards; `AppSettings` seeded, editable, and the two
policy flags actually drive the stock/overdraft guards (with a test each);
`lib/sequence.ts` is the only `nextRef` in the codebase and the old duplicates
are deleted; sequence values verified against existing data; `UserPreference`
persists locale/theme across devices; multi-role assignable; sessions listed in
`/profile`; audit rows exist for `settings.update` / `user.role.assign`;
`next build` + `eslint` clean.

---

## 5. Phase 3 — Export (CSV / Excel)  ✅ DONE (2026-07-28)

**What shipped:**

| Item | Files |
|---|---|
| Export primitives | `lib/export/{types,csv,xlsx,stream,registry}.ts`, `pnpm add exceljs` |
| The one endpoint | `app/api/export/[resource]/route.ts` |
| The button | `components/data-table/data-table-export.tsx`, `export?: {resource, params?}` on `DataTable`, `dataTable.export` in both dictionaries |
| Column contract | `exportValue?` / `exportFormat?` / `exportWidth?` on `Column<Row>` (`components/data-table/types.ts`) |
| 13 resources | `exportValue` added across `modules/{products,third-parties,warehouses,invoices,banking,audit}/*-columns.tsx`, one line per column |
| Wired into pages | one `export={{…}}` line on every list page, incl. the account/warehouse tabs which pass their parent id |
| `decimalToNumber` | `lib/format.ts` — money leaves as a *number* so a spreadsheet can sum it |
| Tests | `tests/export/{csv,registry,endpoint}.test.ts` — suite now **332 tests, ~9 s** |

**Findings worth carrying forward:**

1. **The registry's `load` is the page's own filter mapping, not a second
   query.** Each entry calls `parseFilters(raw, <the page's own defs>)` and then
   the module's `get*` query — the same two calls, in the same order, that the
   page makes. Nothing in `lib/export/` touches Prisma. That is what makes
   "export exactly what I'm looking at" true rather than aspirational.
2. **Deviation from §5.3: `title: Record<Locale, string>` replaced
   `filename: (ctx) => string`.** One localized name serves as the worksheet tab
   AND the download name, and the endpoint builds `<title>-<date>.<ext>` from
   it. The ASCII fallback is derived from `key`, so `Content-Disposition` carries
   both forms — verified over HTTP: `filename="invoices-2026-07-28.csv";
   filename*=UTF-8''%D8%A7%D9%84%D9%81…`.
3. **Rows are read in 1,000-row chunks, not one unbounded `findMany`.** The spec
   said "override pageSize to maxRows"; that would hold the whole result set of
   a JOIN-heavy query in memory before a byte was written. The generator pages
   through as the response drains, so `exceljs`'s streaming writer is actually
   fed a stream. Tested at 1,100 rows, which is the first count that forces a
   second page. A concurrent insert can shift offsets mid-read; the alternative
   (a long-lived REPEATABLE READ transaction spanning a download) is the worse
   trade for a report.
4. **Over-cap returns 413, never a truncated file** (the §5.4 choice). A short
   file that looks complete is the worst outcome: it gets reconciled against.
   The body names the actual total, the cap, and the fix.
5. **Money exports as a bare number, so most resources gained an export-only
   currency column.** `formatMoney` renders "LYD 1,250.00", which no spreadsheet
   can sum. `exportOnlyColumn()` (a `Column` with `cell: () => null`, held only
   by the registry) covers the facts a file needs and a screen doesn't —
   currency, the audit trail's request id / IP / raw action key.
6. **A float bug came out of the export, in display code.** `stock-columns.tsx`
   computed line totals as `Number(price) * Number(qty)` → `329.79999999999995`.
   `formatMoney` rounded it away on screen; the CSV printed it in full. Fixed at
   the source with `price.mul(qty)` on the Decimals, which also makes the
   displayed figure right. **Anything a cell computes must be Decimal
   arithmetic** — the export is the place where float artifacts become visible.
7. **CSV formula-injection guarding applies to STRINGS only.** Prefixing `'` to
   any cell starting with `=+-@` would mangle every negative number, so the
   guard tests the source type: a `number` is emitted bare, a `string` starting
   with those characters gets the apostrophe.
8. **`response.text()` strips the BOM**, so the endpoint test asserts on the
   first three *bytes* (`EF BB BF`). Testing the decoded string would have
   passed with the BOM missing — i.e. it would have proved nothing about the
   one thing that makes Arabic readable in Excel on Windows.
9. **The columns files stayed server-safe.** They import client components
   (`ProductRowActions`), which the Route Handler pulls in as client references
   and never renders — `cell` is never called by the export, only `exportValue`.
   No `*-columns.tsx` needed splitting.
10. **`export.run` is written for denials too.** Bulk egress is the audit event;
    an *attempted* bulk egress by someone without `data:export` is the more
    interesting one. Written via `writeAudit` directly, not `command()` — this
    is a read, and a command would open a transaction around a download.
11. **The export button is a plain `<a href>`, never a fetch.** The browser
    downloads the response because of `Content-Disposition: attachment`, which
    also means a 50k-row file never has to fit in a tab's memory.

**Verified over HTTP** (standalone server): the Export menu renders on every
list page including the account and warehouse tabs; CSV arrives BOM-first with
Arabic intact; `file(1)` identifies the XLSX as "Microsoft Excel 2007+" and
`ExcelJS` reads it back with an RTL sheet named `المنتجات`, a bold frozen header
and money as numbers; `stock-levels` without `warehouseId` is a 400.

---

Highest user-visible value per hour of work, and it needs nothing new
architecturally — list state already lives in the URL.

### 5.1 The key insight

Every list page already funnels through `parseListParams(searchParams, {sortable})`
→ `service.list*(params)` → `{ rows, total }`. If an export endpoint parses the
**same** searchParams and calls the **same** service function with an unbounded
page size, "export exactly what I'm looking at, filters and sort included" comes
for free. Do not write a second query per resource.

### 5.2 Files

```
lib/export/
  csv.ts        toCsv(columns, rows): string      — RFC 4180 quoting
  xlsx.ts       toXlsxStream(columns, rows)       — exceljs streaming writer
  registry.ts   EXPORTABLES — the resource catalog
  types.ts      ExportColumn, ExportResource
app/api/export/[resource]/route.ts                — the one endpoint
components/data-table/data-table-export.tsx       — the button (client)
```

`pnpm add exceljs`

**CSV gotcha that will bite you:** Excel on Windows opens UTF-8 CSV as mojibake
unless the file starts with a **BOM** (`﻿`). Arabic product names make this
non-optional. Also: separator is `,`; quote any field containing `,`, `"`, `\n`;
escape `"` as `""`; and **prefix a leading `=`/`+`/`-`/`@` with `'`** to prevent
CSV formula injection — an exported field is untrusted content.

**XLSX:** use `exceljs`'s streaming workbook writer (`WorkbookWriter`) piped to
the response, not the in-memory workbook — a 50k-row product export otherwise
buffers the whole file. Set column widths, freeze the header row, bold the
header, right-to-left worksheet view when locale is `ar`
(`worksheet.views = [{ rightToLeft: true }]`), and number formats for money
(`#,##0.00`) and dates.

### 5.3 The registry

```ts
export type ExportColumn<Row> = {
  id: string;
  header: Record<Locale, string>;
  /** Plain value for the cell — NOT ReactNode. Decimal → number, Date → Date. */
  value: (row: Row, ctx: { locale: Locale }) => string | number | Date | null;
  format?: "text" | "number" | "money" | "date" | "boolean";
  width?: number;
};

export type ExportResource = {
  key: string;                       // URL segment: /api/export/products
  permission: PermissionKey;         // the resource's own :read key
  sortable: readonly string[];       // same allowlist as the page
  filename: (ctx) => string;         // "products-2026-07-25"
  /** Reuses the module's list service. Must accept an unbounded pageSize. */
  fetch: (params: ListParams & Record<string, unknown>) => Promise<{ rows: unknown[] }>;
  columns: ExportColumn<never>[];
  maxRows?: number;                  // default 50_000
};

export const EXPORTABLES: Record<string, ExportResource>;
```

**Decision — permission model:** the endpoint enforces **both** `data:export`
*and* the resource's own `:read` permission. Rationale: bulk extraction of the
entire customer list is a materially different act from paging through it in the
UI, and an owner wants to grant it separately. The `data:export` permission is
granted to admin-ish roles by default in the seed.

**Column definitions:** `components/data-table/types.ts`'s `Column.cell` returns
`ReactNode`, which is useless for a spreadsheet. Two options; take the second:

1. Duplicate column defs per resource in the registry — simple, drifts.
2. **Add an optional `exportValue?: (row, ctx) => string | number | Date | null`
   to `Column<Row>`**, and have the registry derive its export columns from the
   existing `*-columns.tsx` arrays, skipping columns with no `exportValue`
   (actions columns, badges). One source of truth; a new column is exportable by
   adding one line. Columns whose `cell` is already plain text can get a trivial
   `exportValue`.

Resources to ship in Phase 3: products, third parties, stock levels, stock
movements, invoices (sale + purchase), account transactions, credit entries
(الآجل), expenses, loans, payslips, audit log. That covers every list page.

### 5.4 The endpoint

`GET /api/export/[resource]?format=csv|xlsx&<all the page's searchParams>`

This is legitimately a Route Handler, not an action (architecture §6: "file /
PDF export & download" is explicitly listed). Flow:

1. Look up the resource; 404 on unknown key.
2. `enforce("data:export")` then `enforce(resource.permission)`.
3. Parse the URL with `parseListParams(raw, { sortable: resource.sortable })`,
   plus the resource's own filter params (reuse
   `components/data-table/parse-filters.ts` so filter chips carry over).
4. Override `pageSize` to `maxRows`, `page` to 1.
5. Stream the response with
   `Content-Disposition: attachment; filename="…"; filename*=UTF-8''…`
   (the RFC 5987 form is needed for Arabic filenames).
6. Write an `export.run` audit row with `meta: { resource, format, rowCount, filters }`.
   Bulk data egress is an audit event.

Guardrails: cap at `maxRows` and, if exceeded, still return the capped file with
a warning row/sheet note rather than failing — or return 413 with a clear
message. Pick one and document it; **don't** silently truncate.

### 5.5 The button

Add to `DataTableProps`:

```ts
/** Enables the export menu. Points at /api/export/<resource> with the current URL params. */
export?: { resource: string };
```

`data-table-export.tsx` is a client component (needs `useSearchParams`): a small
dropdown with "CSV" / "Excel" whose items are plain `<a href>` links carrying the
current query string plus `format=`. No fetch, no client-side file assembly —
the browser downloads it. Renders next to the existing `toolbar` slot.

Then add `export={{ resource: "products" }}` to each list page — one line each.

**Phase 3 done when:** every list page has a working export in both formats;
Arabic renders correctly in Excel on Windows (BOM verified) and in LibreOffice;
filters/sort/search from the URL are reflected in the file; a user without
`data:export` gets 403; a 50k-row export streams without the container OOMing;
`export.run` audit rows appear; `next build` + `eslint` clean.

---

## Phase 3.5 — Money & currency (the base-currency rework)  ✅ DONE (2026-07-31)

> Inserted 2026-07-31, ahead of Phase 4: printed documents will carry the rate
> and the base totals, so the money model has to be right before the document
> layer is built on top of it.

### 3.5.1 The problem, stated plainly

The business lives in **dinars**. Its money touches three currencies on the way
to one sale: goods bought from China in **USD**, freight in **USD**, customs and
clearing in **LYD**, the sale in **LYD**. And the dinar floats — a shipment
bought at 9 LYD/USD is sold when the rate is 10.

`architecture.md` §249 records the original decision:

> **Currency scope:** per-product (`Product.currency`, default USD) — not a
> single org-wide currency … `Organization.baseCurrency` remains the org default

**That decision is what is failing.** There is no accounting base currency in the
data — `Organization.baseCurrency` is a free-text column that no calculation
reads. With no common denominator, every module invented its own coping
mechanism (banking groups per currency and refuses to total; invoices lock one
currency per document; landed costs convert *into the invoice's* currency;
warehouses sum mixed-currency costs and null out the label). Seven answers to one
question.

### 3.5.2 The bug this causes

`receivePurchaseOrder` (`modules/invoices/service.ts:2028-2040`) writes the
moving weighted average:

```
newCost = (qtyOnHand·oldCost + qtyReceived·unitCost) / (qtyOnHand + qtyReceived)
```

`unitCost` is in the **PO's currency**; `oldCost` is whatever was in
`Product.costPrice`. **Nothing converts.** Worked example — 100 filters, $10
each, $200 freight, 1,500 LYD customs, rate 9:

| | Truth | What the app stores |
|---|---|---|
| Goods | 9,000 LYD | $1,000 |
| Freight | 1,800 LYD | $200 |
| Customs | 1,500 LYD | converted *backwards* to ≈$166 |
| **Unit cost** | **123 LYD** | **13.67** — currency unrecorded |

Then buy the same part locally at 95 LYD and the average becomes
`(13.67 + 95) / 2 = 54` — dollars and dinars added together. Sell at 150 LYD and
the app reports margin against 13.67 instead of 123, wrong by ~9× and by a
*different* factor every time the rate moves.

### 3.5.3 The rule

**Every time money moves, record what it was worth in base currency that day,
and never recompute it.**

Three values stored, never one: what happened (`$1,000`), the rate that day
(`9`), what it is in base (`9,000`). The third is **frozen** — history is not
recalculated. The purchase froze at 9, the sale freezes at 10, and the spread
between them is real money that now shows up by itself.

The codebase already has this instinct in exactly one place —
`LandedCostLine.amountConverted` is denormalized because *"the rate is a
point-in-time agreement — recomputing it later would silently rewrite history."*
This phase applies that reasoning everywhere.

**Second half of the rule, and the one that removes most of the confusion:**

> **Holdings keep their own currency. Measurements are in base.**

A USD bank account holds dollars — converting it for display would be a lie,
because the bank gives you dollars. Same for what a customer owes. Those are real
*positions* and stay per-currency (banking already does this correctly). But
cost, margin, stock value, "how did we do this month" are *measurements* and are
always base. This is why the per-currency hedging in the dashboard and warehouse
summaries can be dropped for flows and kept only for positions.

### 3.5.4 Schema

**New file `prisma/schema/money.prisma`.** Move `enum Currency` here out of
`banking.prisma` — it is no longer a banking concept.

```prisma
// ---------------------------------------------------------------------------
// Money & currency. The company keeps its books in ONE base currency
// (AppSettings.baseCurrency, LYD). Every transaction records the currency it
// happened in, the rate in force, and its base-currency value — and the base
// value is FROZEN, because a rate is a point-in-time fact, not a lookup.
// ---------------------------------------------------------------------------

enum Currency {
  LYD
  USD
  AED
}

// Manually maintained daily rates — there is no market feed and there will not
// be one; an import business agrees a rate with an exchange house, it does not
// read one off a screen. Append-only: a correction is a new row, so a document
// that quoted yesterday's rate keeps quoting it. The base currency itself never
// gets a row (its rate is always 1).
model ExchangeRate {
  id            String   @id @default(cuid())
  currency      Currency
  effectiveFrom DateTime @db.Date
  rateToBase    Decimal  @db.Decimal(18, 6) // 1 unit of `currency` = N base
  note          String?
  userId        String?
  user          User?    @relation(fields: [userId], references: [id], onDelete: SetNull)
  createdAt     DateTime @default(now())

  @@unique([currency, effectiveFrom])
  @@index([currency, effectiveFrom])
}
```

**`AppSettings`** (`settings.prisma`) — add to the documents block:

```prisma
  baseCurrency Currency @default(LYD) // the books' currency; changing it later is a re-costing exercise, not a setting
```

**Deletions and type fixes** — the string-typed currency columns become the enum,
and the dead one goes:

| Column | Now | Becomes |
|---|---|---|
| `Organization.baseCurrency` | `String @default("LYD")`, **read by nothing** | **dropped** — superseded by `AppSettings.baseCurrency` |
| `Product.currency` | `String @default("LYD")`, unvalidated | `Currency @default(LYD)` — **list-price currency only** |
| `ThirdParty.currency` | `String?`, unvalidated (`schema.ts:29` is a bare `text.optional()`) | `Currency?` — a *default suggestion* for new documents, never a lock |

**Rate + base columns.** The storage rule is deliberately narrow, to keep this
from becoming a `*Base` sibling on 200 columns:

> Store a base amount **only where the rate can differ from the parent
> document's rate.** Everywhere else, derive it from the parent's frozen rate.

Invoice lines all share the invoice's rate, so `InvoiceLine`/`OrderLine` get
**nothing** — `lineTotal × invoice.exchangeRate` is exact and is not
"recomputing history", because the rate it multiplies is itself frozen. Payments
happen on a different day than the document, so they *do* get their own.

| Model | Add |
|---|---|
| `Order` | `exchangeRate Decimal @db.Decimal(18,6) @default(1)` |
| `Invoice` | `exchangeRate`, `subtotalBase`, `taxTotalBase`, `totalBase`, `paidAmountBase`, `refundedAmountBase` |
| `Receipt` | `exchangeRate` — the rate the goods were costed at (see §3.5.6) |
| `LandedCost` | `currency` **dropped** — the document is always base now; `total` is base |
| `LandedCostLine` | keeps `amount`/`currency`/`exchangeRate`; `amountConverted` → **`amountBase`** (converts to base, not to the invoice's currency) |
| `PaymentAllocation` | `exchangeRate`, `amountBase`, `fxGainLossBase` |
| `LandedCostPayment` | `exchangeRate`, `amountBase` |
| `AccountTransaction` | `exchangeRate`, `amountDeltaBase` |
| `CreditEntry` | `exchangeRate`, `amountDeltaBase` |
| `Expense`, `Payslip`, `SalaryPayment`, `SalaryAdvance`, `AdvanceRepayment`, `Loan` | `exchangeRate` + a `*Base` sibling for the one amount each carries |

`BankAccount.balance` and `CreditBalance.balance` get **no** base sibling — they
are positions, and a running base balance would drift as rates move. Their base
value is a report-time question, answered from the entries.

**Product cost changes name, not just type:**

```prisma
  costPriceBase Decimal? @db.Decimal(14, 2) // ALWAYS base currency. Renamed from costPrice — the old name lied.
```

`sellPrice` / `retailPrice` stay in `Product.currency`: a $10 imported part
should follow the rate, and that is a commercial pricing decision. Cost is
accounting and has exactly one denomination. **Cost is base; price is policy.**

### 3.5.5 `lib/fx.ts` — the chokepoint

Same role `lib/command.ts` plays for mutations: one place, so a module added in
two years cannot invent an eighth answer.

```ts
/** cache()d per request, like getCurrentUser(). */
export const getBaseCurrency = cache(async (): Promise<Currency> => …);

/** The rate in force for `currency` on `date` — the latest row at or before it.
 *  Returns 1 for the base currency. Throws NoRateError if a non-base currency
 *  has no rate on or before that date: a silent 1 is how a $1,000 freight bill
 *  becomes 1,000 dinars. */
export async function rateOn(currency: Currency, date: Date): Promise<Prisma.Decimal>;

/** Today's rate, for prefilling a form. */
export async function currentRate(currency: Currency): Promise<Prisma.Decimal>;

/** Pure. amount × rate, rounded to money precision. */
export function toBase(amount: Prisma.Decimal, rate: Prisma.Decimal): Prisma.Decimal;

/** Validates a user-supplied rate against the currency pair: must be 1 when the
 *  currencies match, must be > 0 and present when they don't. Every cross-
 *  currency write goes through this — it is the single guard that replaces the
 *  RATE_REQUIRED checks currently copy-pasted across banking and invoices. */
export function resolveRate(from: Currency, to: Currency, supplied?: string): Prisma.Decimal;
```

`lib/currencies.ts` stays the presentation source of truth (names, decimals) but
**stops being duplicated**. Delete the three hardcoded copies of the currency
list and import `CURRENCY_CODES`:

- `modules/invoices/schema.ts:34` — `z.enum(["LYD","USD","AED"])`
- `modules/banking/filters.ts:20` — filter options
- `tests/banking/credit.test.ts:34`

Also make `getCurrency()` throw on an unknown code instead of silently falling
back to LYD (`lib/currencies.ts:38`). A financial app should fail loudly.

### 3.5.6 Costing — the actual fix

`receivePurchaseOrder` converts **before** it averages:

```
rate      = purchase invoice's exchangeRate, else the PO's        (frozen on Receipt)
unitBase  = money(lineNetUnitPrice × rate)
unitCost  = money(unitBase × landedRate)                          ← landedRate is now base-on-base
newCost   = weighted average of costPriceBase and unitCost        ← both base, finally comparable
```

Which rate: the **PO/invoice's**, not the receipt date's. The cost is what was
committed to when the deal was struck; goods arriving six weeks later at a
different rate did not change what was owed. `Receipt.exchangeRate` freezes it so
the receipt explains its own numbers.

**Landed costs convert to base, not to the invoice's currency.** This deletes a
lossy double hop — today a genuinely-LYD customs bill is converted *into USD* to
sit on a USD invoice, to uplift a USD cost, which then has to become LYD to mean
anything. `convertLandedLines` (`service.ts:1648`) targets base instead, and the
1,500 LYD customs bill is entered and stored as 1,500 LYD.

`landedRateOf` (`service.ts:1592`) computes the multiplier entirely in base:

```
rate = (invoice.subtotalBase + Σ landedCost.total) / invoice.subtotalBase
```

The lock stays as it is (`landedCostsLocked`) and it is not a tidiness rule:
once a receipt runs, the multiplier is inside `costPriceBase`, inside every
`StockMovement`, and — the real reason — inside the reported margin of every
sale already made from that stock. Editing it would silently restate closed
months. See §10 for the late-cost escape hatch, deliberately deferred.

### 3.5.7 Cross-currency payment + FX gain/loss

`payInvoice` (`service.ts:1214`) currently hard-blocks
`invoice.currency !== account.currency` with `CURRENCY_MISMATCH`. Drop it; take a
rate via `resolveRate` and convert the cash leg, exactly as `transfer` and
`payExpense` already do.

The obligation was booked to base at the invoice's rate; the cash leaves at the
payment day's rate. The difference is a **realized FX gain or loss** and is
stored on the allocation as `fxGainLossBase`. No general ledger, no journal
entries — one column, surfaced in reporting (Phase 7). For a business buying at 9
and paying at 9.5 this is real money and it should not vanish into a rounding
difference.

### 3.5.8 Landed costs get a front door

Second half of the landed-cost revision. Today the *only* routes are:

```
/invoices/purchases/[id]/landed-costs/new
/invoices/purchases/[id]/landed-costs/[costId]/edit
```

No list page, **no detail page at all** (there is no `[costId]/page.tsx` — you
can create and edit one but never simply look at one), the only query is
`getLandedCosts(invoiceId)` scoped to a single invoice, and it is absent from the
export registry. It is the one document in the app that cannot be found unless
you already know which invoice it is buried under — built as a sub-form and never
promoted.

**Create:**

| File | Purpose |
|---|---|
| `app/(app)/invoices/purchases/landed-costs/page.tsx` | List. `parseListParams` + sort allowlist, `DataTable` with `export={{ resource: "landed-costs" }}` |
| `app/(app)/invoices/purchases/landed-costs/[id]/page.tsx` | Detail — the missing piece and the more important half |
| `modules/invoices/columns.tsx` | `landedCostColumns`: ref, date, container no., **linked invoice + vendor**, total (base), paid, status |
| `modules/invoices/filters.ts` | status, vendor; search by container number — how a shipment is actually found months later |
| `modules/invoices/service.ts` | `listLandedCosts(params)` — the "all shipments" query that does not exist today |
| `lib/export/registry.ts` | `landed-costs` entry, reusing the page's filters + list query per §5.3 |
| `modules/invoices/nav.ts` | entry under Purchases, beside receipts and payments |

Create/edit stay where they are — raising a cost needs an invoice for context.
The detail page shows the cost lines broken out (freight $200 @ 9.4 = 1,880 LYD;
customs 1,500 LYD @ 1), the payment history, and links **back** to the invoice
and vendor — the direction that does not exist today and the one you need when
looking at a list and asking "which shipment was this?"

**This is only summable because of §3.5.4.** Today a landed-cost total column
mixes USD and LYD rows and cannot honestly be added up. With every line carrying
its base value, *"we spent 340,000 LYD on freight and customs this year"*
becomes a real question with a real answer.

### 3.5.9 Reporting switches to base

- `getWarehouseStockSummary` (`modules/warehouses/service.ts:229-260`) sums
  `costPrice × qty` across mixed currencies today and nulls the label when they
  differ. It becomes plain base; **drop the `currency` return field.**
- Dashboard: cash-on-hand and آجل balances stay **per currency** (positions).
  Revenue, cost, margin, stock value, expenses become **single base figures**
  (measurements). `sumCashByCurrency` / `sumCreditByCurrency` stay; the flow
  KPIs stop splitting.
- `formatMoney` is unchanged — still prefixes the ISO code, so a base figure
  reads `LYD 47,000.00` and stays unambiguous.

### 3.5.10 UI

One new settings screen and one new field, and that is the whole user-facing
change:

- **`/settings/exchange-rates`** — a rate per currency per day, entered by hand.
  Latest rate per currency at the top, history below. `settings:manage`.
- **A rate field on every money document form**, prefilled from `currentRate()`,
  with the base equivalent live underneath in plain text:
  `USD 5,000 × 9.40 = LYD 47,000`. Editable — the daily rate is a convenience
  default, not a market lookup, because a rate is negotiated per deal. Warn (do
  not block) when the entered rate deviates from the daily rate by >20%, which
  catches `94` typed for `9.4`.
- **Vendor/customer currency becomes a suggestion.** The order builder currently
  hard-derives it (`order-builder.tsx:184`, now `document-builder.tsx`,
  `customers.find(...)?.currency ?? "LYD"`) with no way to change it. Make it an
  editable field prefilled from the third party.

Both dictionaries, as always.

### 3.5.11 Migration

**Confirmed 2026-07-31: existing data is disposable** (local dev only, no client
data). So this is a **reset, not a backfill**:

```bash
npx prisma migrate reset      # drops + recreates + reseeds
npx prisma generate           # explicitly — or next build type-checks a stale client
```

Columns get renamed and dropped outright rather than added-then-migrated, which
is why the schema above is clean. Seed a starting `ExchangeRate` for USD and AED
in `prisma/seed.ts` so a fresh database can raise a purchase order immediately.

This is worth stating plainly because it will not be true again: existing
`costPrice` values are already unrecoverable where a product was bought in two
currencies — the blend cannot be reversed, because the information needed to
reverse it was never stored. Resetting now costs nothing. Later it would not.

### 3.5.12 Order of work

Do not reorder — each step leaves the app building and the next one depends on it.

| # | Step | Effect |
|---|---|---|
| 1 | `money.prisma`, `AppSettings.baseCurrency`, `ExchangeRate`, `lib/fx.ts`, enum the three String columns, delete the three duplicated currency lists, rates settings page | Foundation. No behaviour change. |
| 2 | `costPriceBase`, landed costs → base, receipt converts at the frozen rate | **The bug fix.** Do not defer this behind anything. |
| 3 | `exchangeRate` + `*Base` columns on documents and ledgers; rate field in every form | History becomes recordable. |
| 4 | Dashboard + warehouse valuation → base | Reports become true. |
| 5 | Landed-cost list + detail + filters + export + nav | The front door. |
| 6 | Cross-currency payment + `fxGainLossBase` | Removes the last hard block. |

### 3.5.13 Done when

- [x] `AppSettings.baseCurrency` exists; `Organization.baseCurrency` is gone; no
      `String` currency column remains anywhere in `prisma/schema/`.
- [x] `lib/currencies.ts` is imported by every currency list; `grep -rn '"AED"'`
      returns **only** `lib/currencies.ts` and `money.prisma`.
- [x] `rateOn()` throws rather than defaulting to 1 for a missing rate;
      `getCurrency()` throws on an unknown code.
- [x] A USD purchase received at rate 9 writes `costPriceBase = 123` for the
      §3.5.2 worked example — **the acceptance test for this whole phase.**
- [x] The same product bought locally afterwards averages two base numbers.
- [x] A 1,500 LYD customs line on a USD invoice is stored as 1,500 LYD with
      rate 1.
- [x] Changing today's rate does not alter any past document's base total.
- [x] A USD invoice is payable from an LYD account; `fxGainLossBase` is non-zero
      when the rate moved between invoice and payment.
- [x] `/invoices/purchases/landed-costs` lists every landed cost across all
      invoices, filters, exports, and each row links to its invoice and vendor.
- [x] A landed cost has a detail page reachable without knowing its invoice.
- [x] Dashboard shows single base figures for flows, per-currency for positions.
- [x] `tests/money/fx.test.ts` — `rateOn` picks the latest row ≤ date, throws
      when none, returns 1 for base; `resolveRate` rejects a mismatched pair
      without a rate and forces 1 for a matched one.
- [x] `tests/money/costing.test.ts` — the §3.5.2 example end to end; the landed
      multiplier computed on base; a frozen base total unchanged after a rate
      change.
- [x] `npx prisma generate && npx next build && npx eslint . && pnpm test` clean,
      `graphify update .` run, outcome summarized into `architecture.md` **§20**,
      which supersedes the §12 per-product-currency decision.

**Outcome (2026-07-31).** All of the above hold. 381 tests, 380 passing —
`tests/money/{fx,costing,fx-payment}.test.ts` add 21. The one failure,
`tests/invoices/credit-notes.test.ts > a refunded note reads PAID …`
(`OVER_SETTLEMENT` out of `refundCreditNote`), **pre-dates this phase**: verified
failing on a clean checkout of HEAD before any Phase 3.5 change was made. It is
unrelated to currency and is left for its own fix.

Two deliberate departures from the plan as written, both recorded so they are not
re-litigated:

1. **The dashboard needed no conversion.** §3.5.9 assumed flow KPIs to un-split,
   but every money KPI on the page — cash, receivable, payable, outstanding
   invoices — is a POSITION and correctly stays per-currency. The rule is written
   into the page as a comment so the first flow KPI added does not get it wrong.
2. **`listPaymentAccounts` stopped filtering by currency** rather than gaining a
   currency argument. Hiding the account someone actually pays from was the UI
   half of the same hard block §3.5.7 removed; matching-currency accounts are
   simply ordered first. One payment still may not span two invoice currencies
   (`MIXED_CURRENCIES`) — one cash movement cannot honestly settle two currencies
   at one rate.

---

## 6. Phase 4 — The document layer (printing, PDF, storage)

### 6.1 Keep browser print — and say why

Server-rendered `(print)` page → `window.print()` is the **right** call for a
self-hosted bilingual ERP: zero dependencies, correct Arabic shaping and
bidi via the browser's own text engine, the app's real fonts (IBM Plex), and
"Save as PDF" already produces a PDF. A PDF DSL (pdfkit/jsPDF) would mean
re-solving Arabic shaping badly. **Do not replace this.** Generalize it.

### 6.2 `components/document/` primitives  ✅ DONE (2026-08-18)

Extract from `modules/invoices/components/invoice-document.tsx` (260 lines,
invoice-specific) into reusable, paper-first server components:

| Component | Responsibility |
|---|---|
| `document-sheet.tsx` | `<DocumentSheet size="A4"\|"A5">` — the sheet + `@page` rules. **Move the `@page`/`@media print` CSS out of `app/(print)/layout.tsx` into here**, so size is per-document (A5 for receipts) instead of global. |
| `document-header.tsx` | Org logo + name/legal name/tax id/address/contact, document title + number + dates. Reads `Organization` + `AppSettings`. |
| `party-block.tsx` | A `ThirdParty` address block, labelled ("Bill to" / "From"). |
| `line-items-table.tsx` | Generic line table: column config in, paper-styled table out. Handles the `showTaxColumn` setting and per-currency formatting. |
| `totals-block.tsx` | Subtotal / discount / tax / total / paid / balance due, per currency. |
| `signature-block.tsx` | Signature/stamp lines (received by, delivered by) — needed on delivery notes and receipts. **Renders `Organization.stampPath` when set** (§6.3): the stamp image is the whole reason this block stops being decorative. |
| `document-footer.tsx` | Terms from `AppSettings.invoiceFooter{Ar,En}`, page numbering, "printed by X at Y". |
| `document-toolbar.tsx` | The screen-only `no-print` bar: Print, Download PDF, Back. Generalize `modules/invoices/components/print-toolbar.tsx`. |

Rules: greys + one rule line only (a mono office laser must print it
faithfully — the existing invoice document's comment already states this);
no interactivity; no `Decimal` crossing to the client; logical CSS properties so
one stylesheet serves both directions.

**What shipped:** seven of the eight, in five files. `document-sheet.tsx` also
exports `AddressLines`, `PartyBlock` and `DocumentMeta`; `signature-block.tsx`
and `totals-block.tsx` are new; `document-header.tsx` renders the logo and
`SignatureBlock` renders the stamp. Every document in the app composes them, and
`invoice-document.tsx`, `stock-document.tsx` and `statement-document.tsx` were
refactored onto them.

**`line-items-table.tsx` was NOT extracted, and that is the finding.** Three
callers now exist and they disagree on every column: the invoice's table carries
money with conditional tax and discount columns, the stock document's carries a
warehouse and no money at all, the count sheet's carries a blank box somebody
writes in. A column-config generic over those three would be an interface
invented rather than observed, and each caller would spend more lines
configuring it than it now spends rendering its own `<table>`. The shared part
of a line table — the header rule, the row border, the cell padding, pagination —
turned out to be a STYLESHEET, not a component: since §6.2.1 it is one class,
`.doc-table` in `app/globals.css`, applied by every caller to its own `<table>`.
That is the abstraction the three tables actually had in common; a column-config
component would have been the one they did not. Recorded in `docs/gaps.md`
rather than silently dropped.

**`@page` moved into `DocumentSheet`** as a `size` prop (`A4` | `A5`), emitted
per document. The pagination rules stayed in `app/(print)/layout.tsx` — they were
measured against Gecko's fragmentation behaviour and are true of any document.
The sheet's own geometry is emitted under `@media screen` ONLY: the layout's
print block releases `.doc-sheet` to `width: auto`, and an unqualified rule in
the later-rendering style tag would out-order that release and pin every
document to one page.

#### 6.2.1 The paper pass  ✅ DONE (2026-08-18)

The eight documents shipped and were then actually printed, which found three
defects that no amount of reading the markup would have.

| Defect | Cause | Fix |
|---|---|---|
| Every one-page document printed as **two sheets** | The root layout's full-viewport chrome (`html.h-full`, `body.min-h-full flex flex-col`, `.print-root.flex-1`) is inherited by print routes. Against a zero-margin `@page` it pins content to exactly one page height, and sub-pixel rounding spills a hairline onto sheet 2. | Release it in the print layout's `@media print`: `html, body { height: auto; min-height: 0 }` and `.print-root { display: block; flex: none }`. |
| The company **name floated above the logo** | `DocumentHeader` laid the logo and identity block out `items-start`. Most companies fill in a name and nothing else, so that block is ONE LINE pinned to the top of a 16mm image. | `items-center` on the logo/identity lockup. The outer row stays `items-start` so the title keeps the top corner. |
| Mixed Arabic/Latin text **reordered into nonsense** | `dir="auto"` appeared 0 times in the repo. A part called "بروالتي امامي رام 1500 2013-2018" laid out in the page's direction moves its numbers to the wrong end — the printed part number is simply wrong. | `<bdi>` around every user-typed string. It isolates the run without touching the cell's alignment, so columns stay flush. |

And one thing that was not a defect but was making all three harder to see: the
look lived in per-cell Tailwind, so every document picked its own font sizes and
cell padding and the eight had drifted apart. **The paper stylesheet now lives
in `app/globals.css`** — `.doc-title`, `.doc-org`, `.doc-lead`, `.doc-label`,
`.doc-muted`, `.doc-code`, `.doc-table` (+ `.num`, `.doc-total-row`,
`.doc-table-plain`), `.doc-rule`, `.doc-stamp`. Documents compose those.

Three decisions inside that worth keeping:

1. **Unconditional, not `@media print`.** The screen preview is the same markup
   on a shadowed sheet, and the whole review loop depends on screen == paper. A
   rule that only exists in the print block is one nobody sees until it is on
   paper and wrong. Only pagination stays print-scoped.
2. **Banded rows replace "greys and one rule line only".** That old rule was a
   fear of mono lasers. Banding is additive — the row rules are still there, so
   a printer with backgrounds off prints exactly what it printed before — and it
   buys what `.data-grid` proved on screen: the eye stays on one record across
   six columns. The count sheet opts out via `.doc-table-plain`, because its
   blank column is written in with a pen and shading fights that.
3. **Totals go in `<tbody>`, never `<tfoot>`.** A browser repeats a tfoot on
   every page, and "total quantity" at the foot of page 1 of a 3-page delivery
   note states something untrue. The statement already followed this rule; the
   delivery note did not, and now does.

Tests: `tests/documents/paper.test.tsx` renders the components and asserts both
claims (bidi isolation, shared classes). It is the first `.tsx` test in the
suite — `vitest.config.ts` gained the glob and `esbuild.jsx: "automatic"`,
because these are claims about MARKUP and a service test cannot make them.

**Not self-verifiable:** the printed page count and the optical balance of the
letterhead need one look at a browser print preview. The three-line height
release is the discriminating test — if the count does not drop to 1, it is
fragmentation after all and none of this diagnosis applies.

### 6.3 File storage, attachments & branding  ✅ DONE (2026-08-18)

The original plan here was one paragraph about somewhere to put the logo. It
grew into the storage layer, a general attachment system and the branding slots,
because the survey below found that the logo is the *least* valuable file this
app could hold.

**What shipped:**

| Item | Files |
|---|---|
| Storage layer | `lib/storage/{index,config,sniff,downscale}.ts` |
| Attachment schema | `prisma/schema/attachments.prisma`, `User.attachments`, migration `…_attachments_and_branding` |
| Permission registry | `lib/attachments/entities.ts` — 14 entities, each declaring the parent permission its files inherit |
| Attachment module | `modules/attachments/{service,schema,actions,queries}.ts`, `components/{attachments-card,attachment-uploader,attachment-row-actions}.tsx` |
| File serving | `app/api/files/[id]/route.ts` (by row id), `app/api/files/org/[slot]/route.ts` (branding) |
| Branding | `Organization.logoPath` + `stampPath`, `getBrandingPaths`/`updateBranding`/`clearBranding` in `modules/organization/service.ts`, `components/branding-card.tsx`, wired into `/settings/company` |
| Audit vocabulary | `attachment.upload` / `.delete` / `.set-primary`, `organization.branding.update` |
| Wired onto | third-party, product, sale invoice, purchase invoice, landed cost, expense detail pages — as a bottom-of-page card until 2026-08-19, as a tab since (§6.3.4) |
| i18n | `dict.attachments.*`, `dict.organization.branding.*`, `dict.common.delete` in both dictionaries |
| Deployment | `./storage:/app/storage` bind in `docker-compose.yml`, `STORAGE_ROOT`, `DEPLOY.md` step 2, `docs/storage-setup.md` |
| Tests | `tests/storage/storage.test.ts`, `tests/attachments/attachments.test.ts`, storage root forced in `tests/env.ts` — suite now **610 tests, ~19 s** |

**Follow-up shipped 2026-08-18 — bilingual name + the branding switch:**

| Piece | Where |
|---|---|
| Arabic company name | `Organization.nameAr` (nullable), migration `…_org_name_ar_and_branding_toggle`, field on `/settings/company` |
| The one resolution rule | `lib/org-name.ts` → `orgName(org, locale)` — Arabic name to an Arabic reader, `name` to everyone else and as the fallback |
| Shell branding switch | `AppSettings.useCompanyBranding` (default on), checkbox on `/settings/preferences`, applied in `app/(app)/layout.tsx` |
| Tests | `tests/organization/branding.test.ts` |

Two decisions worth keeping: (a) only the NAME is bilingual — a second copy of
the legal name and the address is a second thing to keep in sync for no reader;
(b) the switch governs the **app shell only**. Printed documents ignore it
entirely, because they have always carried the company's identity rather than
Makhzan's — turning the switch off must never produce unbranded paper. The name
is resolved on the CLIENT in the topbar (the locale is a cookie the toggle
flips) and on the SERVER in `DocumentHeader` (which already has the locale).

**Findings worth carrying forward:**

1. **There are two kinds of upload and conflating them is the mistake.** A
   *picture of a thing* (logo, stamp, product photo) is one image belonging to a
   record — a column. *Proof of a transaction* (the vendor's PDF invoice, a
   customs declaration, a signed delivery note) is zero-or-many papers hung off
   a document — one generic table. Branding therefore became two columns on
   `Organization` and everything else became `Attachment`; the alternative, a
   column or a join table per module, means a migration every time somebody
   wants to staple a new kind of paper to something.
2. **An attachment has NO permission of its own, and that is the whole design.**
   There is deliberately no `attachments:read` key. `lib/attachments/entities.ts`
   maps each entity to the parent permission its files inherit, so a warehouse
   clerk who cannot open `/banking/expenses` cannot open the receipt stapled to
   one either — and that stays true for every entity added later without anyone
   remembering to think about it. A separate key would have been a grant that
   quietly crosses every module boundary in the app.
3. **The download URL names a ROW, not a location.** The spec said
   `app/api/files/[...path]`; it shipped as `app/api/files/[id]`. A path-shaped
   URL is a URL people edit, and every defence after that is a `..` check you
   have to keep getting right forever. Resolving by attachment id means the
   lookup happens in *this* database, under the parent's read permission, with
   no path to traverse and no filename to guess. `resolveInsideRoot` survives in
   `lib/storage` as a backstop, not as the defence.
4. **`command()` takes a static `PermissionKey`, so there is one command per
   attachable entity**, built by mapping over the registry. This is the only
   place in the codebase where a module's shape looks unusual, and it was the
   right trade: hand-rolling `enforce()` + `writeAudit()` to get a dynamic
   permission would have drifted from the envelope within a release.
5. **Audit rows are written against the PARENT's `entityType`/`entityId`**, not
   the attachment's own id. So "receipt attached" and "receipt deleted" appear
   in the expense's Activity card beside the edit that changed its amount, which
   is where somebody investigating a missing receipt actually looks.
6. **Images are downscaled in the BROWSER, not on the server**
   (`lib/storage/downscale.ts`). This is the single biggest lever on disk cost:
   1600px on the long edge takes a 4 MB phone photo to ~250 KB, which across ten
   clients is the difference between roughly 2 GB and 35 GB. Doing it client-side
   avoids a native `sharp` build inside an Alpine image, cuts the bytes on the
   wire 10-20x (the real constraint for someone photographing a delivery note in
   a yard), and keeps image decoding off a 1 vCPU box running ten containers.
   **It is a courtesy, not a control** — `lib/storage` re-checks the real bytes
   against the hard cap, so the common case is cheap and the hostile case is
   still safe. PNG is re-encoded as PNG so a transparent logo survives.
7. **SVG is refused at the sniff, not handled carefully afterwards.** The spec
   offered response-header hardening as an alternative; refusing the format is
   the version that cannot be got wrong by a later edit. The allowlist is
   PNG/JPEG/WebP, plus PDF for attachments.
8. **The stored MIME is the sniffed one and it is also the served one.** That
   pairing is the point: `File.type` is caller-controlled, and if it could reach
   the `Content-Type` header then "product photo" could be made to mean "script
   on our origin". `X-Content-Type-Options: nosniff` and a
   `default-src 'none'; sandbox` CSP back it up, and only images get
   `Content-Disposition: inline` — a PDF served inline runs in the browser's PDF
   viewer, which is a far larger attack surface than an `<img>` decoder for a
   file a customer emailed in.
9. **Bytes are written INSIDE the transaction; the caller cleans up a rollback.**
   Storing first and inserting second strands invisible orphans on disk whenever
   the insert fails. Deletion goes the other way — row first, bytes second —
   because a row pointing at nothing renders as a permanently broken download,
   while a file nobody references is harmless and collectable.
10. **`getBrandingPaths()` carries no `enforce()`, on purpose**, exactly as
    `getSettings()` does (§4.2 finding 5). The print layer reads it, and a
    clerk printing a delivery note has `invoices:read`, not
    `organization:read`; gating it would mean the company's own documents come
    out unbranded for most of the people who print them. `/api/files/org/[slot]`
    requires a session and no specific permission for the same reason.
11. **A bind mount, not a named volume.** `deploy/backup.sh` runs on the host and
    tars `./storage` beside the `pg_dump`; a named volume would put the bytes
    under `/var/lib/docker/volumes` where that script cannot reach them. A
    database restored without its files is a broken financial record — every
    invoice scan a 410. The two halves must come from the same run.
12. **The runner image runs as uid 1001**, so the host directory has to be
    chowned to it or every upload fails with a permission error. This is the
    step that will be forgotten; it is in `DEPLOY.md` step 2 and again in
    `docs/storage-setup.md`.
13. **`resetDb()` empties the database but not the filesystem.** Tests that
    assert on disk state must count files before and after rather than check for
    absence. `tests/env.ts` forces `STORAGE_ROOT` to a throwaway directory
    before `lib/storage` reads it at module load — same guard, and same reason,
    as the `DATABASE_URL` name check.

#### 6.3.1 Deployment shape — one container per client

Recorded here because it is what the storage design assumes.

The app will serve 5-10 clients, each with their own database, each on their own
domain. Two shapes were considered: **A**, one container stack per client; **B**,
one shared app process resolving the tenant per request. **A was chosen.**

At this scale B buys lower memory and costs a real refactor — every service
imports the single `prisma` client from `lib/prisma.ts`, which would have to
become per-request — plus the standing risk that one mistake shows one client
another's invoices. A's cost is ops repetition, which a script solves.

The consequence for storage: **the tenant boundary is the mount, not a path
prefix.** Each client's container binds its own host directory to `/app/storage`,
so there is no shared tree one client's process could traverse — the other
client's files are not in its filesystem at all. Nothing in `lib/storage` knows
what a tenant is, and nothing needs to.

Revisit at ~50 clients, or the day this has to run on more than one machine —
at which point the disk becomes unusable (two app servers cannot share it) and
an S3/MinIO driver goes behind `lib/storage`'s four functions with nothing above
them changing. That is a hosting decision, not a storage one.

#### 6.3.2 What can carry attachments

From a pass over all 40 models. `lib/attachments/entities.ts` is the live
version of this table; it is reproduced here as the *reasoning*, including the
entities deliberately left out.

| Entity | Registered | Wired to a page | What it holds |
|---|---|---|---|
| `Product` | ✅ | ✅ | Photos of the part, the box, the label with the OEM number. The one image-first entity. |
| `ThirdParty` | ✅ | ✅ | Commercial registration (سجل تجاري), tax card, ID copy, signed price agreement. |
| `Invoice` | ✅ | ✅ (sale + purchase) | On a purchase: the vendor's own invoice, beside the `vendorRef` transcribed off it — the most-wanted attachment in the app. On a sale: the stamped copy that came back. |
| `LandedCost` | ✅ | ✅ | Customs declaration (بيان جمركي), bill of lading, freight and clearing bills. A shipment's document folder had nowhere else to live. |
| `Expense` | ✅ | ✅ | The receipt. A نثريات module without one is the gap every accountant complains about. |
| `Order` | ✅ | — | The vendor's quotation/proforma; the customer's own PO. |
| `Receipt` | ✅ | — | Packing list, photos of short or damaged deliveries. |
| `Delivery` | ✅ | — | The signed delivery note. **No detail page exists** — see §6.3.3. |
| `AccountTransaction` | ✅ | — | Deposit slip, transfer confirmation, cheque photo. |
| `PartySettlement` | ✅ | — | The signed حوالة / مقاصة. |
| `Loan` | ✅ | — | The agreement or promissory note (سند لأمر / كمبيالة) — legally the most important paper the system touches. |
| `Employee` | ✅ | — | ID/passport copy, contract, qualifications. |
| `StockMovement` | ✅ | — | Photo of the damaged pallet behind a write-off. An adjustment with no evidence is how shrinkage gets buried. Image-first. |
| `StockTransfer` | ✅ | — | The signed transfer note between branches. |
| `Organization` | n/a | ✅ | Logo and stamp — columns, not attachments (finding 1). |
| `Manufacturer` | ❌ | — | Brand logo. Cheap, low value. Add if asked. |
| `SalaryAdvance`, `Payslip`, `SalaryPayment` | ❌ | — | Signed advance requests and cash-salary receipts. Real but second-order. |
| `BankAccount`, `Warehouse` | ❌ | — | Account-opening letter, lease. Marginal. |
| Line models (`InvoiceLine`, `OrderLine`, `DeliveryLine`, `ReceiptLine`, `PaymentAllocation`, `LandedCostLine`, `LandedCostPayment`) | ❌ | — | Attach at the document, never the line. A per-line upload control is a UI to regret. |
| `User`, `Role`, `Permission`, `AppSettings`, `DocumentSequence`, `UserPreference`, `ExchangeRate`, `AuditLog`, `Session`, `Account`, `Verification`, `ProductCategory`, `ExpenseCategory`, `StockLevel`, `CreditBalance`, `CreditEntry` | ❌ | — | No. (`User.image` exists from Better Auth and is still unused.) |

Registering an entity is one entry in `lib/attachments/entities.ts`. Wiring it to
a page was one `<AttachmentsCard …/>` until 2026-08-19, when the card moved onto
a tab (§6.3.4); it is now three small pieces — `getAttachmentsTab()` for whether
the tab exists, a `<PageTab>` in the page's bar, and the card itself with
`chrome="bare"`.

Nine of the fourteen registered entities are still unwired. Eight are that same
small change on the day someone asks; the ninth is `Delivery`, which has no
detail page to put a tab on (§6.3.3 item 3).

#### 6.3.3 Carried into the rest of Phase 4

1. ~~**`deleteAttachmentsFor` is exported and not yet called.**~~ **Done
   2026-08-18.** Wired into `deleteExpense` (banking) and `deleteLandedCost`
   (invoices) — which turned out to be the app's ONLY two hard deletes of an
   attachable parent; everything else is archived or blocked once cash has
   moved. Rows go inside the transaction, `removeStoredFiles` runs after it
   commits. Covered by `tests/documents/printables.test.ts`.
2. ~~**No orphan sweep.**~~ ✅ DONE 2026-08-19 — `pnpm storage:sweep`
   (`prisma/storage-sweep.ts`), reporting both drift directions and deleting
   only files that have no row. Runbook §1.6, and step 5 of the restore drill.
3. **`Delivery` has no detail page** under `app/(app)` — only create and print —
   so the signed delivery note currently goes on the invoice. The registry entry
   is ready for the page.
4. **No thumbnail in the product list.** `Attachment.isPrimary` exists and the
   detail gallery honours it; the list column would need one extra query per
   page of rows (`entityType`/`entityId` `IN` the page's ids). Deliberately not
   denormalized onto `Product` — one source of truth beats one saved query.
5. ~~**`document-header.tsx` and `signature-block.tsx` (§6.2) must read
   `logoPath`/`stampPath`.**~~ **Done 2026-08-18.** Both read them, and the
   topbar renders the logo too (with `getOrganizationName()`, ungated for the
   same reason `getBrandingPaths()` is): a self-hosted ERP that still says
   "Makhzan" in the corner reads to its users like somebody else's software.

#### 6.3.4 Attachments as a tab  ✅ DONE (2026-08-19)

The card shipped at the BOTTOM of six detail pages, under everything else. That
is the one place a document folder is never looked for: on a purchase invoice it
sat below the line table, the landed-cost breakdown and the payment list, which
is a scroll nobody performs to check whether the vendor's PDF is attached.

**What changed:**

| Item | Files |
|---|---|
| Tab predicate | `modules/attachments/tab.ts` — `getAttachmentsTab()`, mirroring the card's two `return null` conditions so a tab never opens onto a blank panel |
| Card chrome | `chrome?: "card" \| "bare"` on `attachments-card.tsx`; every page passes `bare`, because the tab already carries the title |
| Count badge | `count?: number` on `PageTab` (`components/layout/page.tsx`) |
| Picker rebuilt | `attachment-uploader.tsx` — drop zone, primary-coloured Browse, removable file chip, Upload disabled until a file is picked |
| Tab bars added | `products/[id]`, `banking/expenses/[id]`, `landed-costs/[id]` gained `Details \| Documents`; the other three gained a tab in their existing bar |
| i18n | `common.tabs.{details,documents}`, `attachments.{browse,dropHint,remove}`; `attachments.upload` "Attach" → "Upload" |

**Findings:**

1. **The tab label is deliberately NOT the registry label.** `entities.ts` names
   each entity's files precisely — "Photos", "Receipt", "Shipping documents" —
   and that precision is right for a card title. A tab is a landmark: it is
   worth more sitting in the same place under the same word on every page than
   being individually well named. Hence one `common.tabs.documents`.
2. **A tab must not exist where the card would have rendered nothing.** The card
   returns null twice (no read permission; nothing to show and no write
   permission), so the page has to reproduce both tests before drawing the tab —
   which is why `getAttachmentsTab` fetches a count it also uses for the badge.
   The permission check has to come first: `countAttachments` enforces and
   THROWS, so checking it second would 500 the page for the very viewer the tab
   is being hidden from.
3. **An unsatisfiable `?tab=` falls through to the default**, the same idiom the
   invoice pages already used for `?tab=payments` — no redirect, no `notFound`,
   and the URL stays shareable.
4. **The native file input was the whole alignment bug.** The old row put two
   `Field`s and a Button in one `items-end` flex row, but only the file Field
   carried a hint, so the two inputs sat a hint's height apart and the button
   aligned to neither — there was a `sm:mb-px` nudge in the source trying to
   compensate. Splitting the picker from the caption fixes it by construction.
   The real `<input type="file">` is still there, still named `file`, just
   `sr-only`, so `FormData` never noticed.
5. **Tab links were dropping `?cur=base`.** Pre-existing on both invoice pages,
   but harmless while tabs were rarely switched. Documents makes the trip
   routine, so the toggle is now carried across.

#### 6.3.5 `@page` per document, and the orphan sweep  ✅ DONE (2026-08-19)

| Item | Files |
|---|---|
| Paper size per document | `document-sheet.tsx` — `size?: "A4" \| "A5"`, emits its own `@page`; removed from `app/(print)/layout.tsx` |
| Toolbar consolidated | four print pages moved to `DocumentToolbar`; `modules/invoices/components/print-toolbar.tsx` deleted; toolbar takes `size` so it matches its sheet |
| Orphan sweep | `prisma/storage-sweep.ts`, `pnpm storage:sweep [--delete]`, runbook §1.6 + drill step 5 |
| Lint | the two `set-state-in-effect` errors cleared (see the note under "Phase 4 done when") |

**Findings:**

1. **`@page` cannot be scoped to an element, so the sheet emits it.** A print
   route renders exactly one sheet, which makes the sheet the only honest owner
   of the page geometry. The alternative — a `size` prop threaded from the route
   down to a global rule in the layout — is the same coupling with an extra hop.
   A route rendering two differently-sized sheets would break this, and is not a
   document that exists. The geometry is emitted under `@media screen` only, so
   it cannot out-order the print layout's release of `.doc-sheet`.
2. **`line-items-table` and `totals-block` were NOT extracted.** The invoice's
   line table and the stock document's disagree on their columns and one carries
   no money at all, so a "generic" table pulled from those two is an interface
   invented rather than observed. They share `.doc-table`, which is the part
   that was genuinely common.
3. **The sweep is read-only by default and can never delete a row.** The two
   drift directions are not the same severity: a file with no row is clutter, a
   row with no file is a broken financial record whose only fix is a restore.
   Conflating them behind one `--fix` flag is how a restore-in-progress becomes
   a data-loss incident.

### 6.4 Documents to add  ✅ DONE (2026-08-18)

Once the primitives exist, each is a thin composition. Ordered by how much
users will ask for them:

1. **Statement of account (كشف حساب)** per third party — ✅ shipped 2026-08-14.
   `app/(print)/third-parties/[id]/statement`, `getPrintableStatement`,
   `statement-document.tsx`. Opening balance, every entry in value-date order,
   running balance, closing balance, one block per (currency, direction). Reads
   its filters with the SAME parser the screen tab and the export use, so the
   printed copy reproduces exactly what was on screen.
2. **Payment receipt** (سند قبض / سند صرف) — ✅ A5, both directions.
   `app/(print)/banking/transactions/[id]/voucher`, `getVoucherForPrint`,
   `voucher-document.tsx`. **Keyed on the LEDGER ROW, not on any module's idea
   of a payment** — the app has no `Payment` model, so one route prints an
   invoice payment, an expense, a salary and a manual adjustment alike, and
   direction is read off the SIGN of `amountDelta` rather than off the
   transaction type, so a new `AccountTxnType` prints correctly without being
   enumerated. Linked from the transactions table on every account.
3. **Purchase order** — ✅ `app/(print)/invoices/orders/[id]/print`,
   `getOrderForPrint`, `order-document.tsx`. One route for both directions (a
   sales order is the same paper with the parties swapped); only the back-link
   differs. An Order stores no totals at all, so the query computes them with
   `lineAmounts` — the same function that costs a receipt — rather than letting
   the component re-derive and drift.
4. **Goods receipt note** — ✅ already shipped, before this phase:
   `app/(print)/invoices/purchases/receipts/[id]/print` renders
   `stock-document.tsx`, which serves the delivery note and the receipt note
   from one normalized `PrintableStockDoc`.
5. **Payslip** — ✅ A5. `app/(print)/banking/payslips/[id]/print`,
   `getPayslipForPrint`, `payslip-document.tsx`. Gross less advances recovered
   (سلفة) is the figure the document exists for; the balance still owed on
   earlier advances is printed underneath, because otherwise "why is my salary
   short" has no answer on the page.
6. **Credit note** — ✅ already had its own title and labels
   (`dict.invoices.creditNote.title{,Purchase}` in `invoice-document.tsx`); the
   spec's claim that it "prints as an invoice" was already stale.
7. **Stock count sheet** — ✅ `app/(print)/products/warehouses/count-sheet`,
   `getCountSheetForPrint`, `CountSheetDocument`. Query-shaped rather than
   `[id]`-shaped, because it is legitimate for one warehouse or for all of them.
   The system quantity is **opt-in** (`?system=1`): a sheet that prints it is a
   sheet people tick instead of counting, and the discrepancy the count exists
   to find never surfaces. Zero rows are included — a count that skips the empty
   bins never discovers the stock nobody booked in.
8. **Low-stock / reorder report** — ✅ `app/(print)/products/warehouses/reorder`,
   `getReorderReportForPrint`, `ReorderReportDocument`. Reuses
   `listLowStockProducts` rather than re-querying, so the definition of "low"
   has exactly one implementation and the paper can never disagree with the
   dashboard about which products are on the list — but calls it without the
   widget's `take`, so the printed copy is complete rather than the top eight.

Each gets a `(print)` route + a `getPrintable*` query in the owning module
(architecture §6: reads go through `queries.ts`), following the exact shape of
`app/(print)/invoices/[id]/print/page.tsx`.

**Findings worth carrying forward:**

1. **A voucher's grain is the ledger row, and finding that was the whole
   design.** The obvious model — "print the payment" — has no referent: an
   invoice payment is a `PaymentAllocation` hanging off an `AccountTransaction`,
   an expense payment is a transaction with a `sourceType`, a salary is another.
   What every one of them shares is the row on the cash ledger. Building the
   document there made it work for the payment kinds nobody has written a screen
   for yet, and made a type-by-type `switch` — which would have been wrong the
   first time somebody added an enum member — unnecessary.
2. **Two documents deliberately withhold a number.** The count sheet hides the
   system quantity by default; the statement hides the exchange rates the screen
   can show. Both are the same judgement: a printed document has an audience
   outside the company, and a figure that is useful internally can be actively
   harmful once it is in somebody else's hands or in front of somebody whose job
   is to count independently.
3. **No amount in words.** A hand-written Libyan voucher always carries the
   amount spelled out. Generating correct Arabic number-to-words (dual forms,
   the 3–10 agreement rule, currency subunits) is real work that would be wrong
   in ways nobody notices until a dispute. Left out and recorded, not faked.
4. **`SignatureBlock` is what made the stamp worth having.** `stampPath` had
   been uploadable and servable since §6.3 and reached no piece of paper. The
   stamp renders BESIDE the signature lines, never over them, so it cannot
   obscure a handwritten name — the printed stamp is for emailed copies; a wet
   stamp on top is still the norm.

### 6.5 Server-side PDF — only for email attachments

**Scope it narrowly.** The only genuine need is *attaching* a document to an
email (Phase 5). Implementation when that day comes:

- `app/api/pdf/[...doc]/route.ts` — launches headless Chromium
  (`puppeteer-core` + the system Chromium already in the image, or `playwright`),
  navigates to the **same** `(print)` URL with a short-lived signed token
  (HMAC over path+exp, verified server-side — the print pages require auth and a
  headless browser has no session cookie), `page.pdf({ format, printBackground })`.
- Add Chromium to the `Dockerfile` (`chromium` + the font packages — **Arabic
  fonts must be installed in the image** or the PDF renders boxes; verify with a
  real Arabic invoice).
- Cache generated PDFs in `storage/pdf/` keyed by document + `updatedAt` so
  re-sending doesn't re-render.
- Do **not** build a second layout for PDF. One document, one renderer.

**Phase 4 done when:**

*Shipped 2026-08-18 (§6.3):* ~~storage volume is mounted and backed up~~;
~~logo uploads and is served securely~~; ~~the stamp uploads too~~;
~~attachments work on the six wired pages~~; ~~a denied download returns 403 and
a denied upload writes a `FORBIDDEN` audit row~~; ~~the suite covers both~~.

*Shipped 2026-08-18 (§6.2, §6.4):*

- ~~the four existing print pages render on the new primitives~~ — all three
  document components refactored, plus five new documents on the same set;
- ~~the logo appears **on documents** and in the topbar, and the stamp appears
  in the signature block~~;
- ~~documents 1–5 in §6.4 ship~~ — all eight did;
- ~~A5 receipts print on A5~~ — `DocumentSheet size="A5"` emits the `@page`
  rule, and `DocumentToolbar` takes the same `size` so the screen bar lines up;
- ~~`next build` + `eslint` clean~~ — 0 errors (4 pre-existing unused-var
  warnings remain, all outside this phase). The two
  `react-hooks/set-state-in-effect` errors in the order builders were fixed by
  storing the fetched price-history map WITH the key it was fetched for and
  deriving the visible value, instead of clearing state inside the effect;
- 630 tests pass, including `tests/documents/printables.test.ts` (15 tests:
  voucher direction/unsigned amount/base-line suppression, order totals
  reconciling, payslip netting with an account-less deduction payment, reorder
  shortfall, count-sheet completeness, attachment cascade on delete, and a
  permission denial for each query). `tests/rbac/guard-pages.test.ts` already
  sweeps `app/(print)` as well as `app/(app)`, so all five new routes are
  covered by the `guardPage` contract without a change — 92 pages, 96 tests.

*Closed 2026-08-19 (§6.3.5):* ~~`@page` moved into `DocumentSheet`, so paper
size is per-document and A5 is reachable~~; ~~`DocumentToolbar` adopted by all
four original print pages and `print-toolbar.tsx` deleted~~; ~~the logo prints
on every document and shows in the topbar, and the stamp prints in the new
`signature-block.tsx`~~; ~~`eslint` clean (0 errors)~~; ~~the orphan sweep
(§6.3.3 item 2) ships as `pnpm storage:sweep`, wired into the restore drill~~.

*Still open (re-verified against the code 2026-08-19):*

- **Both `ar` and `en` in an actual print preview.** This is the one criterion
  that cannot be met from a build: a print preview needs a browser, and the
  environment has none. `docs/gaps.md` already carries the related pagination
  entry. The A5 sheets and the `@page` emission are the highest-risk part and
  should be eyeballed first — `DocumentSheet size="A5"` is wired but no document
  passes it yet, so it is untested on paper. Do it with a logo and stamp
  uploaded.
- **§6.5 server-side PDF** — unstarted, and deliberately so: the only genuine
  need for it is attaching a document to an email, which is Phase 5.
- **§6.3.3 items 3 and 4** (Delivery detail page, product thumbnail). Item 1
  (cascade delete) closed 2026-08-18; item 2 (orphan sweep) closed 2026-08-19.
- **The stamp is not yet placed per signatory.** `SignatureBlock` renders one
  stamp beside the row. Printing it over the ISSUER's line and never the
  counterparty's — pre-stamping a customer's line on a delivery note forges the
  thing the document exists to prove — is a real distinction the component does
  not yet draw. Likewise `print-color-adjust: exact` on the logo and stamp:
  browsers drop graphics in their default ink-saving print mode, and a document
  that comes out unbranded is the whole failure §6.3 fixes.

**Note on `eslint` clean:** ✅ resolved 2026-08-19. The two long-standing
`react-hooks/set-state-in-effect` errors in
`modules/invoices/components/{order-builder,purchase-order-builder}.tsx` (now one
`document-builder.tsx`) were
both the same shape — a price-history lookup clearing its own state
synchronously on the way into the effect. Fixed by holding the result WITH the
key of the request that produced it (`{ key, map }`) and deriving the visible
value from a key comparison, so a stale response is ignored rather than
prevented. Four `no-unused-vars` warnings remain and are not errors.

---

### 6.6 The dashboard rework  ✅ DONE (2026-08-18)

The landing page had drifted into a directory listing: four count cards ("142
third parties, 38 vendors, 9 archived") were the biggest thing on it, and no
decision has ever hung on any of them. Reworked around one question — **what
does somebody opening this at 8am have to DO today** — and everything that could
not answer it was demoted or removed.

| Widget | Reads | Why it earns the space |
|---|---|---|
| Attention strip | all of the below | Four counts, each a link: overdue invoices, products under minimum, tills near their floor, orders awaiting movement. Rendered only when non-zero — a card full of zeroes trains people to stop looking. |
| Cash / آجل receivable / آجل payable | `sumCashByCurrency`, `sumCreditByCurrency` | Unchanged. POSITIONS: one line per currency, never totalled. |
| **Cash this month** | `getCashFlowThisMonth` (new) | The one FLOW figure, and the first on this page: a single base-currency in/out/net off the frozen `amountDeltaBase` column. Transfers between our own accounts are excluded — counting both legs inflates each side equally and leaves a net that looks right. |
| Unpaid invoices | `getOpenInvoiceSummary` (extended) | Now carries `overdueAmount` as well as a count. |
| **Aging** | same | current / 1–30 / 31–60 / 60+ per currency. "You are owed 40,000" is not actionable; "31,000 of it is 60+ days old" is who gets a phone call. |
| **Chase list** | `listOverdueInvoices` (new) | The aging says how bad; this says whose name to dial, oldest debt first. Sale side only — a purchase we owe is a payment run, not a phone call. |
| Low stock | `getLowStockProducts` | Kept, and now links straight at the reorder print (§6.4). |
| **Accounts running low** | `listAccountsBelowThreshold` (new) | `BankAccount.minThreshold` has existed since the banking rework and drove a badge on one list page, which is a badge nobody sees. |
| Recent invoices, quick actions | unchanged | |
| Third-party counts | `getThirdPartySummary` | **Demoted** from four cards to one line. |

**`overdueInvoiceAlertDays` was a setting nothing read.** "Overdue" was
hardcoded to `dueDate < now`, so an invoice an hour past due already shouted and
the configured grace period did nothing. Both the summary and the chase list now
measure from the end of it, so the two can never disagree about whether one
invoice is late. Its sibling `loanDueAlertDays` could NOT be wired: `Loan` has
no due date or installment schedule at all — recorded in `docs/gaps.md` rather
than faked.

The §3.5.9 rule holds and is now stated on the page itself: positions
per-currency, flows in base. Tests: `tests/dashboard/overview.test.ts` (10),
covering the grace period, the buckets, transfer exclusion and the threshold
comparison.

## 7. Phase 5 — Email & notifications

Two distinct channels, one model.

> **Partially shipped 2026-08-31 — the mail transport and self-service password
> reset only (§7.1).** `lib/mail/` exists with the driver split, the RTL
> template shell and one template; `sendResetPassword` is wired; the
> forgot/reset pages are live. Notifications (§7.2–§7.5), the digest, the cron
> jobs and the "send test email" button are all untouched. The one criterion
> that could not be met from this environment — a send through a real relay,
> opened in a real client — is recorded in `docs/gaps.md`.
>
> Two things were decided while building it, both departures from what is
> written below:
>
> - **The log driver withholds the body in production.** §7.1 says the driver is
>   `log` when `!mailEnabled`; that is kept, but in production it now prints the
>   envelope and drops the message rather than printing a live reset link into a
>   log file. A misconfigured production install therefore sends nothing and says
>   so loudly, instead of leaking tokens quietly.
> - **The two reset audit actions moved off the generic `after` hook.** Neither
>   endpoint carries a session, so the hook resolved no actor and wrote rows that
>   recorded that something happened to someone. The request is now audited from
>   the submitted address (and keeps the address even when no account matches,
>   like `auth.login.failed`), and the completion from Better Auth's
>   `onPasswordReset`, which hands over the user whose password changed.

### 7.1 Mail transport

`pnpm add nodemailer` + `pnpm add -D @types/nodemailer`

```
lib/mail/
  index.ts      sendMail({ to, subject, html, text, attachments }) → dispatches to driver
  driver.ts     MailDriver interface
  smtp.ts       nodemailer SMTP driver
  log.ts        dev/test driver: logs the message, sends nothing
  render.ts     renderTemplate(name, locale, data) → { subject, html, text }
  templates/    per-template ar + en
```

- **Self-hosted → SMTP.** Not Resend/SES (an air-gapped install must work).
- **Credentials in env, never in the DB:** `SMTP_HOST`, `SMTP_PORT`,
  `SMTP_USER`, `SMTP_PASS`, `SMTP_SECURE`. `AppSettings` holds only
  `mailEnabled`, `mailFromName`, `mailFromEmail` (safe to expose in a UI).
- Driver selection: `log` when `!mailEnabled` or `NODE_ENV === "test"`.
- **Templates are RTL-aware HTML emails**: table-based layout,
  `dir="rtl"` on the wrapper, inline styles only (email clients strip `<style>`),
  a plain-text alternative always. Keep them boring; email CSS is not web CSS.
- Always send a `text` part; some clients and most spam filters want it.
- `/settings/notifications` gets a **"send test email"** button — the only
  reliable way to debug SMTP config, and it saves hours.

**Wire into `lib/auth.ts` immediately** (biggest single support-load win):

```ts
emailAndPassword: {
  enabled: true,
  disableSignUp: true,
  sendResetPassword: async ({ user, url }) => { … },   // localized to the user's preference
  requireEmailVerification: false,                      // internal ERP; admin creates accounts
},
```

Plus `sendVerificationEmail` if email-change verification is wanted later.
Check the installed Better Auth version's option names in `node_modules/better-auth`
before writing — do not trust this snippet's exact keys.

Add the forgot-password UI: `app/(auth)/forgot-password/page.tsx` and
`app/(auth)/reset-password/page.tsx`, both public, both audited
(`auth.password.reset.request`, `auth.password.reset`).

### 7.2 Notification model

```prisma
model Notification {
  id String @id @default(cuid())
  at DateTime @default(now())

  type     String  // "invoice.overdue", "stock.low", "loan.due", "payment.received"
  severity NotificationSeverity @default(INFO)

  /** Localize at RENDER time from this payload. NEVER store a rendered string —
   *  the UI is bilingual and a stored English sentence can't become Arabic. */
  payload Json

  entityType String?
  entityId   String?
  entityRef  String?

  /** Idempotency key for scheduled jobs: unique per (type, entity, period) so a
   *  re-run doesn't spam. e.g. "invoice.overdue:INV-2026-0001:2026-07". */
  dedupeKey String? @unique

  targets NotificationTarget[]

  @@index([type, at(sort: Desc)])
}

model NotificationTarget {
  notificationId String
  userId         String
  notification   Notification @relation(fields: [notificationId], references: [id], onDelete: Cascade)
  user           User         @relation(fields: [userId], references: [id], onDelete: Cascade)

  readAt      DateTime?
  emailedAt   DateTime?
  dismissedAt DateTime?

  @@id([notificationId, userId])
  @@index([userId, readAt])   // the unread-count query
}

enum NotificationSeverity { INFO SUCCESS WARNING CRITICAL }
```

### 7.3 Recipient resolution — reuse RBAC as the routing table

**Never hardcode a recipient list.** Each notification type declares the
permission its audience holds:

```ts
// lib/notifications/registry.ts
export const NOTIFICATION_TYPES = {
  "invoice.overdue":   { audience: "invoices:read", severity: "WARNING", emailable: true },
  "stock.low":         { audience: "stock:read",    severity: "WARNING", emailable: true },
  "loan.due":          { audience: "loans:manage",  severity: "WARNING", emailable: true },
  "payment.received":  { audience: "invoices:read", severity: "SUCCESS", emailable: false },
  "invoice.validated": { audience: "invoices:read", severity: "INFO",    emailable: false },
  "stock.blocked":     { audience: "stock:adjust",  severity: "CRITICAL",emailable: true },
  "user.disabled":     { audience: "users:manage",  severity: "INFO",    emailable: false },
  "backup.failed":     { audience: null /* super admins only */, severity: "CRITICAL", emailable: true },
} as const;
```

`resolveAudience(permission)` → all non-disabled users who are `isSuperAdmin` or
hold that permission via a role. This stays correct as staff change, which a
stored user list never does.

### 7.4 Event sources

**a) Event-driven** — from `ctx.emit()` in the Phase 1 envelope, dispatched
post-commit by `lib/notifications/dispatch.ts`:
invoice validated, payment received/registered, delivery received, transfer
received, credit note issued, user disabled/enabled, role changed, negative-stock
or overdraft attempt **blocked** (that one is `CRITICAL` — it means someone tried
to break an invariant).

**b) Scheduled** — the ones the business actually cares about. These need a
scheduler; in a single container the honest options are:

| Option | Verdict |
|---|---|
| Host cron/systemd → `POST /api/cron/[job]` with a shared-secret header | **Recommended.** Same mechanism as the backup job (§2.1), visible in host logs, trivially testable by curl. |
| `pg_cron` | Fine but puts business logic in SQL. |
| In-process `setInterval` | **No.** Dies with the process, double-fires on multiple instances, no observability. |

Jobs: `invoice-overdue` (daily), `low-stock` (daily), `loan-due` (daily),
`audit-retention` (weekly), `daily-digest` (daily). Every job must be
**idempotent** via `dedupeKey`, and must log start/end/count through
`lib/logger.ts`. Protect the route with a constant-time compare of
`x-cron-secret` against `CRON_SECRET`, and return 401 otherwise.

### 7.5 UI

- **Bell in the topbar** — unread count from a cheap
  `notificationTarget.count({ where: { userId, readAt: null } })` in the app
  shell; a popover listing the 10 most recent with mark-read; link to the page.
- **`/notifications`** — the standard `DataTable` list (filters: type, severity,
  read/unread, date range), bulk mark-read.
- **Localize at render** from `payload` + the type registry: a
  `renderNotification(type, payload, dict, locale)` function returning
  `{ title, body, href }`. Add the strings to both dictionaries.
- **`/settings/notifications`** — org-level: mail on/off, from name/address, test
  send, per-type enable/disable, alert day thresholds.
- **`/profile`** — per-user: `emailDigest` (off / immediate / daily) and per-type
  opt-outs. **Ship this with the first release of notifications, not later.** An
  ERP that emails on every event gets muted in a week, and then nobody sees the
  overdue invoices either.

**Phase 5 done when:** password reset works end-to-end via real SMTP; test-email
button works; event-driven notifications appear in the bell for the right
audience (verified with two users of different roles); the overdue-invoice and
low-stock cron jobs produce exactly one notification per entity per period on
repeated runs; email respects `emailDigest`; both locales render; all of it
audited; `next build` + `eslint` clean.

---

## 8. Phase 6 — Full envelope migration, import, PDF-for-email

### 8.1 Finish the envelope migration

Remaining after Phases 1–2: `products` (18), `warehouses` (20), `rbac` (12),
`profile` (2), `banking` (52), `invoices` (54).

Order: products → warehouses → rbac/profile → banking → invoices (ascending
complexity). Rules while migrating:

- One module per commit, tests green between each.
- Do not change behaviour and structure in the same commit.
- Banking and invoices have multi-step transactions
  (`postTransaction`, `applyMovement`, `nextRef`, allocation splitting) that
  already take a `tx` — pass `ctx.tx` straight through. Watch for functions that
  currently open their **own** `prisma.$transaction`: they must be converted to
  accept `ctx.tx` instead, or you'll nest transactions.
- One audit row per **business** operation, not per SQL statement. A transfer is
  `transfer.create` with meta describing both legs — not two rows.
- After each module, `graphify update .`.

### 8.2 Import wizard — **products and third parties only**

`data:import`. Scope this deliberately: a mis-mapped price column is silent data
corruption you find months later. **Do not** build a generic "upload anything"
importer, and do not add other entities without a specific request.

Flow (each step a URL, state in a DB batch — not client state, so a big import
survives a refresh):

1. **Upload** — CSV or XLSX to `lib/storage` namespace `import`.
2. **Parse & preview** — first 20 rows, detected headers, detected delimiter/encoding.
3. **Map columns** — dropdown per target field, auto-matched by header name
   (both languages), remembered per resource in the batch. Show required fields
   unmapped as blocking errors.
4. **Validate** — run **every** row through the module's existing Zod schema
   (`productInputSchema`, `thirdPartyInputSchema`). Classify each row:
   `CREATE` / `UPDATE` (matched on `ref`/`code`/`barcode`) / `ERROR` (with the
   field-level codes) / `SKIP` (unchanged). Show counts + a paged error table.
5. **Commit** — one transaction, calling the **existing service commands** per row
   (`createProduct`/`updateProduct`), so business rules, sequences, and audit all
   apply. Never write rows directly to Prisma from the importer.
6. **Result** — counts, a downloadable error report (reuse Phase 3's CSV writer),
   and the batch stays inspectable.

```prisma
model ImportBatch {
  id String @id @default(cuid())
  resource String        // "products" | "third-parties"
  status ImportStatus @default(DRAFT)   // DRAFT VALIDATED COMMITTED FAILED REVERTED
  filePath String
  fileName String
  mapping  Json?
  totalRows Int @default(0)
  createdRows Int @default(0)
  updatedRows Int @default(0)
  errorRows   Int @default(0)
  createdById String?
  createdAt DateTime @default(now())
  committedAt DateTime?
  rows ImportRow[]
}

model ImportRow {
  id String @id @default(cuid())
  batchId String
  batch ImportBatch @relation(fields: [batchId], references: [id], onDelete: Cascade)
  rowNumber Int
  raw Json
  action String   // CREATE | UPDATE | SKIP | ERROR
  errors Json?
  entityId String?   // what it created/updated — makes a revert possible
  @@index([batchId, rowNumber])
}
```

Because `ImportRow.entityId` is recorded, a **revert** of an import is possible
for `CREATE` rows (archive/delete them). Implement it — it's the safety net that
makes people willing to use the importer at all. `UPDATE` rows can be reverted
from the audit log's `before` payload, which is a nice payoff for Phase 1.

Audit: one `import.run` row with the batch id and counts; per-row audit rows come
free from the service commands.

### 8.3 PDF-for-email

Implement §6.5 now that Phase 5 needs attachments.

### 8.4 Remaining hardening

- **Rate limiting:** enable Better Auth's rate limiter on the login/reset
  endpoints; consider an IP-based counter in `proxy.ts` for `/api/auth/*`.
  Every failed attempt is already audited (Phase 1), so also surface repeated
  failures as a `CRITICAL` notification.
- **Attachments** (`Attachment(entityType, entityId, path, mime, size, uploadedById)`)
  — scanned vendor invoices, delivery photos, employee documents. Same storage
  layer, polymorphic like `sourceType`/`sourceId` elsewhere in the schema. An
  `<AttachmentPanel>` on detail pages.
- **Internal notes/comments** on documents (`Comment(entityType, entityId, body, authorId)`),
  with an activity feed merged with the audit trail on the Activity tab. Dolibarr
  users lean on this hard.
- **Archive/soft-delete consistency:** `archive` permissions exist across
  modules; confirm they behave uniformly (status enum vs `deletedAt`) and that
  archived rows are excluded from every list, lookup, and export by default.

---

## 9. Phase 7 — Reporting

Deliberately last. `architecture.md` §17 already flags it as the next major
build; it belongs **after** this platform work because it wants:

- the **audit log** (who changed what, for change reports),
- the **export layer** (every report needs CSV/Excel),
- the **document layer** (every report needs a printable form),
- **`AppSettings.fiscalYearStartMonth`** (every period comparison needs it),
- **cron** (scheduled/emailed reports).

Not specified here. Open question from §17 stands: when do hot reports justify
materialized views over the current on-the-fly grouped queries.

---

## 10. Deferred / explicitly out of scope

Recorded so they're not re-litigated:

| Item | Decision |
|---|---|
| Server-side PDF as its own subsystem | **No.** Browser print + one headless-Chrome route for email attachments only (§6.5). |
| Generic import for all entities | **No.** Products + third parties only (§8.2). |
| S3 / object storage | **No.** Local disk on a mounted volume; self-hosted (§6.3). |
| Resend / SES / API mail providers | **No.** SMTP (§7.1). |
| In-process schedulers (`setInterval`) | **No.** Host cron → secret-protected route (§7.4). |
| Multi-tenancy | Out of scope. `Organization` is a singleton by design. |
| Real-time push (websockets) for notifications | Deferred. Poll the unread count in the shell; revisit only if asked. |
| Full ICU / pluralization i18n | Deferred per `architecture.md` §9; `useDict()` is the migration seam. |
| Approval workflows / document states beyond the current status enums | Out of scope. |
| Live/API exchange-rate feed | **No.** Rates are entered by hand (§3.5.4). An importer agrees a rate with an exchange house; there is no market quote to fetch, and for LYD the official and real rates differ anyway. |
| Editing a landed cost after goods are received | **No** — the lock stays (§3.5.6). It would restate the margin on sales already invoiced from that stock, and `costPriceBase` has usually been averaged again since, which cannot be un-averaged. |
| Late landed costs (customs bill arrives after receipt) | **Deferred, not rejected** — a real import scenario the current design has no answer for. When built: record the late bill as a *new* event handled forward, never as an edit. Two options, decided then — book it as a period expense (simpler, understates inventory slightly, what most small importers do; **recommended default**) or spread it over remaining unsold stock (inventory ends right, but those units carry cost that belonged to sold ones). Neither is undistorted; the choice is where the distortion goes. |
| Multi-currency bank accounts (one account holding several currencies) | **No.** An account speaks one currency (`banking.prisma:54`). This is deliberate and §3.5.3's "holdings keep their currency" depends on it. |
| Changing `AppSettings.baseCurrency` after go-live | Out of scope as a *setting*. Every frozen base amount in the database was computed against it, so changing it is a full re-costing exercise, not a dropdown. |
| SSO / OIDC | Out of scope. |

---

## 11. Build order summary

| Phase | Content | Depends on | Rough size |
|---|---|---|---|
| ~~**0**~~ ✅ | Backups + restore drill, Vitest + invariant tests, `forbidden.tsx`, logger + requestId | — | **DONE 2026-07-25** |
| ~~**1**~~ ✅ | `lib/command.ts`, `lib/audit.ts`, `AuditLog`, auth events, `/settings/audit` + Activity tabs, migrate third-parties + organization | 0 | **DONE 2026-07-25** |
| ~~**2**~~ ✅ | Settings module + nav, `AppSettings` (+ wire the 2 policy flags), `lib/sequence.ts`, `UserPreference`, multi-role, profile sessions | 1 | **DONE 2026-07-27** |
| ~~**3**~~ ✅ | Export: `lib/export`, registry, `/api/export/[resource]`, DataTable button, all list pages | 2 (audit for `export.run`) | **DONE 2026-07-28** |
| ~~**3.5**~~ ✅ | Base currency + `ExchangeRate` + `lib/fx.ts`, costing fix, rate/base columns, landed-cost pages, cross-currency payment | 2 (`AppSettings`), 3 (export registry) | **DONE 2026-07-31** |
| **4** | `components/document/`, `lib/storage` + logo, 8 new documents | 2 (`AppSettings` footer/paper), **3.5** (documents print the rate + base totals) | L |
| **5** | Mail transport + auth emails + forgot-password UI, `Notification`/`Target`, registry + audience, bell + `/notifications`, cron jobs, per-user prefs | 1, 2, 4 (PDF optional) | L |
| **6** | Finish envelope migration (products→invoices), import wizard, PDF-for-email, rate limiting, attachments, comments | 1–5 | XL |
| **7** | Reporting module | 1–6 | XL |

**Highest value per hour, if the order ever needs to be compressed:** Phase 0's
backup script, then Phase 3 (export), then Phase 4's statement of account. But
skipping Phase 1 to get there means paying for audit and notifications ~168 times
instead of once — don't.

---

## 12. Cross-cutting checklists

**Every new permission:** add to `lib/rbac/permissions.ts` → `pnpm db:seed:rbac`
→ used in a service `enforce()`/`command()` → used in the nav descriptor →
verified denied for a user without it.

**Every new user-visible string:** `en.ts` **and** `ar.ts` (a missing key is a
type error, so `next build` catches it) → verified in an RTL screenshot.

**Every new model:** in the right `prisma/schema/*.prisma` file with a header
comment explaining *why* it exists → indexes for the queries that will hit it →
`migrate dev` → **`prisma generate` explicitly** → seeded if it's a singleton or
catalog → included in the backup (it's the same DB, so this is automatic) →
tested.

**Every new list page:** `parseListParams` with a sort allowlist → filters via
`FilterDef` → `DataTable` with `export={{ resource }}` → service enforces `:read`.

**Every new money field** (from Phase 3.5 onward — this is the rule that keeps
the currency rework from decaying): decide whether it is a **holding** or a
**measurement**. A holding keeps its own currency and gets no base sibling. A
measurement is stored in base. If its rate can differ from its parent document's
rate (payments, anything settled on a later day) it carries its own
`exchangeRate` + `*Base` column; otherwise derive it from the parent's frozen
rate. Never convert at read time, never re-derive a stored base amount, and go
through `lib/fx.ts` — never `Intl` or a literal rate.

**Every new mutation:** a `command()` with a permission and an audit action →
domain errors as typed error classes surfaced as CODES → `revalidatePath` in the
action → test for the denied case.

**Every phase:** `npx prisma generate && npx next build && npx eslint . && pnpm test`
→ `graphify update .` → summarize into `architecture.md` as a new numbered
section and mark the phase DONE here.
