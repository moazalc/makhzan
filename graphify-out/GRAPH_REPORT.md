# Graph Report - makhzan  (2026-07-14)

## Corpus Check
- 261 files · ~299,862 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 5520 nodes · 8537 edges · 189 communities (79 shown, 110 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS · INFERRED: 8 edges (avg confidence: 0.8)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `430a0565`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- Prisma Client Namespace
- Product Model (Prisma)
- Product Category Model (Prisma)
- User Model (Prisma)
- Product-Category Join Model (Prisma)
- Role-Permission Model (Prisma)
- User-Role Model (Prisma)
- Role Model (Prisma)
- Prisma Common Input Types
- Account Model (Prisma)
- Session Model (Prisma)
- Manufacturer Model (Prisma)
- Permission Model (Prisma)
- Products Config & Currency Data
- Third-Party Model (Prisma)
- Organization Model (Prisma)
- Verification Model (Prisma)
- Users Module (Schema/Actions/Service)
- Generic Module Service Layer
- Navigation Config
- Page Access & Queries
- UI Dropdown Menu Components
- TypeScript Config
- Module Actions/Service/Schema
- Architecture Documentation
- Localized Pages & Queries
- Data Table Pagination Utilities
- Package Manifest
- Prisma Client Classes
- Service Queries & Schema
- Shared Components
- Prisma Browser Namespace
- Package Manifest (2)
- i18n & Organization Form UI
- Role/User Form UI
- Product Schema & Form
- Page Cards & Language Toggle
- Account Model (Prisma, dup)
- Manufacturer Model (Prisma, dup)
- Organization Model (Prisma, dup)
- Permission Model (Prisma, dup)
- Product Model (Prisma, dup)
- Product Category Model (Prisma, dup)
- Product-Category Join Model (Prisma, dup)
- Role Model (Prisma, dup)
- Role-Permission Model (Prisma, dup)
- Session Model (Prisma, dup)
- Third-Party Model (Prisma, dup)
- User Model (Prisma, dup)
- User-Role Model (Prisma, dup)
- Verification Model (Prisma, dup)
- Service & Actions Utilities
- Product Detail Page
- Prisma Browser Client
- Module Schema/Actions/Service
- Users Page & Queries
- Prisma Client
- Prisma Enums
- Product Category Row Actions
- RBAC Schema & Seed
- Package Manifest (3)
- Third-Parties Seed Data
- Products Seed Data
- Prisma Route & Auth
- Product Category Model (small)
- User Model (small)
- Prisma Client Classes (small)
- Product Model (small)
- Product-Category Join Model (small)
- Role Model (small)
- Role-Permission Model (small)
- User-Role Model (small)
- UI Tooltip Component
- Account Model (small)
- Manufacturer Model (small)
- Permission Model (small)
- Session Model (small)
- Organization Model (small)
- Third-Party Model (small)
- Verification Model (small)
- Package Manifest (4)
- pnpm Workspace Config
- Auth Proxy
- CLAUDE.md Root Instructions
- actions.ts
- Architecture Doc (secondary)
- ESLint Config
- Package Manifest (6)
- Next.js Config
- Package Manifest (7)
- Package Manifest (8)
- Package Manifest (9)
- PostCSS Config
- Auth Client
- File Icon Asset
- Globe Icon Asset
- Next.js Logo Asset
- Vercel Logo Asset
- Window Icon Asset
- StockTransferDelegate
- StockTransferLineDelegate
- WarehouseDelegate
- service.ts
- Makhzan — Architecture
- schema.ts
- Prisma__StockTransferClient
- Prisma__WarehouseClient
- Prisma__StockMovementClient
- Prisma__StockLevelClient
- Prisma__StockTransferLineClient
- README.md
- CLAUDE.md
- CLAUDE.md (project root instructions)
- Cookie-based i18n instead of next-intl
- Core dependency rule (app → modules → service → prisma)
- Dolibarr (reference ERP system)
- enforce(user, resource:action) helper
- i18n & RTL (shadcn on Base UI, logical Tailwind properties)
- lib/prisma (Prisma client access)
- Makhzan (self-hosted ERP)
- Modular monolith, feature-first architecture
- modules/ directory (self-contained business domains)
- Money, currency & countries (lib/currencies.ts, lib/countries.ts, lib/format.ts)
- Module nav registry (lib/navigation.ts)
- Navigation shell (topbar + contextual sidebar)
- Next.js 16 middleware renamed to proxy.ts
- Makhzan Architecture (docs/architecture.md)
- Pagination strategy (offset default, keyset for large tables)
- Prisma 7 driver-adapter architecture (@prisma/adapter-pg)
- Products module (catalog-only, goods-only, spare-parts)
- proxy.ts (optimistic auth + role gate)
- RBAC model (User → Role → Permission)
- Prisma schema split per module
- Server Actions vs Route Handlers vs direct queries
- service.ts (single authoritative entry point to data layer)
- Zod schema.ts shared client/server validation
- README.md (Next.js bootstrap)
- queries.ts
- browser.ts
- useDict
- product-stock-summary.tsx
- third-party-form.tsx
- class.ts
- clsx
- CreditBalance.ts
- CreditEntry.ts
- SalaryPayment.ts
- ExpenseCategory.ts
- actions.ts
- browser.ts
- service.ts
- AccountTransactionDelegate
- AccountTransferDelegate
- BankAccountDelegate
- CreditBalanceDelegate
- CreditEntryDelegate
- ExpenseDelegate
- ExpenseCategoryDelegate
- LoanDelegate
- SalaryPaymentDelegate
- queries.ts
- createExpense
- Prisma__BankAccountClient
- fieldErrors
- Prisma__AccountTransactionClient
- Prisma__AccountTransferClient
- Prisma__ExpenseClient
- createAccount
- Prisma__LoanClient
- Prisma__CreditBalanceClient
- Prisma__CreditEntryClient
- Prisma__ExpenseCategoryClient
- Prisma__SalaryPaymentClient
- account-form.tsx
- columns.tsx
- button.tsx
- navigation.ts
- AdvanceRepaymentDelegate
- EmployeeDelegate
- PayslipDelegate
- SalaryAdvanceDelegate
- Prisma__EmployeeClient
- seed-products.ts
- Prisma__AdvanceRepaymentClient
- Prisma__PayslipClient
- Prisma__SalaryAdvanceClient
- serialize.ts
- BankError

## God Nodes (most connected - your core abstractions)
1. `cn()` - 140 edges
2. `enforce()` - 111 edges
3. `getLocale()` - 94 edges
4. `getDictionary()` - 93 edges
5. `useDict()` - 80 edges
6. `getCurrentUser` - 74 edges
7. `buttonVariants` - 68 edges
8. `can()` - 55 edges
9. `PrismaClient` - 42 edges
10. `Button()` - 40 edges

## Surprising Connections (you probably didn't know these)
- `updateCategory()` --calls--> `enforce()`  [EXTRACTED]
  modules/products/service.ts → lib/rbac/enforce.ts
- `Field()` --calls--> `cn()`  [EXTRACTED]
  modules/organization/components/organization-form.tsx → lib/utils.ts
- `Field()` --calls--> `cn()`  [EXTRACTED]
  modules/products/components/product-form.tsx → lib/utils.ts
- `Field()` --calls--> `cn()`  [EXTRACTED]
  modules/third-parties/components/third-party-form.tsx → lib/utils.ts
- `EditAccountPage()` --calls--> `getDictionary()`  [EXTRACTED]
  app/(app)/banking/[id]/edit/page.tsx → lib/i18n/dictionaries.ts

## Import Cycles
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/SalaryAdvance.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/commonInputTypes.ts -> lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/commonInputTypes.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/Account.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/AccountTransaction.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/AccountTransfer.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/AdvanceRepayment.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/BankAccount.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/CreditBalance.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/CreditEntry.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/Employee.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/Expense.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/ExpenseCategory.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/Loan.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/Manufacturer.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/Organization.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/Payslip.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/Permission.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/Product.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/ProductCategory.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/ProductCategoryOnProduct.ts -> lib/generated/prisma/internal/prismaNamespace.ts`

## Hyperedges (group relationships)
- **Layering discipline pipeline (app → modules → service → prisma)** — docs_architecture_app_dir, docs_architecture_modules_dir, docs_architecture_service_ts, docs_architecture_lib_prisma [EXTRACTED 0.90]
- **RBAC enforcement layers (proxy, service, nav registry, enforce helper)** — docs_architecture_proxy_ts, docs_architecture_service_ts, docs_architecture_nav_registry, docs_architecture_enforce_helper [EXTRACTED 0.90]

## Communities (189 total, 110 thin omitted)

### Community 0 - "Prisma Client Namespace"
Cohesion: 0.01
Nodes (180): AccountScalarFieldEnum, AccountTransactionScalarFieldEnum, AccountTransferScalarFieldEnum, AdvanceRepaymentScalarFieldEnum, Args, At, AtLeast, AtLoose (+172 more)

### Community 1 - "Product Model (Prisma)"
Cohesion: 0.01
Nodes (138): AggregateProduct, EnumProductStatusFieldUpdateOperationsInput, EnumProductUnitFieldUpdateOperationsInput, GetProductAggregateType, GetProductGroupByPayload, NullableEnumAreaUnitFieldUpdateOperationsInput, NullableEnumBoxTypeFieldUpdateOperationsInput, NullableEnumLengthUnitFieldUpdateOperationsInput (+130 more)

### Community 2 - "Product Category Model (Prisma)"
Cohesion: 0.02
Nodes (101): AggregateProductCategory, GetProductCategoryAggregateType, GetProductCategoryGroupByPayload, ProductCategory$childrenArgs, ProductCategory$parentArgs, ProductCategory$productsArgs, ProductCategoryAggregateArgs, ProductCategoryCountAggregateInputType (+93 more)

### Community 3 - "User Model (Prisma)"
Cohesion: 0.02
Nodes (107): AggregateUser, BoolFieldUpdateOperationsInput, DateTimeFieldUpdateOperationsInput, GetUserAggregateType, GetUserGroupByPayload, NullableStringFieldUpdateOperationsInput, StringFieldUpdateOperationsInput, User$accountsArgs (+99 more)

### Community 4 - "Product-Category Join Model (Prisma)"
Cohesion: 0.02
Nodes (89): AggregateProductCategoryOnProduct, GetProductCategoryOnProductAggregateType, GetProductCategoryOnProductGroupByPayload, ProductCategoryOnProductAggregateArgs, ProductCategoryOnProductCountAggregateInputType, ProductCategoryOnProductCountAggregateOutputType, ProductCategoryOnProductCountArgs, ProductCategoryOnProductCountOrderByAggregateInput (+81 more)

### Community 5 - "Role-Permission Model (Prisma)"
Cohesion: 0.02
Nodes (89): AggregateRolePermission, GetRolePermissionAggregateType, GetRolePermissionGroupByPayload, RolePermissionAggregateArgs, RolePermissionCountAggregateInputType, RolePermissionCountAggregateOutputType, RolePermissionCountArgs, RolePermissionCountOrderByAggregateInput (+81 more)

### Community 6 - "User-Role Model (Prisma)"
Cohesion: 0.02
Nodes (89): AggregateUserRole, GetUserRoleAggregateType, GetUserRoleGroupByPayload, UserRoleAggregateArgs, UserRoleCountAggregateInputType, UserRoleCountAggregateOutputType, UserRoleCountArgs, UserRoleCountOrderByAggregateInput (+81 more)

### Community 7 - "Role Model (Prisma)"
Cohesion: 0.02
Nodes (81): AggregateRole, GetRoleAggregateType, GetRoleGroupByPayload, Role$permissionsArgs, Role$usersArgs, RoleAggregateArgs, RoleCountAggregateInputType, RoleCountAggregateOutputType (+73 more)

### Community 8 - "Prisma Common Input Types"
Cohesion: 0.02
Nodes (127): BoolFilter, BoolWithAggregatesFilter, DateTimeFilter, DateTimeNullableFilter, DateTimeNullableWithAggregatesFilter, DateTimeWithAggregatesFilter, DecimalFilter, DecimalNullableFilter (+119 more)

### Community 9 - "Account Model (Prisma)"
Cohesion: 0.03
Nodes (74): AccountAggregateArgs, AccountCountAggregateInputType, AccountCountAggregateOutputType, AccountCountArgs, AccountCountOrderByAggregateInput, AccountCreateArgs, AccountCreateInput, AccountCreateManyAndReturnArgs (+66 more)

### Community 10 - "Session Model (Prisma)"
Cohesion: 0.03
Nodes (73): AggregateSession, GetSessionAggregateType, GetSessionGroupByPayload, SessionAggregateArgs, SessionCountAggregateInputType, SessionCountAggregateOutputType, SessionCountArgs, SessionCountOrderByAggregateInput (+65 more)

### Community 11 - "Manufacturer Model (Prisma)"
Cohesion: 0.03
Nodes (70): AggregateManufacturer, GetManufacturerAggregateType, GetManufacturerGroupByPayload, Manufacturer$productsArgs, ManufacturerAggregateArgs, ManufacturerCountAggregateInputType, ManufacturerCountAggregateOutputType, ManufacturerCountArgs (+62 more)

### Community 12 - "Permission Model (Prisma)"
Cohesion: 0.03
Nodes (70): AggregatePermission, GetPermissionAggregateType, GetPermissionGroupByPayload, Permission$rolesArgs, PermissionAggregateArgs, PermissionCountAggregateInputType, PermissionCountAggregateOutputType, PermissionCountArgs (+62 more)

### Community 13 - "Products Config & Currency Data"
Cohesion: 0.05
Nodes (50): CellContext, Column, Badge(), badgeVariants, DecimalLike, formatMoney(), Role, ThirdParty (+42 more)

### Community 14 - "Third-Party Model (Prisma)"
Cohesion: 0.02
Nodes (106): AggregateThirdParty, EnumThirdPartyKindFieldUpdateOperationsInput, EnumThirdPartyStatusFieldUpdateOperationsInput, GetThirdPartyAggregateType, GetThirdPartyGroupByPayload, ThirdParty$bankTransactionsArgs, ThirdParty$creditBalancesArgs, ThirdParty$creditEntriesArgs (+98 more)

### Community 15 - "Organization Model (Prisma)"
Cohesion: 0.04
Nodes (52): AggregateOrganization, GetOrganizationAggregateType, GetOrganizationGroupByPayload, OrganizationAggregateArgs, OrganizationCountAggregateInputType, OrganizationCountAggregateOutputType, OrganizationCountArgs, OrganizationCountOrderByAggregateInput (+44 more)

### Community 16 - "Verification Model (Prisma)"
Cohesion: 0.04
Nodes (52): AggregateVerification, GetVerificationAggregateType, GetVerificationGroupByPayload, VerificationAggregateArgs, VerificationCountAggregateInputType, VerificationCountAggregateOutputType, VerificationCountArgs, VerificationCountOrderByAggregateInput (+44 more)

### Community 17 - "Users Module (Schema/Actions/Service)"
Cohesion: 0.14
Nodes (22): assignRoleAction(), createUserAction(), fieldErrors(), toggleUserDisabledAction(), updateUserAction(), UserFormState, writeErrorState(), createUserFormToRaw() (+14 more)

### Community 18 - "Generic Module Service Layer"
Cohesion: 0.11
Nodes (29): archiveThirdPartyAction(), createThirdPartyAction(), fieldErrors(), FORBIDDEN_STATE, restoreThirdPartyAction(), ThirdPartyFormState, updateThirdPartyAction(), ThirdPartyRowActions() (+21 more)

### Community 19 - "Navigation Config"
Cohesion: 0.09
Nodes (35): AppLayout(), Sidebar(), Topbar(), ThemeToggle(), activeModuleId(), activePageHref(), groupPages(), LocalizedLabel (+27 more)

### Community 20 - "Page Access & Queries"
Cohesion: 0.11
Nodes (57): CreditPage(), EmployeesPage(), ExpenseCategoriesPage(), ExpensesPage(), LoansPage(), BankingPage(), TransfersPage(), DashboardPage() (+49 more)

### Community 21 - "UI Dropdown Menu Components"
Cohesion: 0.14
Nodes (27): TabLink(), TabLink(), TabLink(), UserMenu(), CardAction(), CardFooter(), DropdownMenu(), DropdownMenuCheckboxItem() (+19 more)

### Community 22 - "TypeScript Config"
Cohesion: 0.06
Nodes (30): ./*, dom, dom.iterable, esnext, **/*.mts, .next/dev/types/**/*.ts, next-env.d.ts, .next/types/**/*.ts (+22 more)

### Community 23 - "Module Actions/Service/Schema"
Cohesion: 0.11
Nodes (24): ExpenseDetailPage(), STATUS_VARIANT, EditAccountPage(), AccountDetailPage(), LoanDetailPage(), NewLoanPage(), PayslipDetailPage(), STATUS_VARIANT (+16 more)

### Community 25 - "Localized Pages & Queries"
Cohesion: 0.02
Nodes (115): AggregateStockTransfer, GetStockTransferAggregateType, GetStockTransferGroupByPayload, StockTransfer$linesArgs, StockTransfer$movementsArgs, StockTransferAggregateArgs, StockTransferCountAggregateInputType, StockTransferCountAggregateOutputType (+107 more)

### Community 26 - "Data Table Pagination Utilities"
Cohesion: 0.27
Nodes (8): DataTablePagination(), pageItems(), PaginationLabels, DataTableSearch(), SortableHeader(), ParamUpdates, useTableUrl(), SortDir

### Community 27 - "Package Manifest"
Cohesion: 0.09
Nodes (23): dotenv, eslint, eslint-config-next, devDependencies, dotenv, eslint, eslint-config-next, prisma (+15 more)

### Community 28 - "Prisma Client Classes"
Cohesion: 0.04
Nodes (4): config, LogOptions, PrismaClient, PrismaClientConstructor

### Community 29 - "Service Queries & Schema"
Cohesion: 0.13
Nodes (15): geistMono, geistSans, metadata, notoSansArabic, RootLayout(), I18nProvider(), Toaster(), setLocale() (+7 more)

### Community 30 - "Shared Components"
Cohesion: 0.09
Nodes (21): aliases, components, hooks, lib, ui, utils, iconLibrary, menuAccent (+13 more)

### Community 31 - "Prisma Browser Namespace"
Cohesion: 0.05
Nodes (38): AccountScalarFieldEnum, AccountTransactionScalarFieldEnum, AccountTransferScalarFieldEnum, AdvanceRepaymentScalarFieldEnum, BankAccountScalarFieldEnum, CreditBalanceScalarFieldEnum, CreditEntryScalarFieldEnum, EmployeeScalarFieldEnum (+30 more)

### Community 32 - "Package Manifest (2)"
Cohesion: 0.10
Nodes (21): @base-ui/react, better-auth, class-variance-authority, next, dependencies, @base-ui/react, better-auth, class-variance-authority (+13 more)

### Community 33 - "i18n & Organization Form UI"
Cohesion: 0.02
Nodes (111): AggregateStockMovement, EnumStockMovementTypeFieldUpdateOperationsInput, GetStockMovementAggregateType, GetStockMovementGroupByPayload, StockMovement$transferArgs, StockMovementAggregateArgs, StockMovementAvgAggregateInputType, StockMovementAvgAggregateOutputType (+103 more)

### Community 34 - "Role/User Form UI"
Cohesion: 0.02
Nodes (104): AggregateWarehouse, EnumWarehouseStatusFieldUpdateOperationsInput, GetWarehouseAggregateType, GetWarehouseGroupByPayload, Warehouse$movementsArgs, Warehouse$stockLevelsArgs, Warehouse$transfersFromArgs, Warehouse$transfersToArgs (+96 more)

### Community 35 - "Product Schema & Form"
Cohesion: 0.02
Nodes (112): AggregateEmployee, Employee$advancesArgs, Employee$payslipsArgs, Employee$repaymentsArgs, Employee$userArgs, EmployeeAggregateArgs, EmployeeAvgAggregateInputType, EmployeeAvgAggregateOutputType (+104 more)

### Community 36 - "Page Cards & Language Toggle"
Cohesion: 0.12
Nodes (22): NewAccountPage(), ProductCategoriesPage(), EditThirdPartyPage(), NewThirdPartyPage(), Card(), CardContent(), CardDescription(), CardHeader() (+14 more)

### Community 51 - "Service & Actions Utilities"
Cohesion: 0.19
Nodes (17): createRoleAction(), deleteRoleAction(), fieldErrors(), RoleFormState, updateRoleAction(), writeErrorState(), roleFormToRaw(), RoleInput (+9 more)

### Community 52 - "Product Detail Page"
Cohesion: 0.10
Nodes (21): BY_CODE, CURRENCIES, Currency, CURRENCY_CODES, CurrencyCode, getCurrency(), Action, CategoryOption (+13 more)

### Community 53 - "Prisma Browser Client"
Cohesion: 0.02
Nodes (95): AggregateStockLevel, GetStockLevelAggregateType, GetStockLevelGroupByPayload, StockLevelAggregateArgs, StockLevelAvgAggregateInputType, StockLevelAvgAggregateOutputType, StockLevelAvgOrderByAggregateInput, StockLevelCountAggregateInputType (+87 more)

### Community 54 - "Module Schema/Actions/Service"
Cohesion: 0.19
Nodes (13): ForbiddenError, PermissionKey, fieldErrors(), OrganizationFormState, updateOrganizationAction(), getOrganizationProfile(), organizationFormToRaw(), OrganizationInput (+5 more)

### Community 55 - "Users Page & Queries"
Cohesion: 0.01
Nodes (159): AggregateBankAccount, BankAccount$advanceRepaymentsArgs, BankAccount$advancesArgs, BankAccount$expensesArgs, BankAccount$loansArgs, BankAccount$salaryPaymentsArgs, BankAccount$transactionsArgs, BankAccount$transfersFromArgs (+151 more)

### Community 56 - "Prisma Client"
Cohesion: 0.06
Nodes (34): Account, AccountTransaction, AccountTransfer, AdvanceRepayment, BankAccount, CreditBalance, CreditEntry, Employee (+26 more)

### Community 57 - "Prisma Enums"
Cohesion: 0.09
Nodes (21): AccountTxnType, AreaUnit, BankAccountStatus, BankAccountType, CreditDirection, CreditEntryType, Currency, EmployeeStatus (+13 more)

### Community 58 - "Product Category Row Actions"
Cohesion: 0.02
Nodes (94): AggregateStockTransferLine, GetStockTransferLineAggregateType, GetStockTransferLineGroupByPayload, StockTransferLineAggregateArgs, StockTransferLineAvgAggregateInputType, StockTransferLineAvgAggregateOutputType, StockTransferLineAvgOrderByAggregateInput, StockTransferLineCountAggregateInputType (+86 more)

### Community 59 - "RBAC Schema & Seed"
Cohesion: 0.08
Nodes (43): adjustStockAction(), archiveWarehouseAction(), createWarehouseAction(), fieldErrors(), FORBIDDEN_STATE, isUniqueViolation(), receiveStockAction(), restoreWarehouseAction() (+35 more)

### Community 60 - "Package Manifest (3)"
Cohesion: 0.22
Nodes (9): scripts, build, db:generate, db:migrate, db:seed, db:seed:rbac, dev, lint (+1 more)

### Community 61 - "Third-Parties Seed Data"
Cohesion: 0.17
Nodes (6): PrismaClient, PERMISSION_KEYS, PERMISSIONS, CITIES, COMPANIES, INDIVIDUALS

### Community 62 - "Products Seed Data"
Cohesion: 0.07
Nodes (52): offset(), enforce(), archiveEmployeeAction(), deleteExpenseAction(), restoreEmployeeAction(), ACCOUNT_SORTABLE, AccountStatusFilter, ADVANCE_SORTABLE (+44 more)

### Community 63 - "Prisma Route & Auth"
Cohesion: 0.33
Nodes (4): { GET, POST }, auth, adapter, globalForPrisma

### Community 80 - "Package Manifest (4)"
Cohesion: 0.50
Nodes (3): name, private, version

### Community 84 - "actions.ts"
Cohesion: 0.07
Nodes (52): EditProductPage(), NewProductPage(), BoxType, ProductNature, createCategoryAction(), createManufacturerAction(), createProductAction(), fieldErrors() (+44 more)

### Community 103 - "service.ts"
Cohesion: 0.02
Nodes (127): AccountTransaction$counterpartyArgs, AccountTransaction$creditSettlementsArgs, AccountTransaction$transferArgs, AccountTransactionAggregateArgs, AccountTransactionAvgAggregateInputType, AccountTransactionAvgAggregateOutputType, AccountTransactionAvgOrderByAggregateInput, AccountTransactionCountAggregateInputType (+119 more)

### Community 104 - "Makhzan — Architecture"
Cohesion: 0.12
Nodes (15): 10. SDLC & quality conventions, 11. Products module — decisions (implemented), 12. Money, currency & countries (implemented), 13. Banking module — decisions (implemented), 14. Open / upcoming decisions, 1. What Makhzan is, 2. Platform notes (important, non-standard), 3. Architecture philosophy: modular monolith, feature-first (+7 more)

### Community 105 - "schema.ts"
Cohesion: 0.30
Nodes (21): Dialog(), DialogClose(), DialogContent(), DialogDescription(), DialogFooter(), DialogHeader(), DialogTitle(), DialogTrigger() (+13 more)

### Community 111 - "README.md"
Cohesion: 0.50
Nodes (3): Deploy on Vercel, Getting Started, Learn More

### Community 138 - "queries.ts"
Cohesion: 0.09
Nodes (35): EditWarehousePage(), MovementsTab(), StockTab(), MovementsPage(), TYPES, NewTransferPage(), decimalToString(), formatNumber() (+27 more)

### Community 139 - "browser.ts"
Cohesion: 0.02
Nodes (96): AggregateExpense, EnumExpenseStatusFieldUpdateOperationsInput, Expense$accountArgs, ExpenseAggregateArgs, ExpenseAvgAggregateInputType, ExpenseAvgAggregateOutputType, ExpenseAvgOrderByAggregateInput, ExpenseCountAggregateInputType (+88 more)

### Community 140 - "useDict"
Cohesion: 0.02
Nodes (109): AccountTransfer$transactionsArgs, AccountTransferAggregateArgs, AccountTransferAvgAggregateInputType, AccountTransferAvgAggregateOutputType, AccountTransferAvgOrderByAggregateInput, AccountTransferCountAggregateInputType, AccountTransferCountAggregateOutputType, AccountTransferCountArgs (+101 more)

### Community 141 - "product-stock-summary.tsx"
Cohesion: 0.39
Nodes (6): Tooltip(), TooltipContent(), TooltipProvider(), TooltipTrigger(), ProductStockSummary(), StockBreakdownRow

### Community 142 - "third-party-form.tsx"
Cohesion: 0.02
Nodes (96): AggregatePayslip, EnumPayslipStatusFieldUpdateOperationsInput, GetPayslipAggregateType, GetPayslipGroupByPayload, Payslip$paymentsArgs, PayslipAggregateArgs, PayslipAvgAggregateInputType, PayslipAvgAggregateOutputType (+88 more)

### Community 143 - "class.ts"
Cohesion: 0.02
Nodes (96): AggregateLoan, EnumLoanStatusFieldUpdateOperationsInput, GetLoanAggregateType, GetLoanGroupByPayload, Loan$accountArgs, LoanAggregateArgs, LoanAvgAggregateInputType, LoanAvgAggregateOutputType (+88 more)

### Community 145 - "CreditBalance.ts"
Cohesion: 0.02
Nodes (81): AggregateCreditBalance, CreditBalanceAggregateArgs, CreditBalanceAvgAggregateInputType, CreditBalanceAvgAggregateOutputType, CreditBalanceAvgOrderByAggregateInput, CreditBalanceCountAggregateInputType, CreditBalanceCountAggregateOutputType, CreditBalanceCountArgs (+73 more)

### Community 146 - "CreditEntry.ts"
Cohesion: 0.02
Nodes (96): AggregateCreditEntry, CreditEntry$cashTxnArgs, CreditEntryAggregateArgs, CreditEntryAvgAggregateInputType, CreditEntryAvgAggregateOutputType, CreditEntryAvgOrderByAggregateInput, CreditEntryCountAggregateInputType, CreditEntryCountAggregateOutputType (+88 more)

### Community 147 - "SalaryPayment.ts"
Cohesion: 0.02
Nodes (95): AggregateSalaryPayment, GetSalaryPaymentAggregateType, GetSalaryPaymentGroupByPayload, SalaryPayment$accountArgs, SalaryPaymentAggregateArgs, SalaryPaymentAvgAggregateInputType, SalaryPaymentAvgAggregateOutputType, SalaryPaymentAvgOrderByAggregateInput (+87 more)

### Community 148 - "ExpenseCategory.ts"
Cohesion: 0.03
Nodes (70): AggregateExpenseCategory, ExpenseCategory$expensesArgs, ExpenseCategoryAggregateArgs, ExpenseCategoryCountAggregateInputType, ExpenseCategoryCountAggregateOutputType, ExpenseCategoryCountArgs, ExpenseCategoryCountOrderByAggregateInput, ExpenseCategoryCountOutputType (+62 more)

### Community 149 - "actions.ts"
Cohesion: 0.06
Nodes (31): accountType, AdvanceInput, advanceInputSchema, AdvanceRepaymentInput, BankAccountInput, bankAccountInputSchema, currency, direction (+23 more)

### Community 150 - "browser.ts"
Cohesion: 0.06
Nodes (33): Account, AccountTransaction, AccountTransfer, AdvanceRepayment, BankAccount, CreditBalance, CreditEntry, Employee (+25 more)

### Community 151 - "service.ts"
Cohesion: 0.02
Nodes (94): AdvanceRepaymentAggregateArgs, AdvanceRepaymentAvgAggregateInputType, AdvanceRepaymentAvgAggregateOutputType, AdvanceRepaymentAvgOrderByAggregateInput, AdvanceRepaymentCountAggregateInputType, AdvanceRepaymentCountAggregateOutputType, AdvanceRepaymentCountArgs, AdvanceRepaymentCountOrderByAggregateInput (+86 more)

### Community 161 - "queries.ts"
Cohesion: 0.02
Nodes (94): AggregateSalaryAdvance, GetSalaryAdvanceAggregateType, GetSalaryAdvanceGroupByPayload, SalaryAdvanceAggregateArgs, SalaryAdvanceAvgAggregateInputType, SalaryAdvanceAvgAggregateOutputType, SalaryAdvanceAvgOrderByAggregateInput, SalaryAdvanceCountAggregateInputType (+86 more)

### Community 162 - "createExpense"
Cohesion: 0.11
Nodes (16): Checkbox(), RadioGroup(), RadioGroupItem(), Textarea(), Action, GROUPS, RoleInitial, Action (+8 more)

### Community 164 - "fieldErrors"
Cohesion: 0.10
Nodes (52): createAccountAction(), createAdvanceAction(), createAdvanceRepaymentAction(), createEmployeeAction(), createExpenseAction(), createExpenseCategoryAction(), createLoanAction(), createPayslipAction() (+44 more)

### Community 168 - "createAccount"
Cohesion: 0.15
Nodes (17): EditEmployeePage(), EmployeeDetailPage(), NewEmployeePage(), PayslipsPage(), advanceColumns, EmployeeForm(), header(), payslipColumns() (+9 more)

### Community 174 - "account-form.tsx"
Cohesion: 0.17
Nodes (8): CurrencySelect(), FormState, Action, TYPES, Action, UserOption, CounterpartyOption, LoanForm()

### Community 175 - "columns.tsx"
Cohesion: 0.17
Nodes (11): useI18n(), CountryOption, CountrySelect(), CountrySelectProps, countryOptions(), ExpenseDialog(), Action, Field() (+3 more)

### Community 176 - "button.tsx"
Cohesion: 0.10
Nodes (26): AppError(), LoginPage(), LanguageToggle(), I18nContext, I18nContextValue, useDict(), ChangePasswordForm(), Button() (+18 more)

### Community 177 - "navigation.ts"
Cohesion: 0.31
Nodes (8): ListParams, getRoleById(), getUserById(), getUsers(), getRole(), getUser(), listAssignableRoles(), listUsers()

### Community 183 - "seed-products.ts"
Cohesion: 0.29
Nodes (7): CARS, CATEGORIES, main(), MANUFACTURERS, pad(), Row, ROWS

### Community 187 - "serialize.ts"
Cohesion: 0.40
Nodes (5): archiveAccountAction(), restoreAccountAction(), AccountRowActions(), archiveAccount(), restoreAccount()

## Knowledge Gaps
- **3708 isolated node(s):** `STATUS_VARIANT`, `STATUS_VARIANT`, `TYPES`, `{ GET, POST }`, `geistSans` (+3703 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **110 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `ExpenseDelegate` connect `ExpenseDelegate` to `browser.ts`?**
  _High betweenness centrality (0.022) - this node is a cross-community bridge._
- **Why does `ExpenseCategoryDelegate` connect `ExpenseCategoryDelegate` to `ExpenseCategory.ts`?**
  _High betweenness centrality (0.022) - this node is a cross-community bridge._
- **Why does `cn()` connect `UI Dropdown Menu Components` to `queries.ts`, `Products Config & Currency Data`, `product-stock-summary.tsx`, `Generic Module Service Layer`, `Navigation Config`, `Page Access & Queries`, `Module Actions/Service/Schema`, `Data Table Pagination Utilities`, `createExpense`, `Page Cards & Language Toggle`, `createAccount`, `account-form.tsx`, `columns.tsx`, `button.tsx`, `Product Detail Page`, `RBAC Schema & Seed`, `serialize.ts`, `actions.ts`, `schema.ts`?**
  _High betweenness centrality (0.020) - this node is a cross-community bridge._
- **What connects `STATUS_VARIANT`, `STATUS_VARIANT`, `TYPES` to the rest of the system?**
  _3714 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Prisma Client Namespace` be split into smaller, more focused modules?**
  _Cohesion score 0.011049723756906077 - nodes in this community are weakly interconnected._
- **Should `Product Model (Prisma)` be split into smaller, more focused modules?**
  _Cohesion score 0.014388489208633094 - nodes in this community are weakly interconnected._
- **Should `Product Category Model (Prisma)` be split into smaller, more focused modules?**
  _Cohesion score 0.0196078431372549 - nodes in this community are weakly interconnected._