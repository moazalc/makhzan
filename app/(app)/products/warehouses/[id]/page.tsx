import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Pencil } from "lucide-react";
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
  const canReadStock = can(user, "stock:read");

  // Header stats (products stocked, total quantity, weighted-avg purchase price).
  // Money here is base currency — stock value is a measurement, not a holding.
  const [summary, baseCurrency] = await Promise.all([
    canReadStock ? getWarehouseSummary(id) : null,
    getBaseCurrency(),
  ]);

  const locale = await getLocale();
  const t = (await getDictionary(locale)).warehouses;

  return (
    <div className="space-y-6">
      <Link
        href="/products/warehouses"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4 rtl:rotate-180" />
        {t.actions.back}
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">{record.name}</h1>
            {record.isDefault && <Badge variant="secondary">{t.default}</Badge>}
            <Badge variant={record.status === "ACTIVE" ? "secondary" : "outline"}>
              {record.status === "ACTIVE" ? t.status.active : t.status.archived}
            </Badge>
          </div>
          <p className="font-mono text-xs text-muted-foreground">{record.ref}</p>
          {(record.city || record.country) && (
            <p className="text-sm text-muted-foreground">
              {[record.city, countryName(record.country, locale) || null]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
          {summary && (
            <div className="flex flex-wrap gap-x-6 gap-y-1 pt-2">
              <Stat
                label={t.stock.summary.products}
                value={formatNumber(summary.productCount, locale)}
              />
              <Stat
                label={t.stock.summary.totalQuantity}
                value={formatNumber(summary.totalQuantity, locale, {
                  maximumFractionDigits: 3,
                })}
              />
              <Stat
                label={t.stock.summary.avgPurchasePrice}
                value={formatMoney(summary.avgPurchasePrice, baseCurrency, locale)}
              />
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          {canEdit && (
            <Link
              href={`/products/warehouses/${record.id}/edit`}
              className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
            >
              <Pencil />
              {t.actions.edit}
            </Link>
          )}
          {canArchive && record.status === "ACTIVE" && (
            <form action={archiveWarehouseAction.bind(null, record.id)}>
              <Button type="submit" variant="destructive" size="sm">
                {t.actions.archive}
              </Button>
            </form>
          )}
          {canArchive && record.status === "ARCHIVED" && (
            <form action={restoreWarehouseAction.bind(null, record.id)}>
              <Button type="submit" variant="outline" size="sm">
                {t.actions.restore}
              </Button>
            </form>
          )}
        </div>
      </div>

      {/* Tabs (URL-driven) */}
      <div className="flex gap-1 border-b border-foreground/10">
        <TabLink href={`/products/warehouses/${id}?tab=stock`} active={tab === "stock"}>
          {t.tabs.stock}
        </TabLink>
        <TabLink
          href={`/products/warehouses/${id}?tab=movements`}
          active={tab === "movements"}
        >
          {t.tabs.movements}
        </TabLink>
      </div>

      {tab === "stock" ? (
        <StockTab
          warehouseId={id}
          warehouseName={record.name}
          listParams={listParams}
          canReceive={canReceive}
        />
      ) : (
        <MovementsTab warehouseId={id} listParams={listParams} />
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-sm font-medium tabular-nums">{value}</p>
    </div>
  );
}

function TabLink({
  href,
  active,
  children,
}: {
  href: string;
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className={cn(
        "-mb-px border-b-2 px-4 py-2 text-sm font-medium transition-colors",
        active
          ? "border-foreground text-foreground"
          : "border-transparent text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </Link>
  );
}

async function StockTab({
  warehouseId,
  warehouseName,
  listParams,
  canReceive,
}: {
  warehouseId: string;
  warehouseName: string;
  listParams: ReturnType<typeof parseListParams>;
  canReceive: boolean;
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
      columns={stockColumns({ warehouses, baseCurrency })}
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
