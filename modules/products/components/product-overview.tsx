import { MoneyPair } from "@/components/ui/money-pair";
import { worthAtDocument } from "@/lib/main-money";
import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight, ImagePlus, Lock, Repeat } from "lucide-react";
import { Prisma } from "@/lib/generated/prisma/client";
import type { Locale } from "@/lib/i18n/config";
import type { Calendar } from "@/lib/calendar/config";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import { Card, CardContent } from "@/components/ui/card";
import { SectionCard } from "@/components/layout/detail";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { TrendChart } from "@/components/dashboard/trend-chart";
import { fill, monthName } from "@/components/dashboard/format";
import { ago } from "@/modules/third-parties/components/party-overview";
import { marginFromPrice } from "@/modules/products/pricing";
import type { ProductPulse } from "@/modules/warehouses/product-pulse";
import type { LastProductPurchase } from "@/modules/invoices/service";

// ---------------------------------------------------------------------------
// The product page's Overview tab (2026-09-22 redesign): how much is on the
// shelf and how fast it leaves, what it sells for and what that makes, and
// what we last paid for it — with the photos and the filled-in specs beside.
//
// Every card is a pure function of data the page fetched behind its own
// permission gate; a card whose data is null is simply not rendered.
// ---------------------------------------------------------------------------

type T = Dictionary["products"]["overview"];
type Ago = Dictionary["thirdParties"]["overview"]["ago"];

const DAYS_PER_WEEK = 7;

/**
 * Roughly how many weeks what is on hand lasts at the recent rate of sale.
 * Null when there is nothing to divide: nothing on hand, or nothing sold in
 * the window (a part that has not sold has no rate, not an infinite cover).
 */
export function weeksOfCover(onHand: number, soldLately: number, windowDays: number): number | null {
  if (onHand <= 0 || soldLately <= 0 || windowDays <= 0) return null;
  const perWeek = (soldLately / windowDays) * DAYS_PER_WEEK;
  return onHand / perWeek;
}

export type PriceMargin =
  | { kind: "known"; pct: Prisma.Decimal; belowCost: boolean }
  | { kind: "noCost" }
  | { kind: "noRate" }
  | { kind: "noPrice" };

/**
 * The margin a list price actually stands on today — over cost, the same
 * reading as the pricing policy (see ../pricing.ts), so the two sit side by
 * side without a conversion in the reader's head.
 *
 * Both are in dollars; a price still listed in another currency is restated at
 * TODAY's rate first. With no rate on file the margin is unknown, not "the price
 * in dinars over the cost in dollars".
 */
export function priceMargin({
  price,
  rate,
  cost,
}: {
  price: Prisma.Decimal | null;
  /** 1 of this price's currency = `rate` dollars; null when no rate is on file. */
  rate: Prisma.Decimal | null;
  cost: Prisma.Decimal | null;
}): PriceMargin {
  if (price == null) return { kind: "noPrice" };
  if (cost == null || cost.lessThanOrEqualTo(0)) return { kind: "noCost" };
  if (rate == null) return { kind: "noRate" };
  const pct = marginFromPrice(cost, price.times(rate))!;
  return { kind: "known", pct, belowCost: pct.lessThan(0) };
}

// --- Tiles ---------------------------------------------------------------------

function Tile({
  href,
  label,
  children,
}: {
  href?: string | null;
  label: string;
  children: React.ReactNode;
}) {
  const card = (
    <Card className={cn("h-full", href && "transition-colors group-hover:border-ring")}>
      <CardContent className="space-y-1.5 p-4">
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

const big = "text-2xl font-semibold tabular-nums";
const small = "text-sm text-muted-foreground";

export function TileRow({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(14rem,1fr))]">
      {children}
    </div>
  );
}

export function StockTile({
  onHand,
  unitLabel,
  minStock,
  maxStock,
  warehouses,
  href,
  locale,
  t,
}: {
  onHand: number;
  unitLabel: string;
  minStock: number | null;
  maxStock: number | null;
  warehouses: { id: string; name: string; quantity: number }[];
  href: string;
  locale: Locale;
  t: T;
}) {
  const n = (v: number) => formatNumber(v, locale, { maximumFractionDigits: 3 });
  const low = minStock !== null && onHand < minStock;
  // The bar needs a full scale to mean anything: the max if one is set, else
  // twice the minimum, so the minimum tick lands in the middle.
  const scale = maxStock ?? (minStock ? minStock * 2 : null);
  const stocked = warehouses.filter((w) => w.quantity !== 0);

  return (
    <Tile href={href} label={t.onHand}>
      <div className="flex items-baseline gap-2">
        <span className={cn(big, low && "text-warning", onHand <= 0 && "text-destructive")}>
          {n(onHand)}
        </span>
        {unitLabel && <span className={small}>{unitLabel}</span>}
        {low && <StatusBadge tone="warning" label={t.low} />}
      </div>
      {scale !== null && scale > 0 && (
        <div className="relative h-2 rounded-full bg-muted" aria-hidden>
          <div
            className={cn("h-full rounded-full", low ? "bg-warning" : "bg-success")}
            style={{ width: `${Math.min(100, Math.max(0, (onHand / scale) * 100))}%` }}
          />
          {minStock !== null && (
            <div
              className="absolute -top-0.5 h-3 w-0.5 bg-foreground/60"
              style={{ insetInlineStart: `${Math.min(100, (minStock / scale) * 100)}%` }}
            />
          )}
        </div>
      )}
      {minStock !== null && (
        <p className={small}>
          {maxStock !== null
            ? fill(t.minMax, { min: n(minStock), max: n(maxStock) })
            : fill(t.min, { min: n(minStock) })}
        </p>
      )}
      {/* Written out, not behind a hover: a tooltip is unreachable on a phone,
          which is where "is it in the yard or the shop?" gets asked. */}
      <p className="text-sm">
        {stocked.length === 0 ? (
          <span className="text-muted-foreground">{t.notStocked}</span>
        ) : (
          stocked.map((w, i) => (
            <span key={w.id}>
              {i > 0 && <span className="text-muted-foreground"> · </span>}
              <bdi>{w.name}</bdi> <span className="font-medium tabular-nums">{n(w.quantity)}</span>
            </span>
          ))
        )}
      </p>
    </Tile>
  );
}

export function PriceTile({
  currency,
  retail,
  bulk,
  targets,
  locked,
  href,
  locale,
  t,
}: {
  currency: string;
  retail: { price: Prisma.Decimal | null; margin: PriceMargin };
  bulk: { price: Prisma.Decimal | null; margin: PriceMargin };
  /** The policy each tier is priced against, as a percentage over cost. */
  targets: { retail: Prisma.Decimal | null; bulk: Prisma.Decimal | null };
  locked: boolean;
  href?: string | null;
  locale: Locale;
  t: T;
}) {
  const pct = (v: Prisma.Decimal) => formatNumber(v, locale, { maximumFractionDigits: 1 });
  const marginLine = (m: PriceMargin, target: Prisma.Decimal | null) => {
    if (m.kind === "noCost") return <span className={small}>{t.noCost}</span>;
    if (m.kind === "noRate") return <span className={small}>{fill(t.noRate, { currency })}</span>;
    if (m.kind === "noPrice") return null;
    return (
      <span className={cn("text-sm", m.belowCost ? "font-medium text-destructive" : "text-muted-foreground")}>
        {m.belowCost ? t.belowCost : fill(t.onCost, { pct: pct(m.pct) })}
        {!m.belowCost && target !== null && (
          <span className="text-muted-foreground"> · {fill(t.target, { pct: pct(target) })}</span>
        )}
      </span>
    );
  };

  return (
    <Tile href={href} label={t.price}>
      <div className="flex items-baseline gap-2">
        <span className={big}>{formatMoney(retail.price, currency, locale)}</span>
        <span className={small}>{t.retail}</span>
      </div>
      <div>{marginLine(retail.margin, targets.retail)}</div>
      <div className="flex items-baseline gap-2 pt-1">
        <span className="font-semibold tabular-nums">{formatMoney(bulk.price, currency, locale)}</span>
        <span className={small}>{t.bulk}</span>
      </div>
      <div>{marginLine(bulk.margin, targets.bulk)}</div>
      {locked && (
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <Lock className="size-3.5" />
          {t.locked}
        </p>
      )}
    </Tile>
  );
}

export function SoldTile({
  pulse,
  onHand,
  unitLabel,
  windowDays,
  href,
  now,
  locale,
  t,
  agoT,
}: {
  pulse: ProductPulse;
  /** Null when the viewer cannot see stock — then no "weeks left". */
  onHand: number | null;
  unitLabel: string;
  windowDays: number;
  href: string;
  now: Date;
  locale: Locale;
  t: T;
  agoT: Ago;
}) {
  const n = (v: number) => formatNumber(v, locale, { maximumFractionDigits: 0 });
  const weeks = onHand === null ? null : weeksOfCover(onHand, pulse.soldLately, windowDays);
  const cover =
    onHand === null || pulse.soldLately <= 0
      ? null
      : onHand <= 0
        ? { text: t.outOfStock, tone: "text-destructive" }
        : weeks !== null && weeks > 52
          ? { text: t.overYear, tone: "text-muted-foreground" }
          : weeks !== null
            ? {
                text: fill(t.weeksLeft, { n: n(Math.max(1, Math.round(weeks))) }),
                tone: weeks < 4 ? "text-warning" : "text-muted-foreground",
              }
            : null;

  return (
    <Tile href={href} label={fill(t.soldLately, { n: n(windowDays) })}>
      <div className="flex items-baseline gap-2">
        <span className={big}>{formatNumber(pulse.soldLately, locale, { maximumFractionDigits: 3 })}</span>
        {unitLabel && <span className={small}>{unitLabel}</span>}
      </div>
      {cover && <p className={cn("text-sm", cover.tone)}>{cover.text}</p>}
      <p className={small}>
        {pulse.lastSale
          ? fill(t.lastSale, { when: ago(pulse.lastSale, now, agoT, locale) })
          : t.neverSold}
      </p>
    </Tile>
  );
}

export function LastBoughtTile({
  purchase,
  costNow,
  costCurrency,
  href,
  now,
  locale,
  t,
  agoT,
}: {
  purchase: LastProductPurchase;
  costNow: Prisma.Decimal | null;
  costCurrency: string;
  href: string | null;
  now: Date;
  locale: Locale;
  t: T;
  agoT: Ago;
}) {
  return (
    <Tile href={href} label={t.lastBought}>
      {purchase ? (
        <>
          <div className="flex items-baseline gap-2">
            <span className={big}>
              <MoneyPair
                amount={purchase.unitPrice}
                currency={purchase.currency}
                main={worthAtDocument(purchase.unitPrice, purchase)}
                ctx={{ locale, mainCurrency: costCurrency }}
              />
            </span>
            <span className={small}>{t.perUnit}</span>
          </div>
          <p className="truncate text-sm">
            <bdi>{purchase.vendor.name}</bdi>
            <span className="text-muted-foreground"> · {ago(purchase.date, now, agoT, locale)}</span>
          </p>
        </>
      ) : (
        <div className="text-lg text-muted-foreground">{t.neverBought}</div>
      )}
      {/* The moving average the margin is measured against — which is not the
          last price paid once more than one delivery is on the shelf. */}
      {costNow !== null && (
        <p className={small}>{fill(t.costNow, { amount: formatMoney(costNow, costCurrency, locale) })}</p>
      )}
    </Tile>
  );
}

// --- Main column -----------------------------------------------------------------

export function UnitsCard({
  trend,
  href,
  locale,
  t,
}: {
  trend: ProductPulse["trend"];
  href: string;
  locale: Locale;
  t: T;
}) {
  return (
    <SectionCard
      title={t.unitsSold}
      actions={
        <Link href={href} className="text-sm text-muted-foreground hover:text-foreground">
          {t.viewAll}
        </Link>
      }
    >
      {/* Units, not money: a part is judged by how fast it leaves the shelf,
          and its price history is already on the Invoices tab. */}
      {trend.some((p) => p.units !== 0) ? (
        <TrendChart
          points={trend.map((p) => ({
            month: p.month,
            label: monthName(p.month, locale, "short"),
            revenue: p.units,
            margin: null,
          }))}
          labels={{ revenue: t.units, margin: "", soFar: t.soFar }}
          showMargin={false}
          rtl={locale === "ar"}
          locale={locale}
        />
      ) : (
        <p className="py-8 text-center text-muted-foreground">{t.noSales}</p>
      )}
    </SectionCard>
  );
}

export function MovementCard({
  recent,
  typeLabels,
  href,
  locale,
  calendar,
  t,
}: {
  recent: ProductPulse["recent"];
  typeLabels: Record<string, string>;
  href: string;
  locale: Locale;
  calendar: Calendar;
  t: T;
}) {
  return (
    <SectionCard
      title={t.recentMovement}
      actions={
        recent.length > 0 && (
          <Link href={href} className="text-sm text-muted-foreground hover:text-foreground">
            {t.viewAll}
          </Link>
        )
      }
    >
      {recent.length === 0 ? (
        <p className="text-muted-foreground">{t.noMovement}</p>
      ) : (
        <ul className="divide-y">
          {recent.map((m) => {
            const delta = Number(m.qtyDelta);
            const transfer = m.type === "TRANSFER_IN" || m.type === "TRANSFER_OUT";
            // Same arrows as money on the dashboard: ↙ into the shelf, ↗ out.
            const Icon = transfer ? Repeat : delta >= 0 ? ArrowDownLeft : ArrowUpRight;
            const row = (
              <>
                <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted">
                  <Icon
                    className={cn(
                      "size-4",
                      transfer ? "text-muted-foreground" : delta >= 0 ? "text-success" : "text-foreground",
                    )}
                  />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate">
                    <span className="font-medium">{typeLabels[m.type] ?? m.type}</span>
                    {m.source && (
                      <span className="ms-2 font-mono text-sm text-muted-foreground">{m.source.ref}</span>
                    )}
                  </div>
                  <div className="truncate text-sm text-muted-foreground">
                    <bdi>{m.warehouse}</bdi>
                    {m.source?.partyName && (
                      <>
                        {" · "}
                        <bdi>{m.source.partyName}</bdi>
                      </>
                    )}
                    {" · "}
                    {formatDate(m.createdAt, { locale, calendar })}
                  </div>
                </div>
                <span
                  dir="ltr"
                  className={cn("font-semibold tabular-nums", delta > 0 && "text-success")}
                >
                  {delta > 0 ? "+" : ""}
                  {formatNumber(delta, locale, { maximumFractionDigits: 3 })}
                </span>
              </>
            );
            return (
              <li key={m.id}>
                {m.source?.href ? (
                  <Link
                    href={m.source.href}
                    className="-mx-2 flex items-center gap-3 rounded-md px-2 py-2.5 hover:bg-muted/60"
                  >
                    {row}
                  </Link>
                ) : (
                  <div className="flex items-center gap-3 py-2.5">{row}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </SectionCard>
  );
}

// --- Sidebar ---------------------------------------------------------------------

export function PhotosCard({
  photos,
  editHref,
  t,
}: {
  photos: { id: string; caption: string | null; originalName: string }[];
  /** Photos are edited on the product form; null when the viewer cannot edit. */
  editHref: string | null;
  t: T;
}) {
  if (photos.length === 0 && !editHref) return null;
  const [first, ...rest] = photos;
  return (
    <SectionCard title={t.photos}>
      {photos.length === 0 ? (
        <Link
          href={editHref!}
          className="flex flex-col items-center gap-2 rounded-md border border-dashed py-6 text-sm text-muted-foreground hover:border-ring hover:text-foreground"
        >
          <ImagePlus className="size-5" />
          {t.addPhotos}
        </Link>
      ) : (
        // The first photo large — the box and the label are what someone
        // matches against in the yard — and the rest as a strip beneath.
        <div className="space-y-2">
          <Photo photo={first} className="aspect-[4/3] w-full" />
          {rest.length > 0 && (
            <div className="grid grid-cols-4 gap-2">
              {rest.map((p) => (
                <Photo key={p.id} photo={p} className="aspect-square w-full" />
              ))}
            </div>
          )}
        </div>
      )}
    </SectionCard>
  );
}

function Photo({
  photo,
  className,
}: {
  photo: { id: string; caption: string | null; originalName: string };
  className: string;
}) {
  const alt = photo.caption ?? photo.originalName;
  return (
    <a href={`/api/files/${photo.id}`} target="_blank" rel="noreferrer" title={alt} className="block">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`/api/files/${photo.id}?v=thumb`}
        alt={alt}
        loading="lazy"
        className={cn("rounded-md bg-muted object-cover ring-1 ring-foreground/10", className)}
      />
    </a>
  );
}

export type Spec = { label: string; value: React.ReactNode };

/** Only what is filled in. A spare part rarely has a volume, and a column of
 *  dashes hid the three facts it did have. */
export function SpecsCard({ specs, t }: { specs: Spec[]; t: T }) {
  return (
    <SectionCard title={t.specs}>
      {specs.length === 0 ? (
        <p className="text-muted-foreground">{t.noSpecs}</p>
      ) : (
        <dl className="space-y-2">
          {specs.map((s) => (
            <div key={s.label} className="flex justify-between gap-4">
              <dt className="shrink-0 text-muted-foreground">{s.label}</dt>
              <dd className="min-w-0 text-end">{s.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </SectionCard>
  );
}

export function NotesCard({
  notePublic,
  notePrivate,
  title,
  t,
}: {
  notePublic: string | null;
  notePrivate: string | null;
  title: string;
  t: T;
}) {
  if (!notePublic && !notePrivate) return null;
  return (
    <SectionCard title={title}>
      <div className="space-y-3">
        {notePublic && <p className="whitespace-pre-line">{notePublic}</p>}
        {/* Marked, as on the party page: this is the one not to read out. */}
        {notePrivate && (
          <div className="rounded-md border border-warning/40 bg-warning/10 p-3">
            <p className="mb-1 flex items-center gap-1.5 text-sm font-medium text-warning">
              <Lock className="size-3.5" />
              {t.privateNote}
            </p>
            <p className="whitespace-pre-line">{notePrivate}</p>
          </div>
        )}
      </div>
    </SectionCard>
  );
}
