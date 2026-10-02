import Link from "next/link";
import { notFound } from "next/navigation";
import { PackagePlus, Pencil, ShoppingCart } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getCalendar } from "@/lib/calendar/calendar";
import {
  formatNumber,
  formatMoney,
  decimalToString,
  decimalToNumber,
} from "@/lib/format";
import { countryName } from "@/lib/countries";
import { getBaseCurrency, currentRateOrNull } from "@/lib/fx";
import { getProductById } from "@/modules/products/queries";
import {
  getProductStock,
  getProductStockLevels,
  getProductMovementPulse,
  getMovements,
  getMovementSources,
  getWarehouseOptions,
} from "@/modules/warehouses/queries";
import { VELOCITY_DAYS } from "@/modules/warehouses/product-pulse";
import { getProductInvoiceLines, getProductLastPurchase } from "@/modules/invoices/queries";
import { invoiceHref } from "@/modules/invoices/href";
import { wantsBaseView } from "@/modules/invoices/money-view";
import { CurrencyToggle } from "@/components/ui/currency-toggle";
import {
  MOVEMENT_SORTABLE,
  PRODUCT_STOCK_SORTABLE,
} from "@/modules/warehouses/service";
import { PRODUCT_INVOICE_SORTABLE } from "@/modules/invoices/service";
import { productStockColumns } from "@/modules/warehouses/product-stock-columns";
import { AdjustStockMenu } from "@/modules/warehouses/components/adjust-stock-menu";
import { productMovementColumns } from "@/modules/warehouses/product-movement-columns";
import { productInvoiceColumns } from "@/modules/invoices/product-invoice-columns";
import { movementFilters } from "@/modules/warehouses/filters";
import { productInvoiceFilters } from "@/modules/invoices/filters";
import { DataTable } from "@/components/data-table/data-table";
import {
  parseFilters,
  selectedValues,
  dateBounds,
} from "@/components/data-table/parse-filters";
import { parseListParams } from "@/lib/list-params";
import { Prisma } from "@/lib/generated/prisma/client";
import type {
  Currency,
  InvoiceDirection,
  InvoiceStatus,
  InvoiceType,
  StockMovementType,
} from "@/lib/generated/prisma/client";
import { archiveProductAction, restoreProductAction } from "@/modules/products/actions";
import { effectivePolicy } from "@/modules/products/pricing";
import { getSettings } from "@/modules/settings/service";
import { showsVehicleFields } from "@/lib/catalog-profile";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { Page, PageHeader, PageTab, PageTabs } from "@/components/layout/page";
import { DetailColumns, SummaryItem, SummaryStrip } from "@/components/layout/detail";
import { cn } from "@/lib/utils";
import { guardPage } from "@/lib/rbac/guard";
import { AttachmentsCard } from "@/modules/attachments/components/attachments-card";
import { getAttachmentsTab } from "@/modules/attachments/tab";
import { listProductPhotos } from "@/modules/products/photos";
import { NewMenu, type NewAction } from "@/components/dashboard/new-menu";
import { CopyChip } from "@/modules/products/components/copy-chip";
import {
  LastBoughtTile,
  MovementCard,
  NotesCard,
  PhotosCard,
  PriceTile,
  SoldTile,
  SpecsCard,
  StockTile,
  TileRow,
  UnitsCard,
  priceMargin,
  type Spec,
} from "@/modules/products/components/product-overview";

export default async function ProductDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("products:read");
  const { id } = await params;
  const raw = await searchParams;
  const record = await getProductById(id);
  if (!record) notFound();
  const baseCurrency = await getBaseCurrency();

  const user = await getCurrentUser();
  const canEdit = can(user, "products:update");
  const canArchive = can(user, "products:archive");
  const canReadStock = can(user, "stock:read");
  const canReadInvoices = can(user, "invoices:read");
  const canCreateOrders = canReadInvoices && can(user, "invoices:create");
  // Correcting a count is its own grant, separate from receiving goods — see
  // the note on `stock:adjust-count` in the permission catalog.
  const canAdjust = can(user, "stock:adjust-count");

  // DOCUMENTS only — a datasheet, a supplier's catalogue page. The photos are
  // not here: they are shown on the Overview and edited on the form.
  const docs = await getAttachmentsTab("Product", id, "DOCUMENT");
  const photos = await listProductPhotos(id);

  // Four tabs, three of them gated. A `?tab=` the viewer may not open falls
  // back to the Overview rather than 404ing — a link shared with a colleague
  // who has narrower permissions should land somewhere, not leak which tabs
  // exist. The pre-redesign ids still resolve, so old links keep working.
  const tabsAvailable = {
    overview: true,
    invoices: canReadInvoices,
    stock: canReadStock,
    documents: docs.show,
  } as const;
  type TabId = keyof typeof tabsAvailable;
  const LEGACY: Record<string, TabId> = { details: "overview", warehouses: "stock", movement: "stock" };
  const requestedRaw = typeof raw.tab === "string" ? raw.tab : "overview";
  const requested = LEGACY[requestedRaw] ?? requestedRaw;
  const tab: TabId =
    requested in tabsAvailable && tabsAvailable[requested as TabId]
      ? (requested as TabId)
      : "overview";
  const stockView =
    raw.view === "movement" || requestedRaw === "movement" ? "movement" : "warehouses";

  const locale = await getLocale();
  const calendar = await getCalendar();
  const dict = await getDictionary(locale);
  const t = dict.products;
  const o = t.overview;
  const units = t.units as Record<string, string>;
  const unitLabel = enumLabel(t.unit as Record<string, string>, record.unit) ?? "";
  const now = new Date();

  const archived = record.status === "ARCHIVED";
  const base = `/products/${record.id}`;
  const stockHref = `${base}?tab=stock`;
  const movementHref = `${base}?tab=stock&view=movement`;

  // --- Overview data, each behind the grant that shows it ------------------
  const onOverview = tab === "overview";
  const [stock, pulse, lastPurchase, rate, settings, pickable] = await Promise.all([
    canReadStock ? getProductStock(id) : null,
    canReadStock && onOverview ? getProductMovementPulse(id) : null,
    canReadInvoices && onOverview ? getProductLastPurchase(id) : null,
    record.currency === baseCurrency
      ? new Prisma.Decimal(1)
      : currentRateOrNull(record.currency),
    getSettings(),
    // The Adjust picker offers EVERY active warehouse — a product never stocked
    // anywhere has no rows at all, and an opening count is exactly the
    // correction it needs.
    canAdjust ? getWarehouseOptions() : [],
  ]);
  const onHandOf = new Map(
    stock?.levels.map((l) => [l.warehouse.id, decimalToString(l.quantity)]) ?? [],
  );
  const onHand = stock ? decimalToNumber(stock.total) ?? 0 : null;

  const policy = effectivePolicy(record, {
    bulkMarginPct: new Prisma.Decimal(settings.defaultBulkMarginPct || "0"),
    retailMarginPct: new Prisma.Decimal(settings.defaultRetailMarginPct || "0"),
  });
  // A zero policy is "no policy" — the settings default until someone sets one.
  const target = (v: Prisma.Decimal) => (v.greaterThan(0) ? v : null);

  // The line under the title: what the part IS, in the words someone at the
  // counter would use — make, car, which corner, where it was made.
  // Under the GENERAL profile there is no "corner of the car" to name.
  const vehicle = showsVehicleFields(settings.catalogProfile);
  const context = [
    record.manufacturer?.name,
    record.carName,
    vehicle ? enumLabel(t.position as Record<string, string>, record.position) : null,
    vehicle ? enumLabel(t.side as Record<string, string>, record.side) : null,
    countryName(record.country, locale) || null,
  ].filter((v): v is string => Boolean(v));

  const identifiers = [
    { label: o.alt, value: record.alternativeNumber },
    { label: o.oem, value: record.oemNumber },
    { label: o.barcode, value: record.barcode },
  ].filter((i): i is { label: string; value: string } => Boolean(i.value));

  // "value unit" for a measurement, or null when there is none.
  const measure = (value: unknown, unit: string | null) => {
    if (value === null || value === undefined) return null;
    return `${formatNumber(value as number, locale, { maximumFractionDigits: 3 })}${
      unit ? ` ${units[unit] ?? unit}` : ""
    }`;
  };
  const specs: Spec[] = [
    { label: t.fields.labelEn, value: record.labelEn },
    { label: t.fields.description, value: record.description },
    {
      label: t.fields.nature,
      value: vehicle ? enumLabel(t.nature as Record<string, string>, record.nature) : null,
    },
    {
      label: t.fields.categories,
      value: record.categories.length ? (
        <span className="flex flex-wrap justify-end gap-1">
          {record.categories.map((c) => (
            <Badge key={c.categoryId} variant="outline">
              {c.category.name}
            </Badge>
          ))}
        </span>
      ) : null,
    },
    { label: t.fields.boxType, value: record.boxType },
    { label: t.fields.size, value: measure(record.size, record.sizeUnit) },
    { label: t.fields.volume, value: measure(record.volume, record.volumeUnit) },
    { label: t.fields.weight, value: measure(record.weight, record.weightUnit) },
    { label: t.fields.area, value: measure(record.area, record.areaUnit) },
    { label: t.fields.unit, value: unitLabel || null },
    {
      label: t.fields.taxRate,
      value: record.taxRate != null ? formatNumber(record.taxRate, locale) : null,
    },
  ].filter((s) => s.value !== null && s.value !== undefined && s.value !== "");

  const newActions: NewAction[] = canCreateOrders
    ? [
        ...(record.forSale
          ? [{ href: `/invoices/orders/new?q=${encodeURIComponent(record.ref)}`, icon: ShoppingCart, label: o.newSaleOrder }]
          : []),
        { href: `/invoices/purchases/orders/new?q=${encodeURIComponent(record.ref)}`, icon: PackagePlus, label: o.newPurchaseOrder },
      ]
    : [];

  return (
    <Page>
      <PageHeader
        title={record.label}
        breadcrumbs={[{ label: record.label }]}
        badge={
          <StatusBadge
            tone={archived ? "neutral" : "success"}
            label={archived ? t.status.archived : t.status.active}
            strike={archived}
          />
        }
        meta={
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">
              <span className="font-mono">{record.ref}</span>
              {context.map((c) => (
                <span key={c}>
                  {" · "}
                  <bdi>{c}</bdi>
                </span>
              ))}
            </p>
            {/* The numbers a part is looked up by, where the eye lands first
                and one click from the clipboard. */}
            {identifiers.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {identifiers.map((i) => (
                  <CopyChip
                    key={i.label}
                    label={i.label}
                    value={i.value}
                    copyLabel={o.copy}
                    copiedLabel={o.copied}
                  />
                ))}
              </div>
            )}
          </div>
        }
        actions={
          <>
            {canArchive && archived && (
              <form action={restoreProductAction.bind(null, record.id)}>
                <Button type="submit" size="sm">
                  {t.actions.restore}
                </Button>
              </form>
            )}
            {canArchive && !archived && (
              <ConfirmAction
                action={archiveProductAction.bind(null, record.id)}
                tone="destructive"
                title={dict.common.archiveTitle}
                body={dict.common.archiveBody}
                confirmLabel={t.actions.archive}
              >
                <Button variant="ghost" size="sm">
                  {t.actions.archive}
                </Button>
              </ConfirmAction>
            )}
            {canEdit && (
              <Link
                href={`${base}/edit`}
                className={cn(buttonVariants({ variant: "ghost", size: "sm" }))}
              >
                <Pencil />
                {t.actions.edit}
              </Link>
            )}
            {canAdjust && !archived && (
              <AdjustStockMenu
                productId={record.id}
                productLabel={record.label}
                label={dict.warehouses.actions.adjust}
                chooseLabel={dict.warehouses.adjust.chooseWarehouse}
                warehouses={pickable.map((w) => ({
                  id: w.id,
                  name: w.name,
                  // The RAW decimal — the dialog previews the resulting quantity
                  // and cannot do arithmetic on a formatted number.
                  quantity: onHandOf.get(w.id) ?? "0",
                }))}
              />
            )}
            {!archived && <NewMenu label={o.newMenu} actions={newActions} />}
          </>
        }
      />

      {/* One available tab is no tab bar. */}
      {Object.values(tabsAvailable).filter(Boolean).length > 1 && (
        <PageTabs>
          <PageTab href={base} active={tab === "overview"}>
            {o.tabs.overview}
          </PageTab>
          {tabsAvailable.invoices && (
            <PageTab href={`${base}?tab=invoices`} active={tab === "invoices"}>
              {dict.common.tabs.invoices}
            </PageTab>
          )}
          {tabsAvailable.stock && (
            <PageTab href={stockHref} active={tab === "stock"}>
              {o.tabs.stock}
            </PageTab>
          )}
          {tabsAvailable.documents && (
            <PageTab href={`${base}?tab=documents`} active={tab === "documents"} count={docs.count}>
              {dict.common.tabs.documents}
            </PageTab>
          )}
        </PageTabs>
      )}

      {onOverview && (
        <>
          <TileRow>
            {stock && onHand !== null && (
              <StockTile
                onHand={onHand}
                unitLabel={unitLabel}
                minStock={decimalToNumber(record.minStock)}
                maxStock={decimalToNumber(record.maxStock)}
                warehouses={stock.levels.map((l) => ({
                  id: l.warehouse.id,
                  name: l.warehouse.name,
                  quantity: decimalToNumber(l.quantity) ?? 0,
                }))}
                href={stockHref}
                locale={locale}
                t={o}
              />
            )}
            <PriceTile
              currency={record.currency}
              retail={{
                price: record.retailPrice,
                margin: priceMargin({ price: record.retailPrice, rate, cost: record.costPriceBase }),
              }}
              bulk={{
                price: record.sellPrice,
                margin: priceMargin({ price: record.sellPrice, rate, cost: record.costPriceBase }),
              }}
              targets={{
                retail: target(policy.retailMarginPct),
                bulk: target(policy.bulkMarginPct),
              }}
              locked={record.priceLocked}
              href={canEdit ? `${base}/edit` : null}
              locale={locale}
              t={o}
            />
            {pulse && (
              <SoldTile
                pulse={pulse}
                onHand={onHand}
                unitLabel={unitLabel}
                windowDays={VELOCITY_DAYS}
                href={movementHref}
                now={now}
                locale={locale}
                t={o}
                agoT={dict.thirdParties.overview.ago}
              />
            )}
            {canReadInvoices && (
              <LastBoughtTile
                purchase={lastPurchase}
                costNow={record.costPriceBase}
                baseCurrency={baseCurrency}
                href={lastPurchase ? invoiceHref("PURCHASE", lastPurchase.invoiceId) : null}
                now={now}
                locale={locale}
                t={o}
                agoT={dict.thirdParties.overview.ago}
              />
            )}
          </TileRow>

          <DetailColumns
            main={
              pulse ? (
                <>
                  <UnitsCard trend={pulse.trend} href={movementHref} locale={locale} t={o} />
                  <MovementCard
                    recent={pulse.recent}
                    typeLabels={dict.warehouses.movements.types}
                    href={movementHref}
                    locale={locale}
                    calendar={calendar}
                    t={o}
                  />
                </>
              ) : (
                // Without stock access there is no movement to show; the specs
                // take the wide column rather than leave it empty.
                <SpecsCard specs={specs} t={o} />
              )
            }
            aside={
              <>
                <PhotosCard photos={photos} editHref={canEdit ? `${base}/edit` : null} t={o} />
                {pulse && <SpecsCard specs={specs} t={o} />}
                <NotesCard
                  notePublic={record.notePublic}
                  notePrivate={record.notePrivate}
                  title={t.sections.notes}
                  t={o}
                />
              </>
            }
          />
        </>
      )}

      {tab === "invoices" && (
        <InvoicesTab productId={record.id} raw={raw} baseCurrency={baseCurrency} />
      )}

      {tab === "stock" && (
        <div className="space-y-4">
          {/* Two views of one stock, one table at a time: each table keeps its
              own page, sort and filters in the URL, which two tables on one
              page would fight over. */}
          <div className="flex gap-2">
            {(
              [
                ["warehouses", stockHref, o.byWarehouse],
                ["movement", movementHref, o.movementLog],
              ] as const
            ).map(([view, href, label]) => (
              <Link
                key={view}
                href={href}
                aria-current={stockView === view ? "page" : undefined}
                className={cn(
                  "rounded-full border px-3.5 py-1.5 text-sm transition-colors",
                  stockView === view
                    ? "border-foreground bg-foreground text-background"
                    : "hover:border-ring",
                )}
              >
                {label}
              </Link>
            ))}
          </div>
          {stockView === "warehouses" ? (
            <WarehousesTab
              productId={record.id}
              raw={raw}
              baseCurrency={baseCurrency}
              product={record}
            />
          ) : (
            <MovementTab productId={record.id} raw={raw} />
          )}
        </div>
      )}

      {tab === "documents" && (
        <AttachmentsCard
          entityType="Product"
          entityId={record.id}
          kind="DOCUMENT"
          revalidate={base}
          chrome="bare"
        />
      )}
    </Page>
  );
}

function enumLabel(map: Record<string, string>, v: string | null) {
  return v ? (map[v] ?? v) : null;
}

// --- Tabs -------------------------------------------------------------------
//
// One async component per tab, each parsing its own list state: the three
// tables sort by different fields and filter on different chips, so a single
// shared `parseListParams` at the top would have to allow every field of every
// tab and would let a sort survive a tab switch that cannot honour it.

type RawParams = Record<string, string | string[] | undefined>;
type ProductRecord = NonNullable<Awaited<ReturnType<typeof getProductById>>>;

/**
 * Everything this product has ever been bought or sold at. One row per invoice
 * LINE, both directions, both document types, every status — a draft included,
 * because a draft is what someone is quoting right now.
 */
async function InvoicesTab({
  productId,
  raw,
  baseCurrency,
}: {
  productId: string;
  raw: RawParams;
  baseCurrency: Currency;
}) {
  const filters = parseFilters(raw, productInvoiceFilters);
  const { from, to } = dateBounds(filters.date);
  const listParams = parseListParams(raw, {
    sortable: PRODUCT_INVOICE_SORTABLE,
    defaultSort: { field: "date", dir: "desc" },
  });

  const { rows, total, landedRates } = await getProductInvoiceLines({
    ...listParams,
    productId,
    direction: filters.direction.values[0] as InvoiceDirection | undefined,
    type: filters.type.values[0] as InvoiceType | undefined,
    status: selectedValues<InvoiceStatus>(filters.status),
    dateFrom: from,
    dateTo: to,
  });

  const showBase = wantsBaseView(raw);
  const dict = await getDictionary(await getLocale());

  // The toggle is the same one the vendor invoice carries, on the same `?cur=`
  // param. It differs in one way: a document page knows its currency, and this
  // page is a stack of documents — so the chip names the foreign currency only
  // when the page has exactly one, and says "original" when the history mixes
  // several. With nothing but base-currency documents there is nothing to
  // switch to and it does not render.
  const foreign = [
    ...new Set(
      rows.map((r) => r.invoice.currency).filter((c) => c !== baseCurrency),
    ),
  ];

  return (
    <DataTable
      columns={productInvoiceColumns({ baseCurrency, showBase, landedRates })}
      rows={rows}
      total={total}
      page={listParams.page}
      pageSize={listParams.pageSize}
      sort={listParams.sort}
      searchValue={listParams.q}
      getRowId={(row) => row.id}
      getRowHref={(row) => invoiceHref(row.invoice.direction, row.invoice.id)}
      filters={productInvoiceFilters}
      toolbar={
        foreign.length > 0 ? (
          <CurrencyToggle
            label={dict.common.displayCurrency}
            docCurrency={
              foreign.length === 1 ? foreign[0] : dict.common.originalCurrency
            }
            baseCurrency={baseCurrency}
            showBase={showBase}
          />
        ) : undefined
      }
    />
  );
}

/**
 * Where the stock is and what it is worth, warehouse by warehouse.
 *
 * The cost is the company's one cost (`costPriceBase`) and is already base, so
 * it is never converted. The list prices are the product's own currency and are
 * converted at TODAY's rate — a price is live policy, not a frozen document
 * figure. With no rate on file there is nothing honest to convert with, so the
 * price columns stay in the currency they are listed in and say so.
 */
async function WarehousesTab({
  productId,
  raw,
  baseCurrency,
  product,
}: {
  productId: string;
  raw: RawParams;
  baseCurrency: string;
  product: ProductRecord;
}) {
  const listParams = parseListParams(raw, {
    sortable: PRODUCT_STOCK_SORTABLE,
    defaultSort: { field: "warehouse", dir: "asc" },
  });

  const isBase = product.currency === baseCurrency;
  const rate = isBase ? new Prisma.Decimal(1) : await currentRateOrNull(product.currency);
  const converted = rate !== null;
  const priceRate = rate ?? new Prisma.Decimal(1);
  const priceCurrency = converted ? baseCurrency : product.currency;

  const { rows, total, totalQuantity } = await getProductStockLevels({
    ...listParams,
    productId,
  });

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.products.tabs.stock;

  // Every money figure on this tab is the same quantity times a price that
  // belongs to the product, so the totals are one multiplication each rather
  // than a sum over rows — and they cover ALL warehouses, not the page.
  const valueAt = (price: typeof product.retailPrice, atRate: boolean) =>
    price == null
      ? null
      : (atRate ? price.mul(priceRate) : price).mul(totalQuantity);

  return (
    <div className="space-y-4">
      <SummaryStrip>
        <SummaryItem
          label={t.totals.quantity}
          value={formatNumber(totalQuantity, locale, { maximumFractionDigits: 3 })}
        />
        <SummaryItem
          label={t.totals.cost}
          value={formatMoney(valueAt(product.costPriceBase, false), baseCurrency, locale)}
        />
        <SummaryItem
          label={t.totals.retail}
          value={formatMoney(valueAt(product.retailPrice, true), priceCurrency, locale)}
        />
        <SummaryItem
          label={t.totals.bulk}
          value={formatMoney(valueAt(product.sellPrice, true), priceCurrency, locale)}
        />
      </SummaryStrip>

      <DataTable
        columns={productStockColumns({
          baseCurrency,
          pricing: {
            unit: product.unit,
            costPriceBase: product.costPriceBase,
            retailPrice: product.retailPrice,
            sellPrice: product.sellPrice,
            priceRate,
            priceCurrency,
          },
        })}
        rows={rows}
        total={total}
        page={listParams.page}
        pageSize={listParams.pageSize}
        sort={listParams.sort}
        searchValue={listParams.q}
        getRowId={(row) => row.id}
        getRowHref={(row) => `/products/warehouses/${row.warehouse.id}`}
      />

      {!converted && <p className="text-xs text-muted-foreground">{t.noRate}</p>}
    </div>
  );
}

/** The product's own ledger — every count change, and the document behind it. */
async function MovementTab({
  productId,
  raw,
}: {
  productId: string;
  raw: RawParams;
}) {
  const warehouses = await getWarehouseOptions();
  const filterDefs = movementFilters(warehouses);
  const filters = parseFilters(raw, filterDefs);
  const { from, to } = dateBounds(filters.date);
  const listParams = parseListParams(raw, {
    sortable: MOVEMENT_SORTABLE,
    defaultSort: { field: "createdAt", dir: "desc" },
  });

  const { rows, total } = await getMovements({
    ...listParams,
    productId,
    type: selectedValues<StockMovementType>(filters.type),
    warehouseId: filters.warehouseId.values[0],
    dateFrom: from,
    dateTo: to,
  });

  // The loose sourceType/sourceId citations, resolved for this page in one
  // batch rather than one query per row.
  const sources = await getMovementSources(rows);

  return (
    <DataTable
      columns={productMovementColumns({ sources })}
      rows={rows}
      total={total}
      page={listParams.page}
      pageSize={listParams.pageSize}
      sort={listParams.sort}
      searchValue={listParams.q}
      getRowId={(row) => row.id}
      filters={filterDefs}
    />
  );
}
