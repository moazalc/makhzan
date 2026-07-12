# Graph Report - makhzan  (2026-07-11)

## Corpus Check
- 193 files · ~175,926 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 3333 nodes · 5112 edges · 145 communities (60 shown, 85 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS · INFERRED: 4 edges (avg confidence: 0.8)
- Token cost: 0 input · 0 output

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

## God Nodes (most connected - your core abstractions)
1. `cn()` - 113 edges
2. `enforce()` - 66 edges
3. `getLocale()` - 56 edges
4. `getDictionary()` - 55 edges
5. `useDict()` - 54 edges
6. `buttonVariants` - 46 edges
7. `getCurrentUser` - 40 edges
8. `can()` - 31 edges
9. `PrismaClient` - 29 edges
10. `Button()` - 26 edges

## Surprising Connections (you probably didn't know these)
- `TabLink()` --calls--> `cn()`  [EXTRACTED]
  app/(app)/products/warehouses/[id]/page.tsx → lib/utils.ts
- `updateCategory()` --calls--> `enforce()`  [EXTRACTED]
  modules/products/service.ts → lib/rbac/enforce.ts
- `Field()` --calls--> `cn()`  [EXTRACTED]
  modules/organization/components/organization-form.tsx → lib/utils.ts
- `Field()` --calls--> `cn()`  [EXTRACTED]
  modules/products/components/product-form.tsx → lib/utils.ts
- `Field()` --calls--> `cn()`  [EXTRACTED]
  modules/third-parties/components/third-party-form.tsx → lib/utils.ts

## Import Cycles
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/ProductCategory.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/StockLevel.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/commonInputTypes.ts -> lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/commonInputTypes.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/Account.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/Product.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/Session.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/Permission.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/ThirdParty.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/Warehouse.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/UserRole.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/Manufacturer.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/Organization.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/ProductCategoryOnProduct.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/Role.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/RolePermission.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/StockMovement.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/StockTransfer.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/StockTransferLine.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/User.ts -> lib/generated/prisma/internal/prismaNamespace.ts`
- 3-file cycle: `lib/generated/prisma/internal/prismaNamespace.ts -> lib/generated/prisma/models.ts -> lib/generated/prisma/models/Verification.ts -> lib/generated/prisma/internal/prismaNamespace.ts`

## Hyperedges (group relationships)
- **Layering discipline pipeline (app → modules → service → prisma)** — docs_architecture_app_dir, docs_architecture_modules_dir, docs_architecture_service_ts, docs_architecture_lib_prisma [EXTRACTED 0.90]
- **RBAC enforcement layers (proxy, service, nav registry, enforce helper)** — docs_architecture_proxy_ts, docs_architecture_service_ts, docs_architecture_nav_registry, docs_architecture_enforce_helper [EXTRACTED 0.90]

## Communities (145 total, 85 thin omitted)

### Community 0 - "Prisma Client Namespace"
Cohesion: 0.01
Nodes (147): AccountScalarFieldEnum, Args, At, AtLeast, AtLoose, AtStrict, BatchPayload, Boolean (+139 more)

### Community 1 - "Product Model (Prisma)"
Cohesion: 0.01
Nodes (139): AggregateProduct, EnumProductStatusFieldUpdateOperationsInput, EnumProductUnitFieldUpdateOperationsInput, GetProductAggregateType, GetProductGroupByPayload, NullableDecimalFieldUpdateOperationsInput, NullableEnumAreaUnitFieldUpdateOperationsInput, NullableEnumBoxTypeFieldUpdateOperationsInput (+131 more)

### Community 2 - "Product Category Model (Prisma)"
Cohesion: 0.02
Nodes (101): AggregateProductCategory, GetProductCategoryAggregateType, GetProductCategoryGroupByPayload, ProductCategory$childrenArgs, ProductCategory$parentArgs, ProductCategory$productsArgs, ProductCategoryAggregateArgs, ProductCategoryCountAggregateInputType (+93 more)

### Community 3 - "User Model (Prisma)"
Cohesion: 0.02
Nodes (96): AggregateUser, BoolFieldUpdateOperationsInput, DateTimeFieldUpdateOperationsInput, GetUserAggregateType, GetUserGroupByPayload, NullableStringFieldUpdateOperationsInput, StringFieldUpdateOperationsInput, User$accountsArgs (+88 more)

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
Nodes (87): BoolFilter, BoolWithAggregatesFilter, DateTimeFilter, DateTimeNullableFilter, DateTimeNullableWithAggregatesFilter, DateTimeWithAggregatesFilter, DecimalFilter, DecimalNullableFilter (+79 more)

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
Cohesion: 0.07
Nodes (43): CellContext, Column, COUNTRY_CODES, CountryCode, displayNames(), displayNamesCache, Role, ThirdParty (+35 more)

### Community 14 - "Third-Party Model (Prisma)"
Cohesion: 0.04
Nodes (54): AggregateThirdParty, EnumThirdPartyKindFieldUpdateOperationsInput, EnumThirdPartyStatusFieldUpdateOperationsInput, GetThirdPartyAggregateType, GetThirdPartyGroupByPayload, ThirdPartyAggregateArgs, ThirdPartyCountAggregateInputType, ThirdPartyCountAggregateOutputType (+46 more)

### Community 15 - "Organization Model (Prisma)"
Cohesion: 0.04
Nodes (52): AggregateOrganization, GetOrganizationAggregateType, GetOrganizationGroupByPayload, OrganizationAggregateArgs, OrganizationCountAggregateInputType, OrganizationCountAggregateOutputType, OrganizationCountArgs, OrganizationCountOrderByAggregateInput (+44 more)

### Community 16 - "Verification Model (Prisma)"
Cohesion: 0.04
Nodes (52): AggregateVerification, GetVerificationAggregateType, GetVerificationGroupByPayload, VerificationAggregateArgs, VerificationCountAggregateInputType, VerificationCountAggregateOutputType, VerificationCountArgs, VerificationCountOrderByAggregateInput (+44 more)

### Community 17 - "Users Module (Schema/Actions/Service)"
Cohesion: 0.13
Nodes (21): UserRoleSelect(), assignRoleAction(), createUserAction(), fieldErrors(), toggleUserDisabledAction(), updateUserAction(), UserFormState, writeErrorState() (+13 more)

### Community 18 - "Generic Module Service Layer"
Cohesion: 0.12
Nodes (28): EditThirdPartyPage(), createThirdPartyAction(), fieldErrors(), FORBIDDEN_STATE, ThirdPartyFormState, updateThirdPartyAction(), getRecentThirdPartyRecords(), getThirdParties() (+20 more)

### Community 19 - "Navigation Config"
Cohesion: 0.08
Nodes (32): AppLayout(), geistMono, geistSans, metadata, notoSansArabic, Sidebar(), Topbar(), I18nProvider() (+24 more)

### Community 20 - "Page Access & Queries"
Cohesion: 0.19
Nodes (31): DashboardPage(), ProductCategoriesPage(), ManufacturersPage(), ProductsPage(), WarehousesPage(), CompanySettingsPage(), SettingsPage(), EditRolePage() (+23 more)

### Community 21 - "UI Dropdown Menu Components"
Cohesion: 0.15
Nodes (28): UserMenu(), buttonVariants, CardAction(), CardFooter(), DropdownMenu(), DropdownMenuCheckboxItem(), DropdownMenuContent(), DropdownMenuItem() (+20 more)

### Community 22 - "TypeScript Config"
Cohesion: 0.06
Nodes (30): ./*, dom, dom.iterable, esnext, **/*.mts, .next/dev/types/**/*.ts, next-env.d.ts, .next/types/**/*.ts (+22 more)

### Community 23 - "Module Actions/Service/Schema"
Cohesion: 0.19
Nodes (18): EditProductPage(), NewProductPage(), getCategories(), getCategoryTree(), getManufacturerOptions(), getManufacturers(), getProductById(), getProductSummary() (+10 more)

### Community 25 - "Localized Pages & Queries"
Cohesion: 0.02
Nodes (115): AggregateStockTransfer, GetStockTransferAggregateType, GetStockTransferGroupByPayload, StockTransfer$linesArgs, StockTransfer$movementsArgs, StockTransferAggregateArgs, StockTransferCountAggregateInputType, StockTransferCountAggregateOutputType (+107 more)

### Community 26 - "Data Table Pagination Utilities"
Cohesion: 0.31
Nodes (7): DataTablePagination(), pageItems(), PaginationLabels, DataTableSearch(), SortableHeader(), ParamUpdates, useTableUrl()

### Community 27 - "Package Manifest"
Cohesion: 0.09
Nodes (23): dotenv, eslint, eslint-config-next, devDependencies, dotenv, eslint, eslint-config-next, prisma (+15 more)

### Community 30 - "Shared Components"
Cohesion: 0.09
Nodes (21): aliases, components, hooks, lib, ui, utils, iconLibrary, menuAccent (+13 more)

### Community 31 - "Prisma Browser Namespace"
Cohesion: 0.04
Nodes (45): Account, $Enums, Manufacturer, Organization, Permission, Product, ProductCategory, ProductCategoryOnProduct (+37 more)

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
Cohesion: 0.12
Nodes (20): LanguageToggle(), I18nContext, I18nContextValue, useI18n(), ThemeToggle(), CountryOption, CountrySelect(), CountrySelectProps (+12 more)

### Community 36 - "Page Cards & Language Toggle"
Cohesion: 0.21
Nodes (11): ChangePasswordForm(), Badge(), badgeVariants, Button(), Card(), CardContent(), CardDescription(), CardHeader() (+3 more)

### Community 51 - "Service & Actions Utilities"
Cohesion: 0.09
Nodes (37): ListParams, offset(), enforce(), ForbiddenError, PERMISSION_KEYS, PermissionKey, PERMISSIONS, listProducts() (+29 more)

### Community 52 - "Product Detail Page"
Cohesion: 0.09
Nodes (24): BY_CODE, CURRENCIES, Currency, CURRENCY_CODES, CurrencyCode, getCurrency(), Action, CategoryOption (+16 more)

### Community 53 - "Prisma Browser Client"
Cohesion: 0.02
Nodes (96): AggregateStockLevel, DecimalFieldUpdateOperationsInput, GetStockLevelAggregateType, GetStockLevelGroupByPayload, StockLevelAggregateArgs, StockLevelAvgAggregateInputType, StockLevelAvgAggregateOutputType, StockLevelAvgOrderByAggregateInput (+88 more)

### Community 54 - "Module Schema/Actions/Service"
Cohesion: 0.30
Nodes (9): fieldErrors(), OrganizationFormState, updateOrganizationAction(), organizationFormToRaw(), OrganizationInput, organizationInputSchema, text, toData() (+1 more)

### Community 55 - "Users Page & Queries"
Cohesion: 0.22
Nodes (8): DEFAULT_PAGE_SIZES, first(), pageCount(), ParseListOptions, parseSort(), RawParams, Sort, SortDir

### Community 56 - "Prisma Client"
Cohesion: 0.11
Nodes (17): Account, $Enums, Manufacturer, Organization, Permission, Product, ProductCategory, ProductCategoryOnProduct (+9 more)

### Community 57 - "Prisma Enums"
Cohesion: 0.14
Nodes (13): AreaUnit, BoxType, LengthUnit, MountPosition, MountSide, ProductNature, ProductStatus, ProductUnit (+5 more)

### Community 58 - "Product Category Row Actions"
Cohesion: 0.02
Nodes (94): AggregateStockTransferLine, GetStockTransferLineAggregateType, GetStockTransferLineGroupByPayload, StockTransferLineAggregateArgs, StockTransferLineAvgAggregateInputType, StockTransferLineAvgAggregateOutputType, StockTransferLineAvgOrderByAggregateInput, StockTransferLineCountAggregateInputType (+86 more)

### Community 59 - "RBAC Schema & Seed"
Cohesion: 0.09
Nodes (41): NewWarehousePage(), adjustStockAction(), archiveWarehouseAction(), createTransferAction(), createWarehouseAction(), fieldErrors(), FORBIDDEN_STATE, isUniqueViolation() (+33 more)

### Community 60 - "Package Manifest (3)"
Cohesion: 0.22
Nodes (9): scripts, build, db:generate, db:migrate, db:seed, db:seed:rbac, dev, lint (+1 more)

### Community 61 - "Third-Parties Seed Data"
Cohesion: 0.25
Nodes (4): PrismaClient, CITIES, COMPANIES, INDIVIDUALS

### Community 62 - "Products Seed Data"
Cohesion: 0.29
Nodes (7): CARS, CATEGORIES, main(), MANUFACTURERS, pad(), Row, ROWS

### Community 63 - "Prisma Route & Auth"
Cohesion: 0.33
Nodes (4): { GET, POST }, auth, adapter, globalForPrisma

### Community 80 - "Package Manifest (4)"
Cohesion: 0.50
Nodes (3): name, private, version

### Community 84 - "actions.ts"
Cohesion: 0.15
Nodes (19): createCategoryAction(), createManufacturerAction(), createProductAction(), deleteCategoryAction(), fieldErrors(), FORBIDDEN_STATE, isUniqueViolation(), ProductFormState (+11 more)

### Community 103 - "service.ts"
Cohesion: 0.20
Nodes (12): ProductFormValues, CategoryNode, computeNextRef(), createProduct(), MANUFACTURER_SORTABLE, nextRef(), PRODUCT_SORTABLE, ProductDetail (+4 more)

### Community 104 - "Makhzan — Architecture"
Cohesion: 0.13
Nodes (14): 10. SDLC & quality conventions, 11. Products module — decisions (implemented), 12. Money, currency & countries (implemented), 13. Open / upcoming decisions, 1. What Makhzan is, 2. Platform notes (important, non-standard), 3. Architecture philosophy: modular monolith, feature-first, 4. Project structure (+6 more)

### Community 105 - "schema.ts"
Cohesion: 0.16
Nodes (21): Dialog(), DialogClose(), DialogContent(), DialogDescription(), DialogFooter(), DialogHeader(), DialogTitle(), DialogTrigger() (+13 more)

### Community 111 - "README.md"
Cohesion: 0.50
Nodes (3): Deploy on Vercel, Getting Started, Learn More

### Community 138 - "queries.ts"
Cohesion: 0.10
Nodes (38): ProductDetailPage(), MovementsTab(), StockTab(), TabLink(), WarehouseDetailPage(), MovementsPage(), TYPES, NewTransferPage() (+30 more)

### Community 139 - "browser.ts"
Cohesion: 0.36
Nodes (6): EditWarehousePage(), Warehouse, getWarehouseById(), serializeWarehouseForForm(), WarehouseFormValues, getWarehouse()

### Community 140 - "useDict"
Cohesion: 0.17
Nodes (12): AppError(), LoginPage(), useDict(), deleteManufacturerAction(), CategoryMultiSelect(), CategoryRowActions(), ManufacturerRowActions(), ProductForm() (+4 more)

### Community 141 - "product-stock-summary.tsx"
Cohesion: 0.39
Nodes (6): Tooltip(), TooltipContent(), TooltipProvider(), TooltipTrigger(), ProductStockSummary(), StockBreakdownRow

### Community 142 - "third-party-form.tsx"
Cohesion: 0.16
Nodes (8): Checkbox(), Action, GROUPS, RoleForm(), RoleInitial, Action, UserForm(), UserInitial

### Community 143 - "class.ts"
Cohesion: 0.33
Nodes (3): config, LogOptions, PrismaClientConstructor

## Knowledge Gaps
- **2173 isolated node(s):** `TYPES`, `{ GET, POST }`, `geistSans`, `geistMono`, `notoSansArabic` (+2168 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **85 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `PrismaClient` connect `Prisma Client Classes` to `Prisma Client Namespace`, `class.ts`?**
  _High betweenness centrality (0.036) - this node is a cross-community bridge._
- **Why does `cn()` connect `UI Dropdown Menu Components` to `Product Schema & Form`, `Page Cards & Language Toggle`, `schema.ts`, `queries.ts`, `useDict`, `product-stock-summary.tsx`, `third-party-form.tsx`, `Navigation Config`, `Page Access & Queries`, `Product Detail Page`, `Data Table Pagination Utilities`?**
  _High betweenness centrality (0.029) - this node is a cross-community bridge._
- **Why does `PermissionDelegate` connect `Permission Model (Prisma, dup)` to `Permission Model (Prisma)`?**
  _High betweenness centrality (0.024) - this node is a cross-community bridge._
- **What connects `TYPES`, `{ GET, POST }`, `geistSans` to the rest of the system?**
  _2179 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Prisma Client Namespace` be split into smaller, more focused modules?**
  _Cohesion score 0.013513513513513514 - nodes in this community are weakly interconnected._
- **Should `Product Model (Prisma)` be split into smaller, more focused modules?**
  _Cohesion score 0.014285714285714285 - nodes in this community are weakly interconnected._
- **Should `Product Category Model (Prisma)` be split into smaller, more focused modules?**
  _Cohesion score 0.0196078431372549 - nodes in this community are weakly interconnected._