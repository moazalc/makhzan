// ---------------------------------------------------------------------------
// Permission catalog — the SINGLE SOURCE OF TRUTH for RBAC.
//
// Keys follow `module:action`. This `as const` map is authoritative; the
// `Permission` table is a *reflection* of it (see prisma/seed-rbac.ts), kept
// only for FK integrity and the future role-admin UI. `enforce()` accepts a
// `PermissionKey`, so referencing a permission that isn't declared here is a
// compile error.
//
// Client-safe: no server-only imports. The nav descriptors and the client
// shell reference these keys too.
// ---------------------------------------------------------------------------

export const PERMISSIONS = {
  "dashboard:read": "View the dashboard",
  "third-parties:read": "View third parties",
  "third-parties:create": "Create third parties",
  "third-parties:update": "Edit third parties",
  "third-parties:archive": "Archive third parties",
  "products:read": "View products",
  "products:create": "Create products",
  "products:update": "Edit products",
  "products:archive": "Archive products",
  "product-categories:manage": "Manage product categories",
  "manufacturers:manage": "Manage manufacturers",
  "warehouses:read": "View warehouses",
  "warehouses:create": "Create warehouses",
  "warehouses:update": "Edit warehouses",
  "warehouses:archive": "Archive warehouses",
  "stock:read": "View stock levels and movements",
  "stock:adjust": "Receive stock into a warehouse",
  // Split from `stock:adjust` for the reason banking:adjust is split from
  // banking:manual-entry, one line below its own note: receiving records goods
  // that physically arrived and is checkable against a supplier's paperwork; a
  // count correction asserts a number with NOTHING behind it. The everyday one
  // can be delegated to whoever unloads the truck; this one cannot.
  "stock:adjust-count": "Correct a stock count with no document behind it",
  "stock:transfer": "Transfer stock between warehouses",
  "banking:read": "View bank accounts, ledgers and credit (الآجل)",
  "banking:create": "Create bank accounts",
  "banking:update": "Edit bank accounts",
  "banking:archive": "Archive bank accounts",
  "banking:transfer": "Transfer money between accounts",
  // Separate from banking:transfer — that moves cash between our own accounts;
  // this moves an obligation between two counterparties and touches no cash.
  "banking:settle": "Settle obligations between third parties (حوالة / مقاصة)",
  // Manual ledger entry, split in two so the everyday one can be delegated and
  // the dangerous one cannot. Starting balances and hand-typed receipts/payments
  // record money that really moved; an adjustment asserts a number with no
  // document behind it and is excluded from reporting (spec §4.6).
  "banking:manual-entry": "Add a starting balance or a manual receipt/payment",
  "banking:adjust": "Post a manual balance adjustment (تسوية)",
  "expenses:manage": "Record expenses and manage expense categories",
  "salaries:manage": "Record salary payments",
  "loans:manage": "Record and repay loans",
  "invoices:read": "View orders and invoices",
  "invoices:create": "Create orders and invoices",
  "invoices:update": "Edit orders, deliver goods and register payments",
  "invoices:validate": "Validate invoices (lock and post the receivable)",
  "invoices:delete": "Delete draft orders and invoices",
  // Its own grant: a late discount lets money owed go uncollected with no
  // goods coming back, which is not the same trust as taking a payment.
  "invoices:discount": "Give and undo late discounts on issued invoices",
  "roles:read": "View roles",
  "roles:manage": "Create, edit and delete roles",
  "users:read": "View users",
  "users:manage": "Assign roles to users",
  "organization:read": "View company settings",
  "organization:manage": "Edit company settings",
  "settings:read": "View application settings",
  "settings:manage": "Edit application settings, numbering and preferences",
  // Bulk extraction of an entire list is a materially different act from paging
  // through it in the UI, so it is grantable separately from the resource's own
  // `:read` key — the export endpoint (Phase 3) enforces BOTH.
  "data:export": "Export list data to CSV/Excel",
  "data:import": "Import data from CSV/Excel",
  // Granted to no seeded role: the audit log is where an owner checks up on
  // everyone else, so it starts super-admin-only (isSuperAdmin bypasses) and is
  // handed out deliberately.
  "audit:read": "View the audit log",
  // Sees every backup's date, size and status, and can press "Back up now" —
  // which only ever ADDS a copy. Downloading a backup is deliberately not a key
  // at all: a dump is the entire database, so it stays super-admin-only
  // (modules/backups/service.ts). Like audit:read, no seeded role but the
  // Administrator gets this.
  "backups:read": "View backups and start a backup now",

  // Reports (Phase 7). Split by SUBJECT rather than a single `reports:read`,
  // because reports read across module boundaries: one key would let anyone who
  // may see stock levels also see every customer's margin. Each report enforces
  // its own key AND the `:read` of every module it reaches into, so a grant here
  // can never widen what someone can already see.
  //
  // `reports:read` gates the hub only and grants nothing on its own — the hub
  // renders the entries the viewer may actually open, so someone with no report
  // permissions sees an empty state rather than a denial from a page that denies
  // nothing (the /settings arrangement).
  "reports:read": "Open the reports hub",
  "reports:sales": "Revenue, margin and sales analysis",
  "reports:receivables": "Aging of money owed to and by us",
  "reports:inventory": "Stock valuation, dead stock and movement analysis",
  "reports:financial": "Cash, expenses, and FX gains and losses",

  // Books Phase 3a: read-only access to the journal, account ledgers and the
  // trial balance. Separate from reports:financial because the journal shows
  // every money row of every module at once.
  "books:read": "View the journal, account ledgers and trial balance",
  // Books Phase 3b: hand-written entries are the one way to put a number in the
  // books that no document produced, so they get their own key.
  "journal:manual": "Post and reverse manual journal entries, and add or rename accounts",
  // Books Phase 3c: closing a month freezes it and posts its revaluation.
  // Reopening additionally needs a super admin.
  "books:close": "Close accounting months",
} as const;

export type PermissionKey = keyof typeof PERMISSIONS;

export const PERMISSION_KEYS = Object.keys(PERMISSIONS) as PermissionKey[];
