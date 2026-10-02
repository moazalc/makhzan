import Link from "next/link";
import { withCatalogHeaders } from "@/lib/catalog-profile";
import { catalogProfile } from "@/lib/preferences";
import { notFound } from "next/navigation";
import { ArrowLeftRight, Pencil, Printer } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getCalendar } from "@/lib/calendar/calendar";
import { parseListParams } from "@/lib/list-params";
import { countryName } from "@/lib/countries";
import { formatDate, formatNumber, formatMoney, decimalToString } from "@/lib/format";
import { getBaseCurrency } from "@/lib/fx";
import type { StockMovementType } from "@/lib/generated/prisma/client";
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
import { movementFilters } from "@/modules/warehouses/filters";
import { stockColumns } from "@/modules/warehouses/stock-columns";
import { movementColumns } from "@/modules/warehouses/movement-columns";
import { ReceiveStockDialog } from "@/modules/warehouses/components/receive-stock-dialog";
import { ago } from "@/modules/third-parties/components/party-overview";
import { fill } from "@/components/dashboard/format";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { DataTable } from "@/components/data-table/data-table";
import {
  dateBounds,
  parseFilters,
  selectedValues,
} from "@/components/data-table/parse-filters";
import { StatusBadge } from "@/components/ui/status-badge";
import { ConfirmAction } from "@/components/ui/confirm-action";
import {
  Page,
  PageHeader,
  PageRef,
  PageTab,
  PageTabs,
} from "@/components/layout/page";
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
  const state = raw.state === "low" || raw.state === "out" ? raw.state : null;

  const user = await getCurrentUser();
  const canEdit = can(user, "warehouses:update");
  const canArchive = can(user, "warehouses:archive");
  const canReceive = can(user, "stock:adjust");
  const canTransfer = can(user, "stock:transfer");
  // Correcting a count is a separate grant from receiving goods — see the note
  // on `stock:adjust-count` in the permission catalog.
  const canAdjust = can(user, "stock:adjust-count");
  const canReadStock = can(user, "stock:read");

  const [summary, baseCurrency, products] = await Promise.all([
    canReadStock ? getWarehouseSummary(id) : null,
    getBaseCurrency(),
    canReceive ? getProductOptions() : Promise.resolve([]),
  ]);

  const locale = await getLocale();
  const calendar = await getCalendar();
  const dict = await getDictionary(locale);
  const t = dict.warehouses;
  const ts = t.stock.summary;
  const archived = record.status === "ARCHIVED";
  const place = [record.city, countryName(record.country, locale) || null]
    .filter(Boolean)
    .join(" · ");
  const base = `/products/warehouses/${id}`;
  const n = (v: number) => formatNumber(v, locale, { maximumFractionDigits: 0 });
  const now = new Date();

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

  const last = summary?.lastMovement ?? null;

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
            {canArchive && archived && (
              <form action={restoreWarehouseAction.bind(null, record.id)}>
                <Button type="submit" size="sm">
                  {t.actions.restore}
                </Button>
              </form>
            )}
            {canArchive && !archived && (
              <ConfirmAction
                action={archiveWarehouseAction.bind(null, record.id)}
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
            <Link
              href={`/products/warehouses/count-sheet?warehouse=${record.id}`}
              target="_blank"
              className={cn(buttonVariants({ variant: "ghost", size: "sm" }))}
            >
              <Printer />
              {dict.warehouses.countSheet.action}
            </Link>
            {canTransfer && !archived && (
              <Link
                href={`/products/warehouses/transfers/new?from=${record.id}`}
                className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
              >
                <ArrowLeftRight />
                {t.transferOut}
              </Link>
            )}
            {canReceive && !archived && (
              <ReceiveStockDialog
                warehouseId={record.id}
                warehouseName={record.name}
                products={productData}
                locale={locale}
              />
            )}
          </>
        }
      />

      {/* Money here is base currency — stock value is a measurement, not a
          holding. The old strip summed pieces, kilos and bottles into one
          "total quantity" and averaged cost across unrelated parts; neither
          answered anything. The value was computed and never shown. */}
      {summary && (
        <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(14rem,1fr))]">
          <Tile label={ts.value}>
            <div className="text-2xl font-semibold tabular-nums">
              {formatMoney(summary.totalCost, baseCurrency, locale)}
            </div>
            <p className={cn("text-sm", summary.uncosted > 0 ? "text-warning" : "text-muted-foreground")}>
              {summary.uncosted > 0
                ? fill(ts.uncosted, { n: n(summary.uncosted) })
                : ts.atCost}
            </p>
          </Tile>
          <Tile label={ts.partsInStock}>
            <div className="text-2xl font-semibold tabular-nums">{n(summary.productCount)}</div>
          </Tile>
          <Tile label={ts.needReorder} href={summary.belowMin + summary.outHere > 0 ? `${base}?state=${summary.belowMin > 0 ? "low" : "out"}` : null}>
            {summary.belowMin + summary.outHere === 0 ? (
              <div className="text-lg text-muted-foreground">{ts.allGood}</div>
            ) : (
              <>
                <div className={cn("text-2xl font-semibold tabular-nums", summary.belowMin > 0 && "text-warning")}>
                  {fill(ts.belowMin, { n: n(summary.belowMin) })}
                </div>
                {summary.outHere > 0 && (
                  <p className="text-sm text-destructive">{fill(ts.outHere, { n: n(summary.outHere) })}</p>
                )}
              </>
            )}
          </Tile>
          <Tile label={ts.lastMovement} href={last?.source?.href ?? null}>
            {last ? (
              <>
                <div className="truncate text-lg font-semibold">
                  {dict.warehouses.movements.types[last.type]}{" "}
                  <span dir="ltr" className="tabular-nums">
                    {Number(last.qtyDelta) > 0 ? "+" : ""}
                    {formatNumber(last.qtyDelta, locale, { maximumFractionDigits: 3 })}
                  </span>
                </div>
                <p className="truncate text-sm">
                  <bdi>{last.product.label}</bdi>
                </p>
                <p className="text-sm text-muted-foreground">
                  {last.source?.ref && <span className="font-mono">{last.source.ref} · </span>}
                  {ago(last.createdAt, now, dict.thirdParties.overview.ago, locale)}
                  <span className="sr-only"> {formatDate(last.createdAt, { locale, calendar })}</span>
                </p>
              </>
            ) : (
              <div className="text-lg text-muted-foreground">{ts.noMovement}</div>
            )}
          </Tile>
        </div>
      )}

      <PageTabs>
        <PageTab href={base} active={tab === "stock"}>
          {t.tabs.stock}
        </PageTab>
        <PageTab href={`${base}?tab=movements`} active={tab === "movements"}>
          {t.tabs.movements}
        </PageTab>
      </PageTabs>

      {tab === "stock" ? (
        <StockTab
          warehouseId={id}
          raw={raw}
          state={state}
          counts={summary ? { low: summary.belowMin, out: summary.outHere } : null}
          canAdjust={canAdjust}
        />
      ) : (
        <MovementsTab warehouseId={id} raw={raw} />
      )}
    </Page>
  );
}

function Tile({
  label,
  href,
  children,
}: {
  label: string;
  href?: string | null;
  children: React.ReactNode;
}) {
  const card = (
    <Card className={cn("h-full", href && "transition-colors group-hover:border-ring")}>
      <CardContent className="space-y-1 p-4">
        <div className="text-sm font-medium text-muted-foreground">{label}</div>
        {children}
      </CardContent>
    </Card>
  );
  return href ? (
    <Link href={href} className="group">
      {card}
    </Link>
  ) : (
    card
  );
}

type RawParams = Record<string, string | string[] | undefined>;

async function StockTab({
  warehouseId,
  raw,
  state,
  counts,
  canAdjust,
}: {
  warehouseId: string;
  raw: RawParams;
  state: "low" | "out" | null;
  counts: { low: number; out: number } | null;
  canAdjust: boolean;
}) {
  const listParams = parseListParams(raw, { sortable: [] });
  // Cost and stock-value columns are base-denominated (Phase 3.5).
  const baseCurrency = await getBaseCurrency();
  const [{ rows, total }, warehouses] = await Promise.all([
    getStockLevels({ ...listParams, warehouseId, state: state ?? undefined }),
    getWarehouseOptions(),
  ]);

  const locale = await getLocale();
  const t = (await getDictionary(locale)).warehouses.stock.states;
  const base = `/products/warehouses/${warehouseId}`;
  const chips: { key: "all" | "low" | "out"; href: string; count?: number }[] = [
    { key: "all", href: base },
    { key: "low", href: `${base}?state=low`, count: counts?.low },
    { key: "out", href: `${base}?state=out`, count: counts?.out },
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {chips.map((c) => {
          const active = (state ?? "all") === c.key;
          return (
            <Link
              key={c.key}
              href={c.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "rounded-full border px-3.5 py-1.5 text-sm transition-colors",
                active ? "border-foreground bg-foreground text-background" : "hover:border-ring",
              )}
            >
              {t[c.key]}
              {c.count !== undefined && c.count > 0 && (
                <span className={cn("ms-1.5 tabular-nums", active ? "opacity-80" : "text-muted-foreground")}>
                  {c.count}
                </span>
              )}
            </Link>
          );
        })}
      </div>
      <DataTable
        columns={withCatalogHeaders(
          stockColumns({ warehouses, baseCurrency, canAdjust }),
          await catalogProfile(),
        )}
        rows={rows}
        total={total}
        page={listParams.page}
        pageSize={listParams.pageSize}
        sort={listParams.sort}
        searchValue={listParams.q}
        getRowId={(row) => row.id}
        export={{ resource: "stock-levels", params: { warehouseId } }}
      />
    </div>
  );
}

async function MovementsTab({
  warehouseId,
  raw,
}: {
  warehouseId: string;
  raw: RawParams;
}) {
  // The register's own filters, minus the warehouse one — it is this page.
  const filterDefs = movementFilters([]).filter((f) => f.id !== "warehouseId");
  const filters = parseFilters(raw, filterDefs);
  const { from, to } = dateBounds(filters.date);
  const listParams = parseListParams(raw, {
    sortable: MOVEMENT_SORTABLE,
    defaultSort: { field: "createdAt", dir: "desc" },
  });
  const { rows, total } = await getMovements({
    ...listParams,
    warehouseId,
    type: selectedValues<StockMovementType>(filters.type),
    dateFrom: from,
    dateTo: to,
  });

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
      filters={filterDefs}
      export={{ resource: "stock-movements", params: { warehouseId } }}
    />
  );
}
