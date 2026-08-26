import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import {
  formatNumber,
  formatMoney,
  decimalToString,
  decimalToNumber,
} from "@/lib/format";
import { countryName } from "@/lib/countries";
import { getBaseCurrency } from "@/lib/fx";
import { getProductById } from "@/modules/products/queries";
import {
  getProductStock,
  getProductStockLevels,
  getMovements,
  getMovementSources,
  getWarehouseOptions,
} from "@/modules/warehouses/queries";
import { getProductInvoiceLines } from "@/modules/invoices/queries";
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
import { currentRateOrNull } from "@/lib/fx";
import type {
  Currency,
  InvoiceDirection,
  InvoiceStatus,
  InvoiceType,
  StockMovementType,
} from "@/lib/generated/prisma/client";
import { ProductStockSummary } from "@/modules/warehouses/components/product-stock-summary";
import { archiveProductAction, restoreProductAction } from "@/modules/products/actions";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { ConfirmAction } from "@/components/ui/confirm-action";
import {
  Page,
  PageHeader,
  PageRef,
  PageTab,
  PageTabs,
} from "@/components/layout/page";
import {
  DetailColumns,
  DetailGrid,
  DetailRow,
  DetailValue,
  SectionCard,
  SummaryItem,
  SummaryStrip,
} from "@/components/layout/detail";
import { cn } from "@/lib/utils";
import { guardPage } from "@/lib/rbac/guard";
import { AttachmentsCard } from "@/modules/attachments/components/attachments-card";
import { getAttachmentsTab } from "@/modules/attachments/tab";
import { listProductPhotos } from "@/modules/products/photos";

export default async function ProductDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  // Only read for `?tab=`. The page was already dynamic (it resolves a user),
  // so this does not change how it renders.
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
  // Correcting a count is its own grant, separate from receiving goods — see
  // the note on `stock:adjust-count` in the permission catalog.
  const canAdjust = can(user, "stock:adjust-count");

  // DOCUMENTS only — a datasheet, a supplier's catalogue page. The photos are
  // not here: they are shown on the Identification panel and edited on the
  // form, so counting them in this tab would promise files the panel behind it
  // does not list. The bar is suppressed entirely when there is no second tab
  // to reach — for a viewer who can neither see a document nor add one, a lone
  // "Details" tab would be a control that does nothing.
  const docs = await getAttachmentsTab("Product", id, "DOCUMENT");
  const photos = await listProductPhotos(id);

  // Five tabs now, three of them gated. A `?tab=` the viewer may not open falls
  // back to Details rather than 404ing — a link shared with a colleague who has
  // narrower permissions should land somewhere, not leak which tabs exist.
  const tabsAvailable = {
    details: true,
    invoices: canReadInvoices,
    warehouses: canReadStock,
    movement: canReadStock,
    documents: docs.show,
  } as const;
  type TabId = keyof typeof tabsAvailable;
  const requested = typeof raw.tab === "string" ? raw.tab : "details";
  const tab: TabId =
    requested in tabsAvailable && tabsAvailable[requested as TabId]
      ? (requested as TabId)
      : "details";

  // Per-warehouse stock breakdown (only when the viewer may read stock).
  const stock = canReadStock ? await getProductStock(id) : null;
  const stockBreakdown =
    stock?.levels.map((l) => ({
      id: l.warehouse.id,
      ref: l.warehouse.ref,
      name: l.warehouse.name,
      quantity: decimalToString(l.quantity),
    })) ?? [];

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.products;
  const units = t.units as Record<string, string>;
  const unitLabel = units[record.unit] ?? "";
  const enumLabel = (map: Record<string, string>, v: string | null) =>
    v ? (map[v] ?? v) : null;

  // "value unit" for a measurement, or null for the empty placeholder.
  const measure = (value: unknown, unit: string | null) => {
    if (value === null || value === undefined) return null;
    return `${formatNumber(value as number, locale, { maximumFractionDigits: 3 })}${
      unit ? ` ${units[unit] ?? unit}` : ""
    }`;
  };

  const archived = record.status === "ARCHIVED";

  // The one figure a stock page exists to answer, and whether it's a problem.
  const onHand = stock ? decimalToNumber(stock.total) : null;
  const minStock = decimalToNumber(record.minStock);
  const belowMin = onHand !== null && minStock !== null && onHand < minStock;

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
        meta={<PageRef>{record.ref}</PageRef>}
        actions={
          <>
            {canEdit && (
              <Link
                href={`/products/${record.id}/edit`}
                className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
              >
                <Pencil />
                {t.actions.edit}
              </Link>
            )}
            {canArchive && !archived && (
              <ConfirmAction
                action={archiveProductAction.bind(null, record.id)}
                tone="destructive"
                title={dict.common.archiveTitle}
                body={dict.common.archiveBody}
                confirmLabel={t.actions.archive}
              >
                <Button variant="outline" size="sm">
                  {t.actions.archive}
                </Button>
              </ConfirmAction>
            )}
            {canArchive && archived && (
              <form action={restoreProductAction.bind(null, record.id)}>
                <Button type="submit" size="sm">
                  {t.actions.restore}
                </Button>
              </form>
            )}
          </>
        }
      />

      {/* The figures the page exists to answer, before any scrolling. */}
      <SummaryStrip>
        {stock && (
          <SummaryItem
            label={dict.warehouses.stock.title}
            value={`${formatNumber(onHand ?? 0, locale)}${unitLabel ? ` ${unitLabel}` : ""}`}
            tone={belowMin ? "warning" : "default"}
            hint={
              minStock !== null
                ? `${t.fields.minStock}: ${formatNumber(minStock, locale)}`
                : undefined
            }
          />
        )}
        {/* Each price carries the margin it is standing on, because the two
            numbers side by side were the whole gap: a price with no stated
            policy cannot be checked, and "what are we making on this?" had no
            answer anywhere in the app. */}
        <SummaryItem
          label={t.fields.sellPrice}
          value={formatMoney(record.sellPrice, record.currency, locale)}
          hint={
            record.bulkMarginPct
              ? `${t.fields.bulkMarginPct}: ${formatNumber(Number(record.bulkMarginPct), locale)}`
              : undefined
          }
        />
        <SummaryItem
          label={t.fields.retailPrice}
          value={formatMoney(record.retailPrice, record.currency, locale)}
          hint={
            record.retailMarginPct
              ? `${t.fields.retailMarginPct}: ${formatNumber(Number(record.retailMarginPct), locale)}`
              : undefined
          }
        />
        {/* Cost is base; price is policy. `record.currency` labels the sell and
            retail prices only — the cost has one denomination. */}
        <SummaryItem
          label={t.fields.costPriceBase}
          value={formatMoney(record.costPriceBase, baseCurrency, locale)}
          tone="muted"
        />
      </SummaryStrip>

      {/* One available tab is no tab bar — the rule the Documents tab already
          followed, now asked of the whole set. */}
      {Object.values(tabsAvailable).filter(Boolean).length > 1 && (
        <PageTabs>
          <PageTab href={`/products/${record.id}`} active={tab === "details"}>
            {dict.common.tabs.details}
          </PageTab>
          {tabsAvailable.invoices && (
            <PageTab
              href={`/products/${record.id}?tab=invoices`}
              active={tab === "invoices"}
            >
              {dict.common.tabs.invoices}
            </PageTab>
          )}
          {tabsAvailable.warehouses && (
            <PageTab
              href={`/products/${record.id}?tab=warehouses`}
              active={tab === "warehouses"}
            >
              {dict.common.tabs.warehouses}
            </PageTab>
          )}
          {tabsAvailable.movement && (
            <PageTab
              href={`/products/${record.id}?tab=movement`}
              active={tab === "movement"}
            >
              {dict.common.tabs.movement}
            </PageTab>
          )}
          {tabsAvailable.documents && (
            <PageTab
              href={`/products/${record.id}?tab=documents`}
              active={tab === "documents"}
              count={docs.count}
            >
              {dict.common.tabs.documents}
            </PageTab>
          )}
        </PageTabs>
      )}

      {tab === "details" && (
      <DetailColumns
        main={
          <>
            <SectionCard title={t.sections.identity}>
              {/* The pictures ARE identifying data for a spare part — the box
                  and the label are what someone matches against in the yard —
                  so they sit at the top of this panel rather than in a tab.
                  Read-only: photos are edited on the product form, which is the
                  one place they can be added, and it is one click away. */}
              {photos.length > 0 && (
                <ul className="mb-4 flex flex-wrap gap-2">
                  {photos.map((photo) => (
                    <li key={photo.id}>
                      <a
                        href={`/api/files/${photo.id}`}
                        target="_blank"
                        rel="noreferrer"
                        title={photo.caption ?? photo.originalName}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={`/api/files/${photo.id}?v=thumb`}
                          alt={photo.caption ?? photo.originalName}
                          loading="lazy"
                          className="size-20 rounded-md bg-muted object-cover ring-1 ring-foreground/10"
                        />
                      </a>
                    </li>
                  ))}
                </ul>
              )}

              <DetailGrid>
                <DetailValue label={t.fields.labelEn} value={record.labelEn} />
                <DetailValue
                  label={t.fields.alternativeNumber}
                  value={record.alternativeNumber}
                  mono
                />
                <DetailValue label={t.fields.oemNumber} value={record.oemNumber} mono />
                <DetailValue label={t.fields.barcode} value={record.barcode} mono />
                <DetailValue label={t.fields.description} value={record.description} />
              </DetailGrid>
            </SectionCard>

            <SectionCard title={t.sections.classification}>
              <DetailGrid>
                <DetailValue
                  label={t.fields.nature}
                  value={enumLabel(t.nature as Record<string, string>, record.nature)}
                />
                <DetailValue
                  label={t.fields.manufacturer}
                  value={record.manufacturer?.name ?? null}
                />
                <DetailValue
                  label={t.fields.country}
                  value={countryName(record.country, locale) || null}
                />
                <DetailRow label={t.fields.categories}>
                  {record.categories.length ? (
                    <span className="flex flex-wrap gap-1">
                      {record.categories.map((c) => (
                        <Badge key={c.categoryId} variant="outline">
                          {c.category.name}
                        </Badge>
                      ))}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">{t.noValue}</span>
                  )}
                </DetailRow>
              </DetailGrid>
            </SectionCard>

            <SectionCard title={t.sections.pricing}>
              <DetailGrid>
                <DetailValue label={t.fields.currency} value={record.currency} />
                <DetailValue
                  label={t.fields.taxRate}
                  value={formatNumber(record.taxRate, locale)}
                />
                <DetailValue
                  label={t.fields.unit}
                  value={enumLabel(t.unit as Record<string, string>, record.unit)}
                />
                <DetailValue
                  label={t.fields.minStock}
                  value={formatNumber(record.minStock, locale)}
                />
                <DetailValue
                  label={t.fields.maxStock}
                  value={formatNumber(record.maxStock, locale)}
                />
              </DetailGrid>
            </SectionCard>

            <SectionCard title={t.sections.vehicle}>
              <DetailGrid>
                <DetailValue label={t.fields.carName} value={record.carName} />
                <DetailValue
                  label={t.fields.position}
                  value={enumLabel(t.position as Record<string, string>, record.position)}
                />
                <DetailValue
                  label={t.fields.side}
                  value={enumLabel(t.side as Record<string, string>, record.side)}
                />
                <DetailValue label={t.fields.boxType} value={record.boxType} />
              </DetailGrid>
            </SectionCard>

            <SectionCard title={t.sections.measurements}>
              <DetailGrid>
                <DetailValue
                  label={t.fields.size}
                  value={measure(record.size, record.sizeUnit)}
                />
                <DetailValue
                  label={t.fields.volume}
                  value={measure(record.volume, record.volumeUnit)}
                />
                <DetailValue
                  label={t.fields.weight}
                  value={measure(record.weight, record.weightUnit)}
                />
                <DetailValue
                  label={t.fields.area}
                  value={measure(record.area, record.areaUnit)}
                />
              </DetailGrid>
            </SectionCard>
          </>
        }
        aside={
          <>
            {stock && (
              <SectionCard title={dict.warehouses.stock.title}>
                <ProductStockSummary
                  total={decimalToString(stock.total)}
                  unitLabel={unitLabel}
                  minStock={record.minStock != null ? decimalToString(record.minStock) : null}
                  breakdown={stockBreakdown}
                />
              </SectionCard>
            )}

            {(record.notePublic || record.notePrivate) && (
              <SectionCard title={t.sections.notes}>
                <DetailGrid columns={1}>
                  <DetailValue label={t.fields.notePublic} value={record.notePublic} />
                  <DetailValue label={t.fields.notePrivate} value={record.notePrivate} />
                </DetailGrid>
              </SectionCard>
            )}
          </>
        }
      />
      )}

      {tab === "invoices" && (
        <InvoicesTab productId={record.id} raw={raw} baseCurrency={baseCurrency} />
      )}

      {tab === "warehouses" && (
        <WarehousesTab
          productId={record.id}
          raw={raw}
          baseCurrency={baseCurrency}
          product={record}
          canAdjust={canAdjust}
        />
      )}

      {tab === "movement" && <MovementTab productId={record.id} raw={raw} />}

      {/* Photos of the part, the box and the label. Renders itself away for a
          viewer without `products:read`. */}
      {tab === "documents" && (
        <AttachmentsCard
          entityType="Product"
          entityId={record.id}
          kind="DOCUMENT"
          revalidate={`/products/${record.id}`}
          chrome="bare"
        />
      )}
    </Page>
  );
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
  canAdjust,
}: {
  productId: string;
  raw: RawParams;
  baseCurrency: string;
  product: ProductRecord;
  canAdjust: boolean;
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

  // The Adjust picker offers EVERY active warehouse, not just the ones on this
  // page of the table — a product that has never been stocked anywhere has no
  // rows at all, and an opening count is exactly the correction it needs. The
  // quantities come from the unpaged breakdown so page 2 does not offer a
  // warehouse a stale figure.
  const [pickable, breakdown] = canAdjust
    ? await Promise.all([getWarehouseOptions(), getProductStock(productId)])
    : [[], null];
  const onHandOf = new Map(
    breakdown?.levels.map((l) => [l.warehouse.id, decimalToString(l.quantity)]) ?? [],
  );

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
        toolbar={
          canAdjust ? (
            <AdjustStockMenu
              productId={productId}
              productLabel={product.label}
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
          ) : undefined
        }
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
