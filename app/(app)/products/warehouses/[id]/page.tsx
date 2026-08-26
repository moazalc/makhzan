import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil, Printer } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import { countryName } from "@/lib/countries";
import { formatNumber, formatMoney, decimalToString } from "@/lib/format";
import { getBaseCurrency } from "@/lib/fx";
import {
  getWarehouseById,
  getStockLevels,
  getMovements,
  getProductOptions,
  getWarehouseOptions,
  getWarehouseSummary,
} from "@/modules/warehouses/queries";
import {
  archiveWarehouseAction,
  restoreWarehouseAction,
} from "@/modules/warehouses/actions";
import { MOVEMENT_SORTABLE } from "@/modules/warehouses/service";
import { stockColumns } from "@/modules/warehouses/stock-columns";
import { movementColumns } from "@/modules/warehouses/movement-columns";
import { ReceiveStockDialog } from "@/modules/warehouses/components/receive-stock-dialog";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { DataTable } from "@/components/data-table/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { ConfirmAction } from "@/components/ui/confirm-action";
import {
  Page,
  PageHeader,
  PageRef,
  PageTab,
  PageTabs,
} from "@/components/layout/page";
import { SummaryItem, SummaryStrip } from "@/components/layout/detail";
import { cn } from "@/lib/utils";
import { guardPage } from "@/lib/rbac/guard";

export default async function WarehouseDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("warehouses:read");
  const { id } = await params;
  const raw = await searchParams;
  const record = await getWarehouseById(id);
  if (!record) notFound();

  const tab = raw.tab === "movements" ? "movements" : "stock";
  const listParams = parseListParams(raw, {
    sortable: MOVEMENT_SORTABLE,
    defaultSort: { field: "createdAt", dir: "desc" },
  });

  const user = await getCurrentUser();
  const canEdit = can(user, "warehouses:update");
  const canArchive = can(user, "warehouses:archive");
  const canReceive = can(user, "stock:adjust");
  // Correcting a count is a separate grant from receiving goods — see the note
  // on `stock:adjust-count` in the permission catalog.
  const canAdjust = can(user, "stock:adjust-count");
  const canReadStock = can(user, "stock:read");

  // Header stats (products stocked, total quantity, weighted-avg purchase price).
  // Money here is base currency — stock value is a measurement, not a holding.
  const [summary, baseCurrency] = await Promise.all([
    canReadStock ? getWarehouseSummary(id) : null,
    getBaseCurrency(),
  ]);

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.warehouses;
  const archived = record.status === "ARCHIVED";
  const place = [record.city, countryName(record.country, locale) || null]
    .filter(Boolean)
    .join(" · ");

  return (
    <Page>
      <PageHeader
        title={record.name}
        breadcrumbs={[{ label: record.name }]}
        badge={
          <>
            {record.isDefault && <Badge variant="secondary">{t.default}</Badge>}
            <StatusBadge
              tone={archived ? "neutral" : "success"}
              label={archived ? t.status.archived : t.status.active}
              strike={archived}
            />
          </>
        }
        meta={
          <>
            <PageRef>{record.ref}</PageRef>
            {place && <p className="text-sm text-muted-foreground">{place}</p>}
          </>
        }
        actions={
          <>
            <Link
              href={`/products/warehouses/count-sheet?warehouse=${record.id}`}
              target="_blank"
              className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
            >
              <Printer />
              {dict.warehouses.countSheet.action}
            </Link>
            {canEdit && (
              <Link
                href={`/products/warehouses/${record.id}/edit`}
                className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
              >
                <Pencil />
                {t.actions.edit}
              </Link>
            )}
            {canArchive && !archived && (
              <ConfirmAction
                action={archiveWarehouseAction.bind(null, record.id)}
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
              <form action={restoreWarehouseAction.bind(null, record.id)}>
                <Button type="submit" size="sm">
                  {t.actions.restore}
                </Button>
              </form>
            )}
          </>
        }
      />

      {/* Money here is base currency — stock value is a measurement, not a
          holding, so it is never shown in a per-warehouse currency. */}
      {summary && (
        <SummaryStrip>
          <SummaryItem
            label={t.stock.summary.products}
            value={formatNumber(summary.productCount, locale)}
          />
          <SummaryItem
            label={t.stock.summary.totalQuantity}
            value={formatNumber(summary.totalQuantity, locale, {
              maximumFractionDigits: 3,
            })}
          />
          <SummaryItem
            label={t.stock.summary.avgPurchasePrice}
            value={formatMoney(summary.avgPurchasePrice, baseCurrency, locale)}
          />
        </SummaryStrip>
      )}

      <PageTabs>
        <PageTab href={`/products/warehouses/${id}?tab=stock`} active={tab === "stock"}>
          {t.tabs.stock}
        </PageTab>
        <PageTab
          href={`/products/warehouses/${id}?tab=movements`}
          active={tab === "movements"}
        >
          {t.tabs.movements}
        </PageTab>
      </PageTabs>

      {tab === "stock" ? (
        <StockTab
          warehouseId={id}
          warehouseName={record.name}
          listParams={listParams}
          canReceive={canReceive}
          canAdjust={canAdjust}
        />
      ) : (
        <MovementsTab warehouseId={id} listParams={listParams} />
      )}
    </Page>
  );
}

async function StockTab({
  warehouseId,
  warehouseName,
  listParams,
  canReceive,
  canAdjust,
}: {
  warehouseId: string;
  warehouseName: string;
  listParams: ReturnType<typeof parseListParams>;
  canReceive: boolean;
  canAdjust: boolean;
}) {
  // Cost and stock-value columns are base-denominated (Phase 3.5), so the tab
  // needs the books' currency of its own — it is a separate async component.
  const baseCurrency = await getBaseCurrency();
  const [{ rows, total }, products, warehouses] = await Promise.all([
    getStockLevels({ ...listParams, warehouseId }),
    canReceive ? getProductOptions() : Promise.resolve([]),
    getWarehouseOptions(),
  ]);

  const locale = await getLocale();

  // Flatten Decimals/relations to strings — they can't cross to the client dialog.
  const productData = products.map((p) => ({
    id: p.id,
    ref: p.ref,
    label: p.label,
    unit: p.unit,
    oemNumber: p.oemNumber,
    alternativeNumber: p.alternativeNumber,
    carName: p.carName,
    manufacturer: p.manufacturer?.name ?? null,
    price: decimalToString(p.retailPrice ?? p.sellPrice ?? 0),
    currency: p.currency ?? "LYD",
  }));

  return (
    <DataTable
      columns={stockColumns({ warehouses, baseCurrency, canAdjust })}
      rows={rows}
      total={total}
      page={listParams.page}
      pageSize={listParams.pageSize}
      sort={listParams.sort}
      searchValue={listParams.q}
      getRowId={(row) => row.id}
      export={{ resource: "stock-levels", params: { warehouseId } }}
      toolbar={
        canReceive ? (
          <ReceiveStockDialog
            warehouseId={warehouseId}
            warehouseName={warehouseName}
            products={productData}
            locale={locale}
          />
        ) : undefined
      }
    />
  );
}

async function MovementsTab({
  warehouseId,
  listParams,
}: {
  warehouseId: string;
  listParams: ReturnType<typeof parseListParams>;
}) {
  const { rows, total } = await getMovements({ ...listParams, warehouseId });

  return (
    <DataTable
      columns={movementColumns({ showWarehouse: false })}
      rows={rows}
      total={total}
      page={listParams.page}
      pageSize={listParams.pageSize}
      sort={listParams.sort}
      searchValue={listParams.q}
      getRowId={(row) => row.id}
      export={{ resource: "stock-movements", params: { warehouseId } }}
    />
  );
}
