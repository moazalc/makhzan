import { getCellContext } from "@/components/data-table/context";
import { moneyText } from "@/components/ui/money-pair";
import { FileText, Package, Plus, Receipt } from "lucide-react";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { Page, PageHeader } from "@/components/layout/page";
import { getCurrentUser } from "@/lib/rbac/session";
import { can } from "@/lib/rbac/access";
import { getSettings } from "@/modules/settings/service";
import {
  getAccountsBelowThreshold,
  getCashFlowMonthToDate,
  getCashPositionByCurrency,
  getCreditPositionByCurrency,
} from "@/modules/banking/queries";
import {
  getDashboardSales,
  getOpenInvoicesSummary,
  getOpenOrderList,
  getOpenOrders,
  getOverdueInvoices,
  getRecentInvoices,
} from "@/modules/invoices/queries";
import { civilToday } from "@/modules/invoices/sales-pulse";
import { getLowStockProducts } from "@/modules/warehouses/queries";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import { KpiTiles } from "@/components/dashboard/kpi-tiles";
import {
  TodayList,
  parseTodayFilter,
  type TodayGroup,
} from "@/components/dashboard/today-list";
import { TrendChart } from "@/components/dashboard/trend-chart";
import { RecentCard } from "@/components/dashboard/recent-card";
import { NewMenu, type NewAction } from "@/components/dashboard/new-menu";
import { fill, monthName } from "@/components/dashboard/format";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { resolvePeriod } from "@/lib/reports/period";
import { runExchangeTotal } from "@/modules/books/exchange-report";
import { booksCheckStatus } from "@/lib/ledger/badge";
import { BooksBadge } from "@/components/dashboard/books-badge";

/**
 * The landing page. Redesigned 2026-09-22 as three bands, one per reader:
 *
 *   1. **Four tiles** — sales, margin, cash, what is owed. The owner reads
 *      these in five seconds and leaves.
 *   2. **Today** — ONE work list for everything somebody has to act on:
 *      invoices to collect and to pay, stock to reorder, tills running dry,
 *      orders that have not moved. The staff work from here.
 *   3. **Trend and recent** — twelve months of sales and margin, and the last
 *      few invoices.
 *
 * Each fact appears ONCE. The page it replaced said "overdue" in four places
 * — an alert card, a summary, an aging table and a chase list — and looked
 * full while holding five facts. And the layout is fixed: a section with
 * nothing in it says so in a line instead of disappearing, so the page does
 * not change shape from one day to the next.
 *
 * Two rules carried over unchanged:
 *
 * - **Every widget is permission-gated.** A gated service is only touched when
 *   the viewer may read it; a null fetch is how a widget knows not to render.
 * - **Positions are per-currency; flows are in base** (spec §3.5.9). Cash on
 *   hand and the آجل balances are one main-currency figure at today's rates,
 *   with the currencies they are held in under it. Sales, margin and cash in/out are FLOWS and are single base
 *   figures. See components/dashboard/kpi-tiles.tsx.
 */
export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [ctx, user, settings, raw] = await Promise.all([
    getCellContext(),
    getCurrentUser(),
    getSettings(),
    searchParams,
  ]);
  const { locale, calendar } = ctx;
  const dict = await getDictionary(locale);
  const d = dict.dashboard;

  const showBanking = can(user, "banking:read");
  const showInvoices = can(user, "invoices:read");
  const showStock = can(user, "stock:read");
  // Books 2d: the nightly journal check, for admins only.
  const showBooks = can(user, "settings:manage");
  // runSalesMargin demands both: a reports grant never widens what someone can
  // already see of invoices.
  const showSales = showInvoices && can(user, "reports:sales");

  // One round-trip: gated fetches resolve to null when the viewer can't read them.
  const [
    sales,
    cash,
    credit,
    cashFlow,
    lowAccounts,
    openInvoices,
    overdueSale,
    overduePurchase,
    openOrders,
    openOrderList,
    recentInvoices,
    lowStock,
    booksStatus,
    exchange,
  ] = await Promise.all([
    showSales ? getDashboardSales() : null,
    showBanking ? getCashPositionByCurrency() : null,
    showBanking ? getCreditPositionByCurrency() : null,
    showBanking ? getCashFlowMonthToDate() : null,
    showBanking ? getAccountsBelowThreshold(50) : null,
    showInvoices ? getOpenInvoicesSummary() : null,
    showInvoices ? getOverdueInvoices("SALE", 10) : null,
    showInvoices ? getOverdueInvoices("PURCHASE", 10) : null,
    showInvoices ? getOpenOrders() : null,
    showInvoices ? getOpenOrderList(10) : null,
    showInvoices ? getRecentInvoices(6) : [],
    showStock ? getLowStockProducts(10) : null,
    showBooks ? booksCheckStatus(prisma) : null,
    showSales && showBanking
      ? runExchangeTotal(resolvePeriod({ period: "this-month" }, settings, new Date()))
      : null,
  ]);

  const count = (n: number) => formatNumber(n, locale, { maximumFractionDigits: 0 });
  const money = (v: Parameters<typeof formatMoney>[0], currency: string) =>
    formatMoney(v, currency, locale);
  const t = d.today;

  // --- Today: one group per kind of work, in a fixed order. -----------------
  const overdueCount = (side: "sale" | "purchase") =>
    (openInvoices?.[side] ?? []).reduce((sum, b) => sum + b.overdue, 0);
  const lateInvoiceRows = (
    rows: NonNullable<typeof overdueSale>,
    href: (id: string) => string,
  ) =>
    rows.map((inv) => ({
      id: inv.id,
      href: href(inv.id),
      title: inv.party,
      ref: inv.ref,
      value: moneyText(inv.balance, inv.currency, ctx),
      detail: fill(t.daysLate, { n: count(inv.daysLate) }),
      severe: inv.daysLate >= 60,
    }));

  const groups: TodayGroup[] = [];
  if (overdueSale) {
    groups.push({
      key: "collect",
      count: overdueCount("sale"),
      rows: lateInvoiceRows(overdueSale, (id) => `/invoices/${id}`),
      viewAllHref: "/invoices",
    });
  }
  if (overduePurchase) {
    groups.push({
      key: "pay",
      count: overdueCount("purchase"),
      rows: lateInvoiceRows(overduePurchase, (id) => `/invoices/purchases/${id}`),
      viewAllHref: "/invoices/purchases",
    });
  }
  if (lowStock) {
    groups.push({
      key: "reorder",
      count: lowStock.count,
      rows: lowStock.items.map((p) => ({
        id: p.id,
        href: `/products/${p.id}`,
        title: locale === "ar" ? p.label : (p.labelEn ?? p.label),
        ref: p.ref,
        detail: fill(t.onHand, {
          onHand: formatNumber(p.onHand, locale),
          min: formatNumber(p.minStock, locale),
        }),
        severe: p.onHand.lte(0),
      })),
      viewAllHref: "/products/warehouses/reorder",
    });
  }
  if (lowAccounts) {
    groups.push({
      key: "tills",
      count: lowAccounts.length,
      rows: lowAccounts.map((a) => ({
        id: a.id,
        href: `/banking/${a.id}`,
        title: locale === "ar" ? a.name : (a.nameEn ?? a.name),
        value: money(a.balance, a.currency),
        detail: fill(t.alertAt, { amount: money(a.threshold, a.currency) }),
        severe: Number(a.balance) <= 0,
      })),
      viewAllHref: "/banking",
    });
  }
  if (openOrders && openOrderList) {
    groups.push({
      key: "orders",
      count: openOrders.sale.count + openOrders.purchase.count,
      rows: openOrderList.map((o) => ({
        id: o.id,
        href:
          o.direction === "SALE"
            ? `/invoices/orders/${o.id}`
            : `/invoices/purchases/orders/${o.id}`,
        title: o.party,
        ref: o.ref,
        detail: `${o.direction === "SALE" ? t.toDeliver : t.toReceive} · ${
          o.daysWaiting === 0 ? t.waitingToday : fill(t.daysWaiting, { n: count(o.daysWaiting) })
        }`,
      })),
      viewAllHref: "/invoices/orders",
    });
  }

  const newActions = (
    [
      can(user, "invoices:create") && {
        href: "/invoices/orders/new",
        icon: FileText,
        label: d.newActions.order,
      },
      can(user, "third-parties:create") && {
        href: "/third-parties/new",
        icon: Plus,
        label: d.newActions.thirdParty,
      },
      can(user, "products:create") && {
        href: "/products/new",
        icon: Package,
        label: d.newActions.product,
      },
      can(user, "expenses:manage") && {
        href: "/banking/expenses",
        icon: Receipt,
        label: d.newActions.expense,
      },
    ] as (NewAction | false)[]
  ).filter((a): a is NewAction => Boolean(a));

  const now = new Date();
  const month = civilToday(now, settings.timezone).slice(0, 7);
  const showTiles = Boolean(sales || cash || credit);
  const showTrend = Boolean(sales);
  const showRecent = recentInvoices.length > 0;

  return (
    <Page>
      {/* The dashboard is the breadcrumb root, so it shows none of its own. */}
      <PageHeader
        title={d.title}
        subtitle={formatDate(now, {
          locale,
          calendar,
          dateStyle: "long",
          timeZone: settings.timezone,
        })}
        actions={
          <div className="flex items-center gap-2">
            {booksStatus && <BooksBadge status={booksStatus} labels={d.books} />}
            <NewMenu label={d.newMenu} actions={newActions} />
          </div>
        }
        hideBreadcrumbs
      />

      {showTiles && (
        <KpiTiles
          sales={sales}
          exchange={exchange}
          cash={cash}
          cashFlow={cashFlow}
          credit={credit}
          aging={openInvoices?.sale ?? null}
          month={month}
          ctx={ctx}
          d={d}
        />
      )}

      {groups.length > 0 && (
        <TodayList
          groups={groups}
          active={parseTodayFilter(raw.today)}
          locale={locale}
          d={t}
        />
      )}

      {(showTrend || showRecent) && (
        <div className="grid gap-6 lg:grid-cols-3">
          {sales && (
            <Card className={showRecent ? "lg:col-span-2" : "lg:col-span-3"}>
              <CardHeader className="flex-row items-center justify-between">
                <CardTitle>{d.trend.title}</CardTitle>
                <Link
                  href="/reports/sales-margin?by=month&period=last-12-months"
                  className="text-sm text-muted-foreground hover:text-foreground"
                >
                  {d.trend.fullReport}
                </Link>
              </CardHeader>
              <CardContent>
                {sales.trend.some((p) => p.revenue !== 0) ? (
                  <TrendChart
                    points={sales.trend.map((p) => ({
                      ...p,
                      label: monthName(p.month, locale, "short"),
                    }))}
                    labels={{
                      revenue: d.trend.revenue,
                      margin: d.trend.margin,
                      soFar: d.trend.soFar,
                    }}
                    rtl={locale === "ar"}
                    locale={locale}
                  />
                ) : (
                  <p className="py-8 text-center text-sm text-muted-foreground">
                    {d.trend.empty}
                  </p>
                )}
              </CardContent>
            </Card>
          )}
          {showRecent && (
            <div className={showTrend ? "" : "lg:col-span-3"}>
              <RecentCard
                invoices={recentInvoices}
                ctx={ctx}
                d={d.recent}
                statusLabels={dict.invoices.list.status}
                returnLabels={dict.invoices.creditNote.status}
              />
            </div>
          )}
        </div>
      )}

      {!showTiles && groups.length === 0 && !showTrend && !showRecent && (
        <Card>
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            {d.welcome}
          </CardContent>
        </Card>
      )}
    </Page>
  );
}
