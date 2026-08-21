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
import { getProductStock } from "@/modules/warehouses/queries";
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

  // DOCUMENTS only — a datasheet, a supplier's catalogue page. The photos are
  // not here: they are shown on the Identification panel and edited on the
  // form, so counting them in this tab would promise files the panel behind it
  // does not list. The bar is suppressed entirely when there is no second tab
  // to reach — for a viewer who can neither see a document nor add one, a lone
  // "Details" tab would be a control that does nothing.
  const docs = await getAttachmentsTab("Product", id, "DOCUMENT");
  const photos = await listProductPhotos(id);
  const tab = raw.tab === "documents" && docs.show ? "documents" : "details";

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

      {docs.show && (
        <PageTabs>
          <PageTab href={`/products/${record.id}`} active={tab === "details"}>
            {dict.common.tabs.details}
          </PageTab>
          <PageTab
            href={`/products/${record.id}?tab=documents`}
            active={tab === "documents"}
            count={docs.count}
          >
            {dict.common.tabs.documents}
          </PageTab>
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
