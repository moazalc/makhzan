# Graph Report - makhzan  (2026-07-16)

## Corpus Check
- 287 files · ~360,113 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 6567 nodes · 9964 edges · 224 communities (96 shown, 128 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS · INFERRED: 10 edges (avg confidence: 0.8)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `60df94bb`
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
- page.tsx
- DeliveryDelegate
- DeliveryLineDelegate
- InvoiceDelegate
- InvoiceLineDelegate
- OrderDelegate
- OrderLineDelegate
- PaymentAllocationDelegate
- Prisma__InvoiceClient
- Prisma__OrderClient
- class.ts
- Prisma__DeliveryClient
- Prisma__PaymentAllocationClient
- Prisma__DeliveryLineClient
- Prisma__InvoiceLineClient
- Prisma__OrderLineClient
- serialize.ts
- queries.ts
- config.ts
- queries.ts
- formatMoney
- queries.ts
- page.tsx
- enforce.ts
- product-stock-summary.tsx
- types.ts
- account-credit-columns.tsx
- expense-columns.tsx
- loan-columns.tsx
- transaction-columns.tsx
- order-builder.tsx
- order-columns.tsx
- columns.tsx
- transfer-columns.tsx
- page.tsx

## God Nodes (most connected - your core abstractions)
1. `cn()` - 152 edges
2. `enforce()` - 131 edges
3. `getLocale()` - 106 edges
4. `getDictionary()` - 105 edges
5. `useDict()` - 90 edges
6. `getCurrentUser` - 86 edges
7. `buttonVariants` - 78 edges
8. `can()` - 61 edges
9. `PrismaClient` - 49 edges
10. `Button()` - 45 edges

## Surprising Connections (you probably didn't know these)
- `TabLink()` --calls--> `cn()`  [EXTRACTED]
  app/(app)/banking/[id]/page.tsx → lib/utils.ts
- `TabLink()` --calls--> `cn()`  [EXTRACTED]
  app/(app)/banking/employees/[id]/page.tsx → lib/utils.ts
- `TabLink()` --calls--> `cn()`  [EXTRACTED]
  app/(app)/products/warehouses/[id]/page.tsx → lib/utils.ts
- `LoginPage()` --calls--> `useDict()`  [EXTRACTED]
  app/(auth)/login/page.tsx → components/providers/i18n-provider.tsx
- `DropdownMenuSubTrigger()` --calls--> `cn()`  [EXTRACTED]
  components/ui/dropdown-menu.tsx → lib/utils.ts

## Import Cycles
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/RolePermission.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/Role.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/Manufacturer.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/OrderLine.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/ProductCategory.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/ExpenseCategory.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/Delivery.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/Warehouse.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/Account.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/StockMovement.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/Order.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/Loan.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/User.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/ProductCategoryOnProduct.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/CreditBalance.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/Session.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/Employee.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/StockTransfer.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/StockLevel.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/AccountTransaction.ts -> lib/generated/prisma/internal/prismaNamespace.ts`

## Hyperedges (group relationships)
- **Layering discipline pipeline (app → modules → service → prisma)** — docs_architecture_app_dir, docs_architecture_modules_dir, docs_architecture_service_ts, docs_architecture_lib_prisma [EXTRACTED 0.90]
- **RBAC enforcement layers (proxy, service, nav registry, enforce helper)** — docs_architecture_proxy_ts, docs_architecture_service_ts, docs_architecture_nav_registry, docs_architecture_enforce_helper [EXTRACTED 0.90]

## Communities (224 total, 128 thin omitted)

### Community 0 - "Prisma Client Namespace"
Cohesion: 0.01
Nodes (195): AccountScalarFieldEnum, AccountTransactionScalarFieldEnum, AccountTransferScalarFieldEnum, AdvanceRepaymentScalarFieldEnum, Args, At, AtLeast, AtLoose (+187 more)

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
Cohesion: 0.01
Nodes (143): BoolFilter, BoolWithAggregatesFilter, DateTimeFilter, DateTimeNullableFilter, DateTimeNullableWithAggregatesFilter, DateTimeWithAggregatesFilter, DecimalFilter, DecimalNullableFilter (+135 more)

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
Cohesion: 0.10
Nodes (17): Column, ar, en, advanceColumns, categoryColumns, CategoryRow, salaryPaymentColumns, AdvanceRow (+9 more)

### Community 14 - "Third-Party Model (Prisma)"
Cohesion: 0.02
Nodes (128): AggregateThirdParty, EnumThirdPartyKindFieldUpdateOperationsInput, EnumThirdPartyStatusFieldUpdateOperationsInput, GetThirdPartyAggregateType, GetThirdPartyGroupByPayload, ThirdParty$bankTransactionsArgs, ThirdParty$creditBalancesArgs, ThirdParty$creditEntriesArgs (+120 more)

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
Cohesion: 0.07
Nodes (44): AppLayout(), geistMono, geistSans, metadata, notoSansArabic, Sidebar(), Topbar(), I18nProvider() (+36 more)

### Community 20 - "Page Access & Queries"
Cohesion: 0.15
Nodes (33): EmployeesPage(), ExpenseCategoriesPage(), ExpensesPage(), LoansPage(), BankingPage(), TransfersPage(), OrdersPage(), ProductsPage() (+25 more)

### Community 21 - "UI Dropdown Menu Components"
Cohesion: 0.21
Nodes (13): DropdownMenu(), DropdownMenuCheckboxItem(), DropdownMenuContent(), DropdownMenuItem(), DropdownMenuLabel(), DropdownMenuRadioItem(), DropdownMenuSeparator(), DropdownMenuShortcut() (+5 more)

### Community 22 - "TypeScript Config"
Cohesion: 0.06
Nodes (30): ./*, dom, dom.iterable, esnext, **/*.mts, .next/dev/types/**/*.ts, next-env.d.ts, .next/types/**/*.ts (+22 more)

### Community 23 - "Module Actions/Service/Schema"
Cohesion: 0.13
Nodes (21): EmployeeDetailPage(), TabLink(), ExpenseDetailPage(), STATUS_VARIANT, LoanDetailPage(), NewLoanPage(), PayslipDetailPage(), STATUS_VARIANT (+13 more)

### Community 25 - "Localized Pages & Queries"
Cohesion: 0.02
Nodes (115): AggregateStockTransfer, GetStockTransferAggregateType, GetStockTransferGroupByPayload, StockTransfer$linesArgs, StockTransfer$movementsArgs, StockTransferAggregateArgs, StockTransferCountAggregateInputType, StockTransferCountAggregateOutputType (+107 more)

### Community 26 - "Data Table Pagination Utilities"
Cohesion: 0.16
Nodes (16): DataTableProps, DataTablePagination(), pageItems(), PaginationLabels, DataTableSearch(), SortableHeader(), ParamUpdates, useTableUrl() (+8 more)

### Community 27 - "Package Manifest"
Cohesion: 0.09
Nodes (23): dotenv, eslint, eslint-config-next, devDependencies, dotenv, eslint, eslint-config-next, prisma (+15 more)

### Community 29 - "Service Queries & Schema"
Cohesion: 0.02
Nodes (129): AggregateInvoice, EnumInvoiceStatusFieldUpdateOperationsInput, GetInvoiceAggregateType, GetInvoiceGroupByPayload, Invoice$allocationsArgs, Invoice$deliveryArgs, Invoice$linesArgs, Invoice$orderArgs (+121 more)

### Community 30 - "Shared Components"
Cohesion: 0.09
Nodes (21): aliases, components, hooks, lib, ui, utils, iconLibrary, menuAccent (+13 more)

### Community 31 - "Prisma Browser Namespace"
Cohesion: 0.04
Nodes (45): AccountScalarFieldEnum, AccountTransactionScalarFieldEnum, AccountTransferScalarFieldEnum, AdvanceRepaymentScalarFieldEnum, BankAccountScalarFieldEnum, CreditBalanceScalarFieldEnum, CreditEntryScalarFieldEnum, DeliveryLineScalarFieldEnum (+37 more)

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
Nodes (23): DashboardPage(), ProductDetailPage(), ThirdPartyDetailPage(), UserMenu(), Card(), CardAction(), CardContent(), CardDescription() (+15 more)

### Community 51 - "Service & Actions Utilities"
Cohesion: 0.19
Nodes (17): createRoleAction(), deleteRoleAction(), fieldErrors(), RoleFormState, updateRoleAction(), writeErrorState(), roleFormToRaw(), RoleInput (+9 more)

### Community 52 - "Product Detail Page"
Cohesion: 0.12
Nodes (14): AREA_UNITS, BOX_TYPES, CategoryInput, LENGTH_UNITS, ManufacturerInput, MOUNT_POSITIONS, MOUNT_SIDES, numeric (+6 more)

### Community 53 - "Prisma Browser Client"
Cohesion: 0.02
Nodes (95): AggregateStockLevel, GetStockLevelAggregateType, GetStockLevelGroupByPayload, StockLevelAggregateArgs, StockLevelAvgAggregateInputType, StockLevelAvgAggregateOutputType, StockLevelAvgOrderByAggregateInput, StockLevelCountAggregateInputType (+87 more)

### Community 54 - "Module Schema/Actions/Service"
Cohesion: 0.24
Nodes (11): fieldErrors(), OrganizationFormState, updateOrganizationAction(), getOrganizationProfile(), organizationFormToRaw(), OrganizationInput, organizationInputSchema, text (+3 more)

### Community 55 - "Users Page & Queries"
Cohesion: 0.01
Nodes (159): AggregateBankAccount, BankAccount$advanceRepaymentsArgs, BankAccount$advancesArgs, BankAccount$expensesArgs, BankAccount$loansArgs, BankAccount$salaryPaymentsArgs, BankAccount$transactionsArgs, BankAccount$transfersFromArgs (+151 more)

### Community 56 - "Prisma Client"
Cohesion: 0.05
Nodes (43): Account, AccountTransaction, AccountTransfer, AdvanceRepayment, BankAccount, CreditBalance, CreditEntry, Delivery (+35 more)

### Community 57 - "Prisma Enums"
Cohesion: 0.09
Nodes (22): AccountTxnType, AreaUnit, BankAccountStatus, BankAccountType, CreditDirection, CreditEntryType, DeliveryStatus, EmployeeStatus (+14 more)

### Community 58 - "Product Category Row Actions"
Cohesion: 0.02
Nodes (94): AggregateStockTransferLine, GetStockTransferLineAggregateType, GetStockTransferLineGroupByPayload, StockTransferLineAggregateArgs, StockTransferLineAvgAggregateInputType, StockTransferLineAvgAggregateOutputType, StockTransferLineAvgOrderByAggregateInput, StockTransferLineCountAggregateInputType (+86 more)

### Community 59 - "RBAC Schema & Seed"
Cohesion: 0.09
Nodes (41): adjustStockAction(), createTransferAction(), createWarehouseAction(), fieldErrors(), FORBIDDEN_STATE, isUniqueViolation(), receiveStockAction(), updateWarehouseAction() (+33 more)

### Community 60 - "Package Manifest (3)"
Cohesion: 0.22
Nodes (9): scripts, build, db:generate, db:migrate, db:seed, db:seed:rbac, dev, lint (+1 more)

### Community 61 - "Third-Parties Seed Data"
Cohesion: 0.13
Nodes (11): PrismaClient, CARS, CATEGORIES, main(), MANUFACTURERS, pad(), Row, ROWS (+3 more)

### Community 62 - "Products Seed Data"
Cohesion: 0.07
Nodes (68): offset(), enforce(), ACCOUNT_SORTABLE, AccountStatusFilter, ADVANCE_SORTABLE, computeNextRef(), createAccount(), createAdvance() (+60 more)

### Community 63 - "Prisma Route & Auth"
Cohesion: 0.33
Nodes (4): { GET, POST }, auth, adapter, globalForPrisma

### Community 80 - "Package Manifest (4)"
Cohesion: 0.50
Nodes (3): name, private, version

### Community 84 - "actions.ts"
Cohesion: 0.17
Nodes (18): createCategoryAction(), createManufacturerAction(), createProductAction(), deleteCategoryAction(), deleteManufacturerAction(), fieldErrors(), FORBIDDEN_STATE, isUniqueViolation() (+10 more)

### Community 103 - "service.ts"
Cohesion: 0.01
Nodes (139): AccountTransaction$counterpartyArgs, AccountTransaction$creditSettlementsArgs, AccountTransaction$invoiceAllocationsArgs, AccountTransaction$transferArgs, AccountTransactionAggregateArgs, AccountTransactionAvgAggregateInputType, AccountTransactionAvgAggregateOutputType, AccountTransactionAvgOrderByAggregateInput (+131 more)

### Community 104 - "Makhzan — Architecture"
Cohesion: 0.12
Nodes (15): 10. SDLC & quality conventions, 11. Products module — decisions (implemented), 12. Money, currency & countries (implemented), 13. Banking module — decisions (implemented), 14. Open / upcoming decisions, 1. What Makhzan is, 2. Platform notes (important, non-standard), 3. Architecture philosophy: modular monolith, feature-first (+7 more)

### Community 105 - "schema.ts"
Cohesion: 0.29
Nodes (22): Dialog(), DialogClose(), DialogContent(), DialogDescription(), DialogFooter(), DialogHeader(), DialogTitle(), DialogTrigger() (+14 more)

### Community 111 - "README.md"
Cohesion: 0.50
Nodes (3): Deploy on Vercel, Getting Started, Learn More

### Community 138 - "queries.ts"
Cohesion: 0.10
Nodes (30): EditWarehousePage(), MovementsTab(), StockTab(), TabLink(), MovementsPage(), TYPES, NewTransferPage(), StockMovementType (+22 more)

### Community 139 - "browser.ts"
Cohesion: 0.02
Nodes (96): AggregateExpense, EnumExpenseStatusFieldUpdateOperationsInput, Expense$accountArgs, ExpenseAggregateArgs, ExpenseAvgAggregateInputType, ExpenseAvgAggregateOutputType, ExpenseAvgOrderByAggregateInput, ExpenseCountAggregateInputType (+88 more)

### Community 140 - "useDict"
Cohesion: 0.02
Nodes (109): AccountTransfer$transactionsArgs, AccountTransferAggregateArgs, AccountTransferAvgAggregateInputType, AccountTransferAvgAggregateOutputType, AccountTransferAvgOrderByAggregateInput, AccountTransferCountAggregateInputType, AccountTransferCountAggregateOutputType, AccountTransferCountArgs (+101 more)

### Community 141 - "product-stock-summary.tsx"
Cohesion: 0.02
Nodes (101): AggregateOrder, EnumInvoiceDirectionFieldUpdateOperationsInput, EnumOrderStatusFieldUpdateOperationsInput, GetOrderAggregateType, GetOrderGroupByPayload, Order$invoiceArgs, Order$linesArgs, OrderAggregateArgs (+93 more)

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
Cohesion: 0.02
Nodes (94): AggregatePaymentAllocation, GetPaymentAllocationAggregateType, GetPaymentAllocationGroupByPayload, PaymentAllocationAggregateArgs, PaymentAllocationAvgAggregateInputType, PaymentAllocationAvgAggregateOutputType, PaymentAllocationAvgOrderByAggregateInput, PaymentAllocationCountAggregateInputType (+86 more)

### Community 150 - "browser.ts"
Cohesion: 0.05
Nodes (40): Account, AccountTransaction, AccountTransfer, AdvanceRepayment, BankAccount, CreditBalance, CreditEntry, Delivery (+32 more)

### Community 151 - "service.ts"
Cohesion: 0.02
Nodes (94): AdvanceRepaymentAggregateArgs, AdvanceRepaymentAvgAggregateInputType, AdvanceRepaymentAvgAggregateOutputType, AdvanceRepaymentAvgOrderByAggregateInput, AdvanceRepaymentCountAggregateInputType, AdvanceRepaymentCountAggregateOutputType, AdvanceRepaymentCountArgs, AdvanceRepaymentCountOrderByAggregateInput (+86 more)

### Community 161 - "queries.ts"
Cohesion: 0.02
Nodes (94): AggregateSalaryAdvance, GetSalaryAdvanceAggregateType, GetSalaryAdvanceGroupByPayload, SalaryAdvanceAggregateArgs, SalaryAdvanceAvgAggregateInputType, SalaryAdvanceAvgAggregateOutputType, SalaryAdvanceAvgOrderByAggregateInput, SalaryAdvanceCountAggregateInputType (+86 more)

### Community 162 - "createExpense"
Cohesion: 0.11
Nodes (16): LoginPage(), LanguageToggle(), I18nContext, I18nContextValue, useI18n(), CurrencySelect(), FormState, Action (+8 more)

### Community 164 - "fieldErrors"
Cohesion: 0.05
Nodes (70): archiveEmployeeAction(), createAccountAction(), createAdvanceAction(), createAdvanceRepaymentAction(), createEmployeeAction(), createExpenseAction(), createExpenseCategoryAction(), createLoanAction() (+62 more)

### Community 168 - "createAccount"
Cohesion: 0.02
Nodes (83): AggregateDelivery, Delivery$linesArgs, DeliveryAggregateArgs, DeliveryCountAggregateInputType, DeliveryCountAggregateOutputType, DeliveryCountArgs, DeliveryCountOrderByAggregateInput, DeliveryCountOutputType (+75 more)

### Community 174 - "account-form.tsx"
Cohesion: 0.09
Nodes (21): Checkbox(), CountryOption, CountrySelect(), CountrySelectProps, RadioGroup(), RadioGroupItem(), Textarea(), countryOptions() (+13 more)

### Community 175 - "columns.tsx"
Cohesion: 0.03
Nodes (79): AggregateDeliveryLine, DeliveryLineAggregateArgs, DeliveryLineAvgAggregateInputType, DeliveryLineAvgAggregateOutputType, DeliveryLineAvgOrderByAggregateInput, DeliveryLineCountAggregateInputType, DeliveryLineCountAggregateOutputType, DeliveryLineCountArgs (+71 more)

### Community 176 - "button.tsx"
Cohesion: 0.09
Nodes (25): AppError(), useDict(), ChangePasswordForm(), Button(), authClient, AdvanceDialog(), CategoryDialog(), ExpenseDeleteButton() (+17 more)

### Community 177 - "navigation.ts"
Cohesion: 0.03
Nodes (79): AggregateInvoiceLine, GetInvoiceLineAggregateType, GetInvoiceLineGroupByPayload, InvoiceLineAggregateArgs, InvoiceLineAvgAggregateInputType, InvoiceLineAvgAggregateOutputType, InvoiceLineAvgOrderByAggregateInput, InvoiceLineCountAggregateInputType (+71 more)

### Community 183 - "seed-products.ts"
Cohesion: 0.12
Nodes (20): BoxType, ProductNature, ProductFormValues, buildCategoryTree(), CategoryListRow, CategoryNode, computeNextRef(), createProduct() (+12 more)

### Community 187 - "serialize.ts"
Cohesion: 0.03
Nodes (79): AggregateOrderLine, GetOrderLineAggregateType, GetOrderLineGroupByPayload, OrderLineAggregateArgs, OrderLineAvgAggregateInputType, OrderLineAvgAggregateOutputType, OrderLineAvgOrderByAggregateInput, OrderLineCountAggregateInputType (+71 more)

### Community 188 - "BankError"
Cohesion: 0.06
Nodes (50): cancelOrderAction(), confirmOrderAction(), createInvoiceFromOrderAction(), DialogFormState, FORBIDDEN_STATE, isUniqueViolation(), validateInvoiceAction(), getUnpaidInvoices() (+42 more)

### Community 189 - "page.tsx"
Cohesion: 0.11
Nodes (33): CreditPage(), EditEmployeePage(), NewEmployeePage(), EditAccountPage(), AccountDetailPage(), TabLink(), NewAccountPage(), NewTransferPage() (+25 more)

### Community 199 - "class.ts"
Cohesion: 0.33
Nodes (3): config, LogOptions, PrismaClientConstructor

### Community 205 - "serialize.ts"
Cohesion: 0.25
Nodes (12): EditUserPage(), NewUserPage(), UsersPage(), UserForm(), getAssignableRoles(), getRoleById(), getUserById(), getUsers() (+4 more)

### Community 206 - "queries.ts"
Cohesion: 0.16
Nodes (9): Badge(), badgeVariants, accountColumns, defaultLabel, employeeColumns, header(), statusVariant, EmployeeRow (+1 more)

### Community 207 - "config.ts"
Cohesion: 0.13
Nodes (17): CellContext, setLocale(), Direction, getDirection(), isLocale(), isRtl(), Locale, localeDirection (+9 more)

### Community 208 - "queries.ts"
Cohesion: 0.17
Nodes (19): ProductCategoriesPage(), EditProductPage(), ManufacturersPage(), NewProductPage(), ProductForm(), getCategories(), getCategoryTree(), getManufacturerOptions() (+11 more)

### Community 209 - "formatMoney"
Cohesion: 0.31
Nodes (10): DecimalLike, formatNumber(), header(), movementColumns(), signedDelta(), typeLabel(), header(), lineValue() (+2 more)

### Community 210 - "queries.ts"
Cohesion: 0.11
Nodes (25): DeliverInvoicePage(), InvoiceDetailPage(), n(), STATUS_VARIANT, lineTotal(), n(), OrderDetailPage(), STATUS_VARIANT (+17 more)

### Community 211 - "page.tsx"
Cohesion: 0.33
Nodes (6): BY_CODE, CURRENCIES, Currency, CURRENCY_CODES, CurrencyCode, getCurrency()

### Community 212 - "enforce.ts"
Cohesion: 0.31
Nodes (4): ForbiddenError, PERMISSION_KEYS, PermissionKey, PERMISSIONS

### Community 213 - "product-stock-summary.tsx"
Cohesion: 0.39
Nodes (6): Tooltip(), TooltipContent(), TooltipProvider(), TooltipTrigger(), ProductStockSummary(), StockBreakdownRow

### Community 215 - "account-credit-columns.tsx"
Cohesion: 0.29
Nodes (5): accountCreditColumns, directions, entryType, txnCols, CreditEntryRow

### Community 216 - "expense-columns.tsx"
Cohesion: 0.29
Nodes (3): expenseColumns, statusVariant, ExpenseRow

### Community 218 - "transaction-columns.tsx"
Cohesion: 0.48
Nodes (6): formatMoney(), TransactionRow, dateCell(), header(), transactionColumns(), typeLabel()

### Community 219 - "order-builder.tsx"
Cohesion: 0.17
Nodes (13): createOrderAction(), deliverInvoiceAction(), fieldErrors(), FormState, registerPaymentAction(), DeliveryBuilder(), DeliveryWarehouse, Row (+5 more)

### Community 221 - "columns.tsx"
Cohesion: 0.40
Nodes (5): archiveAccountAction(), restoreAccountAction(), AccountRowActions(), archiveAccount(), restoreAccount()

### Community 223 - "page.tsx"
Cohesion: 0.40
Nodes (5): archiveProductAction(), restoreProductAction(), ProductRowActions(), archiveProduct(), restoreProduct()

## Knowledge Gaps
- **4462 isolated node(s):** `STATUS_VARIANT`, `STATUS_VARIANT`, `STATUS_VARIANT`, `STATUS_VARIANT`, `TYPES` (+4457 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **128 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `cn()` connect `Page Cards & Language Toggle` to `queries.ts`, `Generic Module Service Layer`, `Navigation Config`, `Page Access & Queries`, `UI Dropdown Menu Components`, `Module Actions/Service/Schema`, `Data Table Pagination Utilities`, `createExpense`, `account-form.tsx`, `button.tsx`, `page.tsx`, `serialize.ts`, `queries.ts`, `queries.ts`, `queries.ts`, `product-stock-summary.tsx`, `types.ts`, `transaction-columns.tsx`, `order-builder.tsx`, `order-columns.tsx`, `columns.tsx`, `transfer-columns.tsx`, `page.tsx`, `schema.ts`?**
  _High betweenness centrality (0.027) - this node is a cross-community bridge._
- **Why does `PrismaClient` connect `Prisma Client Classes` to `Prisma Client Namespace`, `class.ts`?**
  _High betweenness centrality (0.026) - this node is a cross-community bridge._
- **Why does `AdvanceRepaymentDelegate` connect `AdvanceRepaymentDelegate` to `service.ts`?**
  _High betweenness centrality (0.022) - this node is a cross-community bridge._
- **What connects `STATUS_VARIANT`, `STATUS_VARIANT`, `STATUS_VARIANT` to the rest of the system?**
  _4468 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Prisma Client Namespace` be split into smaller, more focused modules?**
  _Cohesion score 0.01020408163265306 - nodes in this community are weakly interconnected._
- **Should `Product Model (Prisma)` be split into smaller, more focused modules?**
  _Cohesion score 0.014388489208633094 - nodes in this community are weakly interconnected._
- **Should `Product Category Model (Prisma)` be split into smaller, more focused modules?**
  _Cohesion score 0.0196078431372549 - nodes in this community are weakly interconnected._