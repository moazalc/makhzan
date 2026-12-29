import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import type { Prisma } from "@/lib/generated/prisma/client";
import type { Locale } from "@/lib/i18n/config";
import type { Dictionary } from "@/lib/i18n/dictionaries/en";
import type { SalesPulse } from "@/modules/invoices/sales-pulse";
import type { OpenInvoiceBucket } from "@/modules/invoices/service";
import { Card, CardContent } from "@/components/ui/card";
import { MainTotal, moneyText, type MoneyContext } from "@/components/ui/money-pair";
import { formatMoney, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { fill, monthName } from "./format";

// ---------------------------------------------------------------------------
// The top row: the four numbers an owner reads in five seconds and leaves.
//
// Two shapes of money live here and must not be confused (spec §3.5.9):
// sales, margin and cash in/out are FLOWS, measured over a period and stated in
// main currency; cash on hand and what is owed are POSITIONS, one main total at
// today's rates with the currencies it is held in under it. Each tile renders only when its data was
// fetched, which is the page's permission gate.
// ---------------------------------------------------------------------------

type Money = { currency: string; total: Prisma.Decimal };

export type KpiData = {
  sales: SalesPulse | null;
  /** This month's exchange gain or loss: beside the margin, never in it. Null when not kept or not theirs to see. */
  exchange?: string | null;
  cash: Money[] | null;
  cashFlow: { currency: string; inflow: string; outflow: string } | null;
  credit: { receivable: Money[]; payable: Money[] } | null;
  /** Open SALE invoices per currency, aged — drives the "late" bar. */
  aging: OpenInvoiceBucket[] | null;
};

type Props = KpiData & {
  /** This month, "2026-09", in the business's timezone. */
  month: string;
  ctx: MoneyContext;
  d: Dictionary["dashboard"];
};

export function KpiTiles({ sales, exchange, cash, cashFlow, credit, aging, month, ctx, d }: Props) {
  const { locale } = ctx;
  const money = (v: Prisma.Decimal | string | number, currency: string) =>
    formatMoney(v, currency, locale);
  const k = d.kpi;

  const currentMonth = monthName(month, locale);
  const lastMonth = sales ? monthName(sales.comparison.to.slice(0, 7), locale) : "";

  return (
    <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(15rem,1fr))]">
      {sales && (
        <Tile href="/reports/sales-margin?by=month&period=last-12-months" label={fill(k.sales, { month: currentMonth })}>
          {/* Null: nothing this month has a dollar rate. Unknown, not zero. */}
          {sales.month.revenue === null ? (
            <Big muted>—</Big>
          ) : (
            <>
              <Big>{money(sales.month.revenue, sales.currency)}</Big>
              <Change
                current={Number(sales.month.revenue)}
                // No measurable comparison reads as "no previous", never as a zero to grow from.
                previous={sales.previous.revenue === null ? 0 : Number(sales.previous.revenue)}
                caption={fill(k.vsLastMonth, { month: lastMonth })}
                empty={fill(k.noPrevious, { month: lastMonth })}
                locale={locale}
              />
            </>
          )}
        </Tile>
      )}

      {sales && (
        <Tile href="/reports/sales-margin?by=month&period=last-12-months" label={fill(k.margin, { month: currentMonth })}>
          {sales.month.margin === null ? (
            <Big muted>{k.marginUnknown}</Big>
          ) : (
            <>
              <Big>{money(sales.month.margin, sales.currency)}</Big>
              {sales.month.marginPct !== null && (
                <MarginPct
                  current={Number(sales.month.marginPct)}
                  previous={
                    sales.previous.marginPct === null ? null : Number(sales.previous.marginPct)
                  }
                  caption={fill(k.vsLastMonth, { month: lastMonth })}
                  points={k.points}
                  locale={locale}
                />
              )}
            </>
          )}
          {/* R3: a missing cost is not a zero cost. Say so rather than print
              a margin that is really a guess. */}
          {sales.month.uncostedLines > 0 && (
            <p className="mt-2 flex items-center gap-1 text-xs text-warning">
              <AlertTriangle className="size-3.5 shrink-0" />
              {fill(k.uncosted, {
                n: formatNumber(sales.month.uncostedLines, locale, { maximumFractionDigits: 0 }),
              })}
            </p>
          )}
          {exchange != null && Number(exchange) !== 0 && (
            <div className="mt-3 border-t pt-2 text-xs text-muted-foreground">
              {k.exchange}{" "}
              <span className={cn("tabular-nums", Number(exchange) > 0 ? "text-success" : "text-destructive")}>
                {money(exchange, sales.currency)}
              </span>
            </div>
          )}
        </Tile>
      )}

      {cash && (
        <Tile href="/banking" label={k.cash}>
          <Lines lines={cash} ctx={ctx} empty={k.nothing} />
          {cashFlow && (
            <div className="mt-3 border-t pt-2 text-xs text-muted-foreground">
              <div>{fill(k.cashPeriod, { month: currentMonth })}</div>
              <div className="tabular-nums">
                <span className="text-success">
                  {k.cashIn} {money(cashFlow.inflow, cashFlow.currency)}
                </span>
                {" · "}
                <span className="text-destructive">
                  {k.cashOut} {money(cashFlow.outflow, cashFlow.currency)}
                </span>
              </div>
            </div>
          )}
        </Tile>
      )}

      {credit && (
        <Tile href="/banking/credit" label={k.owed}>
          <div className="text-xs text-muted-foreground">{k.toUs}</div>
          <Lines lines={credit.receivable} ctx={ctx} empty={k.nothing} />
          <div className="mt-2 text-xs text-muted-foreground">{k.byUs}</div>
          <Lines lines={credit.payable} ctx={ctx} empty={k.nothing} small />
          {aging && aging.some((b) => b.overdue > 0) && (
            <div className="mt-3 space-y-2 border-t pt-2">
              {aging
                .filter((b) => b.overdue > 0)
                .map((b) => (
                  <AgingBar key={b.currency} bucket={b} money={(v, c) => moneyText(v, c, ctx)} k={k} />
                ))}
            </div>
          )}
        </Tile>
      )}
    </div>
  );
}

function Tile({
  href,
  label,
  children,
}: {
  href: string;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <Link href={href} className="group">
      <Card className="h-full transition-colors group-hover:border-ring">
        <CardContent className="p-4">
          <div className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {label}
          </div>
          {children}
        </CardContent>
      </Card>
    </Link>
  );
}

function Big({ children, muted }: { children: React.ReactNode; muted?: boolean }) {
  return (
    <div
      className={cn(
        "text-2xl font-semibold tabular-nums",
        muted && "text-lg text-muted-foreground",
      )}
    >
      {children}
    </div>
  );
}

function Lines({
  lines,
  ctx,
  empty,
  small,
}: {
  lines: Money[];
  ctx: MoneyContext;
  empty: string;
  small?: boolean;
}) {
  if (lines.length === 0) {
    return <div className="text-sm text-muted-foreground">{empty}</div>;
  }
  return <MainTotal lines={lines} ctx={ctx} className={cn("flex font-semibold", small ? "text-sm" : "text-lg")} />;
}

/** ▲ 12% — against the same days of last month, never the whole of it. */
function Change({
  current,
  previous,
  caption,
  empty,
  locale,
}: {
  current: number;
  previous: number;
  caption: string;
  empty: string;
  locale: Locale;
}) {
  if (previous <= 0) {
    return <p className="mt-1 text-xs text-muted-foreground">{empty}</p>;
  }
  const pct = ((current - previous) / previous) * 100;
  const up = pct >= 0;
  return (
    <p className="mt-1 text-xs text-muted-foreground">
      <span className={cn("font-medium", up ? "text-success" : "text-destructive")}>
        {up ? "▲" : "▼"} {formatNumber(Math.abs(pct), locale, { maximumFractionDigits: 0 })}%
      </span>{" "}
      {caption}
    </p>
  );
}

/** 18.9% ▼ 1.2 pt — the change in a percentage is points, not percent. */
function MarginPct({
  current,
  previous,
  caption,
  points,
  locale,
}: {
  current: number;
  previous: number | null;
  caption: string;
  points: string;
  locale: Locale;
}) {
  const fmt = (n: number) => formatNumber(n, locale, { maximumFractionDigits: 1 });
  const delta = previous === null ? null : current - previous;
  return (
    <p className="mt-1 text-xs text-muted-foreground">
      <span className="font-medium text-foreground">{fmt(current)}%</span>
      {delta !== null && (
        <>
          {" "}
          <span className={cn("font-medium", delta >= 0 ? "text-success" : "text-destructive")}>
            {delta >= 0 ? "▲" : "▼"} {fmt(Math.abs(delta))} {points}
          </span>{" "}
          {caption}
        </>
      )}
    </p>
  );
}

/**
 * How old the LATE invoice debt is, for one currency. Invoice-based on purpose:
 * only invoices carry due dates, so this is labelled as late invoices and does
 * not pretend to age the whole آجل balance above it.
 */
function AgingBar({
  bucket,
  money,
  k,
}: {
  bucket: OpenInvoiceBucket;
  money: (v: Prisma.Decimal, currency: string) => string;
  k: Dictionary["dashboard"]["kpi"];
}) {
  const { d30, d60, d90 } = bucket.aging;
  const late = d30.plus(d60).plus(d90);
  const share = (v: Prisma.Decimal) => (late.isZero() ? 0 : v.div(late).times(100).toNumber());
  return (
    <div>
      <div className="flex h-1.5 overflow-hidden rounded-full bg-muted">
        <div className="bg-warning/50" style={{ width: `${share(d30)}%` }} />
        <div className="bg-warning" style={{ width: `${share(d60)}%` }} />
        <div className="bg-destructive" style={{ width: `${share(d90)}%` }} />
      </div>
      <div className="mt-1 text-xs text-muted-foreground tabular-nums">
        {fill(k.late, { amount: money(late, bucket.currency) })}
        {d90.greaterThan(0) && (
          <span className="text-destructive">
            {" · "}
            {fill(k.lateOver60, { amount: money(d90, bucket.currency) })}
          </span>
        )}
      </div>
    </div>
  );
}
