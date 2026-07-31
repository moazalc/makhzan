import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Pencil } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import { formatNumber, formatMoney, decimalToString } from "@/lib/format";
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
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { guardPage } from "@/lib/rbac/guard";

export default async function ProductDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("products:read");
  const { id } = await params;
  const record = await getProductById(id);
  if (!record) notFound();
  const baseCurrency = await getBaseCurrency();

  const user = await getCurrentUser();
  const canEdit = can(user, "products:update");
  const canArchive = can(user, "products:archive");
  const canReadStock = can(user, "stock:read");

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
  const enumLabel = (map: Record<string, string>, v: string | null) =>
    v ? (map[v] ?? v) : null;

  // "value unit" for a measurement, or the empty placeholder.
  const measure = (value: unknown, unit: string | null) => {
    if (value === null || value === undefined) return null;
    return `${formatNumber(value as number, locale, { maximumFractionDigits: 3 })}${
      unit ? ` ${units[unit] ?? unit}` : ""
    }`;
  };

  return (
    <div className="max-w-3xl space-y-6">
      <Link
        href="/products"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4 rtl:rotate-180" />
        {t.actions.back}
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">{record.label}</h1>
            <Badge variant={record.status === "ACTIVE" ? "secondary" : "outline"}>
              {record.status === "ACTIVE" ? t.status.active : t.status.archived}
            </Badge>
          </div>
          <p className="font-mono text-xs text-muted-foreground">{record.ref}</p>
        </div>

        <div className="flex items-center gap-2">
          {canEdit && (
            <Link
              href={`/products/${record.id}/edit`}
              className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
            >
              <Pencil />
              {t.actions.edit}
            </Link>
          )}
          {canArchive && record.status === "ACTIVE" && (
            <form action={archiveProductAction.bind(null, record.id)}>
              <Button type="submit" variant="destructive" size="sm">
                {t.actions.archive}
              </Button>
            </form>
          )}
          {canArchive && record.status === "ARCHIVED" && (
            <form action={restoreProductAction.bind(null, record.id)}>
              <Button type="submit" variant="outline" size="sm">
                {t.actions.restore}
              </Button>
            </form>
          )}
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t.sections.identity}</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
            <Value label={t.fields.labelEn} value={record.labelEn} dict={dict} />
            <Value label={t.fields.alternativeNumber} value={record.alternativeNumber} dict={dict} mono />
            <Value label={t.fields.oemNumber} value={record.oemNumber} dict={dict} mono />
            <Value label={t.fields.barcode} value={record.barcode} dict={dict} mono />
            <Value label={t.fields.description} value={record.description} dict={dict} />
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t.sections.classification}</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
            <Value label={t.fields.nature} value={enumLabel(t.nature as Record<string, string>, record.nature)} dict={dict} />
            <Value label={t.fields.manufacturer} value={record.manufacturer?.name ?? null} dict={dict} />
            <Value label={t.fields.country} value={countryName(record.country, locale) || null} dict={dict} />
            <Row label={t.fields.categories}>
              {record.categories.length ? (
                <span className="flex flex-wrap gap-1">
                  {record.categories.map((c) => (
                    <Badge key={c.categoryId} variant="outline">{c.category.name}</Badge>
                  ))}
                </span>
              ) : (
                dict.products.noValue
              )}
            </Row>
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t.sections.pricing}</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
            <Value label={t.fields.currency} value={record.currency} dict={dict} />
            <Value label={t.fields.sellPrice} value={formatMoney(record.sellPrice, record.currency, locale)} dict={dict} />
            <Value label={t.fields.retailPrice} value={formatMoney(record.retailPrice, record.currency, locale)} dict={dict} />
            {/* Cost is base; price is policy. `record.currency` labels the sell
                and retail prices only — the cost has one denomination. */}
            <Value label={t.fields.costPriceBase} value={formatMoney(record.costPriceBase, baseCurrency, locale)} dict={dict} />
            <Value label={t.fields.taxRate} value={formatNumber(record.taxRate, locale)} dict={dict} />
            <Value label={t.fields.unit} value={enumLabel(t.unit as Record<string, string>, record.unit)} dict={dict} />
            <Value label={t.fields.minStock} value={formatNumber(record.minStock, locale)} dict={dict} />
            <Value label={t.fields.maxStock} value={formatNumber(record.maxStock, locale)} dict={dict} />
          </dl>
        </CardContent>
      </Card>

      {stock && (
        <Card>
          <CardHeader>
            <CardTitle>{dict.warehouses.stock.title}</CardTitle>
          </CardHeader>
          <CardContent>
            <ProductStockSummary
              total={decimalToString(stock.total)}
              unitLabel={(t.unit as Record<string, string>)[record.unit] ?? ""}
              minStock={record.minStock != null ? decimalToString(record.minStock) : null}
              breakdown={stockBreakdown}
            />
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{t.sections.measurements}</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
            <Value label={t.fields.size} value={measure(record.size, record.sizeUnit)} dict={dict} />
            <Value label={t.fields.volume} value={measure(record.volume, record.volumeUnit)} dict={dict} />
            <Value label={t.fields.weight} value={measure(record.weight, record.weightUnit)} dict={dict} />
            <Value label={t.fields.area} value={measure(record.area, record.areaUnit)} dict={dict} />
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t.sections.vehicle}</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
            <Value label={t.fields.carName} value={record.carName} dict={dict} />
            <Value label={t.fields.position} value={enumLabel(t.position as Record<string, string>, record.position)} dict={dict} />
            <Value label={t.fields.side} value={enumLabel(t.side as Record<string, string>, record.side)} dict={dict} />
            <Value label={t.fields.boxType} value={record.boxType} dict={dict} />
          </dl>
        </CardContent>
      </Card>

      {(record.notePublic || record.notePrivate) && (
        <Card>
          <CardHeader>
            <CardTitle>{t.sections.notes}</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
              <Value label={t.fields.notePublic} value={record.notePublic} dict={dict} />
              <Value label={t.fields.notePrivate} value={record.notePrivate} dict={dict} />
            </dl>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  );
}

function Value({
  label,
  value,
  dict,
  mono,
}: {
  label: string;
  value: string | null;
  dict: Dictionary;
  mono?: boolean;
}) {
  return (
    <Row label={label}>
      <span className={mono ? "font-mono text-xs" : undefined}>
        {value || dict.products.noValue}
      </span>
    </Row>
  );
}
