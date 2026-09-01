import Link from "next/link";
import {
  Users,
  Plus,
  Package,
  FileText,
  Receipt,
  ShieldCheck,
  UserCog,
  Wallet,
  ArrowDownLeft,
  ArrowUpRight,
  AlertTriangle,
  Clock,
  Truck,
  type LucideIcon,
  CoinsIcon,
} from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { Page, PageHeader } from "@/components/layout/page";
import { getCurrentUser } from "@/lib/rbac/session";
import { can } from "@/lib/rbac/access";
import { getThirdPartySummary } from "@/modules/third-parties/queries";
import {
  getAccountsBelowThreshold,
  getCashFlowMonthToDate,
  getCashPositionByCurrency,
  getCreditPositionByCurrency,
} from "@/modules/banking/queries";
import {
  getOpenInvoicesSummary,
  getOpenOrders,
  getOverdueInvoices,
  getRecentInvoices,
} from "@/modules/invoices/queries";
import { getLowStockProducts } from "@/modules/warehouses/queries";
import type { Prisma } from "@/lib/generated/prisma/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { formatMoney, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * The landing page.
 *
 * Reworked 2026-08-18 around one question: what does somebody opening this at
 * 8am have to DO today? Everything here either answers that or earns its space
 * by being the number a decision hangs on.
 *
 * What that ruled OUT is as important as what it ruled in. The four third-party
 * count cards ("142 customers, 38 vendors, 9 archived") used to be the biggest
 * thing on the page and nobody has ever made a decision from them; they are now
 * one compact line. What replaced them is work: money that is late, tills that
 * are running dry, stock that has fallen through its floor, and orders that
 * were committed and have not moved.
 *
 * Two rules this page must keep obeying:
 *
 * - **Every widget is permission-gated.** A gated service is only touched when
 *   the viewer may read it, and the widget only renders when there is something
 *   to show — a card full of dashes is worse than no card.
 * - **Positions are per-currency; flows are in base** (spec §3.5.9). Cash on
 *   hand and the آجل balances are POSITIONS: dollars in a dollar account are
 *   not convertible by arithmetic, so they are listed one line per currency and
 *   never totalled. Month-to-date cash in/out is a FLOW — a measurement over a
 *   period — and is a single base figure read off the frozen `*Base` columns.
 *   That is why it has its own card shape and is not in `moneyCards`.
 */
export default async function DashboardPage() {
  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const d = dict.dashboard;
  const user = await getCurrentUser();

  const showThirdParties = can(user, "third-parties:read");
  const showBanking = can(user, "banking:read");
  const showInvoices = can(user, "invoices:read");
  const showStock = can(user, "stock:read");

  // One round-trip: gated fetches resolve to null when the viewer can't read them.
  const [
    stats,
    cash,
    credit,
    cashFlow,
    lowAccounts,
    openInvoices,
    overdue,
    openOrders,
    recentInvoices,
    lowStock,
  ] = await Promise.all([
    showThirdParties ? getThirdPartySummary() : null,
    showBanking ? getCashPositionByCurrency() : null,
    showBanking ? getCreditPositionByCurrency() : null,
    showBanking ? getCashFlowMonthToDate() : null,
    showBanking ? getAccountsBelowThreshold(5) : null,
    showInvoices ? getOpenInvoicesSummary() : null,
    showInvoices ? getOverdueInvoices("SALE", 6) : [],
    showInvoices ? getOpenOrders() : null,
    showInvoices ? getRecentInvoices(6) : [],
    showStock ? getLowStockProducts(6) : null,
  ]);

  const count = (n: number) =>
    formatNumber(n, locale, { maximumFractionDigits: 0 });
  const money = (v: Prisma.Decimal | string | number, currency: string) =>
    formatMoney(v, currency, locale);

  // --- Money positions. One line per currency, never a total. ---------------
  type MoneyLine = { currency: string; total: Prisma.Decimal };
  const moneyCards = (
    [
      cash && {
        key: "cash",
        label: d.finance.cash,
        icon: Wallet,
        href: "/banking",
        lines: cash,
      },
      credit && {
        key: "receivable",
        label: d.finance.receivable,
        icon: ArrowDownLeft,
        href: "/banking/credit",
        lines: credit.receivable,
      },
      credit && {
        key: "payable",
        label: d.finance.payable,
        icon: ArrowUpRight,
        href: "/banking/credit",
        lines: credit.payable,
      },
    ] as ({
      key: string;
      label: string;
      icon: LucideIcon;
      href: string;
      lines: MoneyLine[];
    } | null)[]
  ).filter(Boolean) as {
    key: string;
    label: string;
    icon: LucideIcon;
    href: string;
    lines: MoneyLine[];
  }[];

  // --- The attention strip. Only counts that mean "somebody act". -----------
  const overdueTotals = (openInvoices?.sale ?? []).filter((b) => b.overdue > 0);
  const overdueCount = overdueTotals.reduce((sum, b) => sum + b.overdue, 0);

  const alerts = (
    [
      overdueCount > 0 && {
        key: "overdue",
        icon: Clock,
        label: d.attention.overdue,
        value: count(overdueCount),
        detail: overdueTotals
          .map((b) => money(b.overdueAmount, b.currency))
          .join("  ·  "),
        href: "/invoices",
      },
      lowStock &&
        lowStock.count > 0 && {
          key: "lowStock",
          icon: AlertTriangle,
          label: d.attention.lowStock,
          value: count(lowStock.count),
          detail: d.attention.lowStockDetail,
          href: "/products/warehouses",
        },
      lowAccounts &&
        lowAccounts.length > 0 && {
          key: "accounts",
          icon: CoinsIcon,
          label: d.attention.accountsLow,
          value: count(lowAccounts.length),
          detail: d.attention.accountsLowDetail,
          href: "/banking",
        },
      openOrders &&
        openOrders.purchase.count + openOrders.sale.count > 0 && {
          key: "orders",
          icon: Truck,
          label: d.attention.openOrders,
          value: count(openOrders.sale.count + openOrders.purchase.count),
          detail: d.attention.openOrdersDetail
            .replace("{sale}", count(openOrders.sale.count))
            .replace("{purchase}", count(openOrders.purchase.count)),
          href: "/invoices/orders",
        },
    ] as (
      | {
          key: string;
          icon: LucideIcon;
          label: string;
          value: string;
          detail: string;
          href: string;
        }
      | false
      | null
    )[]
  ).filter(Boolean) as {
    key: string;
    icon: LucideIcon;
    label: string;
    value: string;
    detail: string;
    href: string;
  }[];

  const quickActions = (
    [
      can(user, "invoices:create") && {
        href: "/invoices/orders/new",
        icon: FileText,
        label: d.quickActions.newInvoice,
      },
      can(user, "third-parties:create") && {
        href: "/third-parties/new",
        icon: Plus,
        label: d.quickActions.newThirdParty,
      },
      can(user, "products:create") && {
        href: "/products/new",
        icon: Package,
        label: d.quickActions.newProduct,
      },
      can(user, "expenses:manage") && {
        href: "/banking/expenses",
        icon: Receipt,
        label: d.quickActions.newExpense,
      },
      can(user, "roles:read") && {
        href: "/settings/roles",
        icon: ShieldCheck,
        label: d.quickActions.roles,
      },
      can(user, "users:read") && {
        href: "/settings/users",
        icon: UserCog,
        label: d.quickActions.users,
      },
    ] as ({ href: string; icon: LucideIcon; label: string } | false)[]
  ).filter(Boolean) as { href: string; icon: LucideIcon; label: string }[];

  // Aging is only worth a card once something is actually late; until then the
  // "unpaid invoices" figure above says everything there is to say.
  const agingRows = (openInvoices?.sale ?? []).filter((b) =>
    b.aging.d30.plus(b.aging.d60).plus(b.aging.d90).greaterThan(0),
  );

  // Mirrors the render conditions below, one for one. A gated read returns an
  // object even when it is empty (`{ sale: [], purchase: [] }`), so testing the
  // fetch for truthiness would count a widget that renders nothing — and a user
  // on a fresh install would get a page header over blank space with the
  // welcome card suppressed.
  const hasAnyWidget =
    moneyCards.length > 0 ||
    alerts.length > 0 ||
    Boolean(cashFlow) ||
    Boolean(
      openInvoices &&
      (openInvoices.sale.length > 0 || openInvoices.purchase.length > 0),
    ) ||
    agingRows.length > 0 ||
    overdue.length > 0 ||
    Boolean(lowStock && lowStock.items.length > 0) ||
    recentInvoices.length > 0 ||
    Boolean(stats) ||
    quickActions.length > 0;

  return (
    <Page>
      {/* The dashboard is the breadcrumb root, so it shows none of its own. */}
      <PageHeader title={d.title} subtitle={d.subtitle} hideBreadcrumbs />

      {/* ── What needs doing today ─────────────────────────────────── */}
      {alerts.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {alerts.map((a) => {
            const Icon = a.icon;
            return (
              <Link key={a.key} href={a.href} className="group">
                <Card className="h-full border-warning/40 transition-colors group-hover:border-warning">
                  <CardContent className="flex items-start gap-3 p-4">
                    <Icon className="mt-0.5 size-5 shrink-0 text-warning" />
                    <div className="min-w-0">
                      <div className="text-2xl font-semibold tabular-nums">
                        {a.value}
                      </div>
                      <div className="text-sm font-medium">{a.label}</div>
                      <div className="truncate text-xs text-muted-foreground">
                        {a.detail}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </Link>
            );
          })}
        </div>
      )}

      {/* ── Money ──────────────────────────────────────────────────── */}
      {(moneyCards.length > 0 || cashFlow) && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {moneyCards.map((c) => {
            const Icon = c.icon;
            return (
              <Link key={c.key} href={c.href} className="group">
                <Card className="h-full transition-colors group-hover:border-ring">
                  <CardContent className="p-4">
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Icon className="size-4" />
                      {c.label}
                    </div>
                    <div className="mt-2 space-y-0.5">
                      {c.lines.length === 0 ? (
                        <div className="text-lg font-semibold text-muted-foreground">
                          {d.finance.empty}
                        </div>
                      ) : (
                        c.lines.map((l) => (
                          <div
                            key={l.currency}
                            className="text-lg font-semibold tabular-nums"
                          >
                            {money(l.total, l.currency)}
                          </div>
                        ))
                      )}
                    </div>
                  </CardContent>
                </Card>
              </Link>
            );
          })}

          {/* The only FLOW figure on the page, and the only one stated as a
              single base-currency number — see the note at the top of the file. */}
          {cashFlow && (
            <Link href="/banking" className="group">
              <Card className="h-full transition-colors group-hover:border-ring">
                <CardContent className="p-4">
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Wallet className="size-4" />
                    {d.cashFlow.title}
                  </div>
                  <div className="mt-2 text-lg font-semibold tabular-nums">
                    {money(cashFlow.net, cashFlow.currency)}
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    <span className="text-success">
                      ↑ {money(cashFlow.inflow, cashFlow.currency)}
                    </span>
                    {"  ·  "}
                    <span className="text-destructive">
                      ↓ {money(cashFlow.outflow, cashFlow.currency)}
                    </span>
                  </div>
                </CardContent>
              </Card>
            </Link>
          )}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {/* ── Unpaid invoices, per currency, both directions ───────── */}
          {openInvoices &&
            (openInvoices.sale.length > 0 ||
              openInvoices.purchase.length > 0) && (
              <Card>
                <CardHeader className="flex-row items-center justify-between">
                  <CardTitle>{d.openInvoices.title}</CardTitle>
                  <Link
                    href="/invoices"
                    className="text-sm text-muted-foreground hover:text-foreground"
                  >
                    {d.openInvoices.viewAll}
                  </Link>
                </CardHeader>
                <CardContent className="grid gap-6 sm:grid-cols-2">
                  {(
                    [
                      {
                        label: d.openInvoices.sales,
                        buckets: openInvoices.sale,
                      },
                      {
                        label: d.openInvoices.purchases,
                        buckets: openInvoices.purchase,
                      },
                    ] as const
                  ).map((group) => (
                    <div key={group.label}>
                      <div className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                        {group.label}
                      </div>
                      {group.buckets.length === 0 ? (
                        <p className="text-sm text-muted-foreground">
                          {d.openInvoices.empty}
                        </p>
                      ) : (
                        <ul className="space-y-2">
                          {group.buckets.map((b) => (
                            <li key={b.currency}>
                              <div className="font-semibold tabular-nums">
                                {money(b.outstanding, b.currency)}
                              </div>
                              <div className="text-xs text-muted-foreground">
                                {d.openInvoices.invoiceCount.replace(
                                  "{n}",
                                  count(b.count),
                                )}
                                {b.overdue > 0 && (
                                  <span className="text-destructive">
                                    {" · "}
                                    {count(b.overdue)} {d.openInvoices.overdue}
                                  </span>
                                )}
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}

          {/* ── Aging. "You are owed X" is not actionable; "X of it is 60+
                 days old" is the line that decides today's phone calls. ── */}
          {agingRows.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>{d.aging.title}</CardTitle>
              </CardHeader>
              <CardContent className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-xs text-muted-foreground">
                      <th className="pb-2 text-start font-medium">
                        {d.aging.currency}
                      </th>
                      <th className="pb-2 text-end font-medium">
                        {d.aging.current}
                      </th>
                      <th className="pb-2 text-end font-medium">
                        {d.aging.d30}
                      </th>
                      <th className="pb-2 text-end font-medium">
                        {d.aging.d60}
                      </th>
                      <th className="pb-2 text-end font-medium">
                        {d.aging.d90}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {agingRows.map((b) => (
                      <tr key={b.currency} className="border-t">
                        <td className="py-2 font-medium">{b.currency}</td>
                        <td className="py-2 text-end tabular-nums">
                          {formatNumber(b.aging.current, locale)}
                        </td>
                        <td className="py-2 text-end tabular-nums">
                          {formatNumber(b.aging.d30, locale)}
                        </td>
                        <td className="py-2 text-end tabular-nums text-warning">
                          {formatNumber(b.aging.d60, locale)}
                        </td>
                        <td className="py-2 text-end font-semibold tabular-nums text-destructive">
                          {formatNumber(b.aging.d90, locale)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-2 text-xs text-muted-foreground">
                  {d.aging.graceNote.replace(
                    "{days}",
                    count(openInvoices?.graceDays ?? 0),
                  )}
                </p>
              </CardContent>
            </Card>
          )}

          {/* ── Who to call, oldest debt first ───────────────────────── */}
          {overdue.length > 0 && (
            <Card>
              <CardHeader className="flex-row items-center justify-between">
                <CardTitle className="flex items-center gap-2">
                  <Clock className="size-4 text-destructive" />
                  {d.overdueList.title}
                </CardTitle>
                <Link
                  href="/invoices"
                  className="text-sm text-muted-foreground hover:text-foreground"
                >
                  {d.overdueList.viewAll}
                </Link>
              </CardHeader>
              <CardContent>
                <ul className="divide-y">
                  {overdue.map((inv) => (
                    <li
                      key={inv.id}
                      className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0"
                    >
                      <div className="min-w-0">
                        <Link
                          href={`/invoices/${inv.id}`}
                          className="font-medium hover:underline"
                        >
                          <bdi>{inv.party}</bdi>
                        </Link>
                        <div className="font-mono text-xs text-muted-foreground">
                          {inv.ref}
                        </div>
                      </div>
                      <div className="whitespace-nowrap text-end">
                        <div className="text-sm font-semibold tabular-nums">
                          {money(inv.balance, inv.currency)}
                        </div>
                        <div className="text-xs text-destructive">
                          {d.overdueList.daysLate.replace(
                            "{n}",
                            count(inv.daysLate),
                          )}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          {/* ── Low stock ────────────────────────────────────────────── */}
          {lowStock && lowStock.items.length > 0 && (
            <Card>
              <CardHeader className="flex-row items-center justify-between">
                <CardTitle className="flex items-center gap-2">
                  <AlertTriangle className="size-4 text-warning" />
                  {d.lowStock.title}
                </CardTitle>
                <Link
                  href="/products/warehouses/reorder"
                  className="text-sm text-muted-foreground hover:text-foreground"
                >
                  {d.lowStock.print}
                </Link>
              </CardHeader>
              <CardContent>
                <ul className="divide-y">
                  {lowStock.items.map((p) => (
                    <li
                      key={p.id}
                      className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0"
                    >
                      <div className="min-w-0">
                        <Link
                          href={`/products/${p.id}`}
                          className="font-medium hover:underline"
                        >
                          <bdi>
                            {locale === "ar" ? p.label : (p.labelEn ?? p.label)}
                          </bdi>
                        </Link>
                        <div className="font-mono text-xs text-muted-foreground">
                          {p.ref}
                        </div>
                      </div>
                      <div className="whitespace-nowrap text-end text-xs">
                        <span className="font-semibold tabular-nums text-warning">
                          {d.lowStock.onHand}: {formatNumber(p.onHand, locale)}
                        </span>
                        <span className="text-muted-foreground">
                          {" · "}
                          {d.lowStock.min}: {formatNumber(p.minStock, locale)}
                        </span>
                      </div>
                    </li>
                  ))}
                  {lowStock.count > lowStock.items.length && (
                    <li className="pt-2 text-xs text-muted-foreground">
                      {d.lowStock.andMore.replace(
                        "{count}",
                        count(lowStock.count - lowStock.items.length),
                      )}
                    </li>
                  )}
                </ul>
              </CardContent>
            </Card>
          )}
        </div>

        <div className="space-y-6">
          {quickActions.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>{d.quickActions.title}</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-2">
                {quickActions.map((a) => {
                  const Icon = a.icon;
                  return (
                    <Link
                      key={a.href}
                      href={a.href}
                      className={cn(
                        buttonVariants({ variant: "outline" }),
                        "w-full justify-start",
                      )}
                    >
                      <Icon />
                      {a.label}
                    </Link>
                  );
                })}
              </CardContent>
            </Card>
          )}

          {/* ── Tills running dry ────────────────────────────────────── */}
          {lowAccounts && lowAccounts.length > 0 && (
            <Card>
              <CardHeader className="flex-row items-center justify-between">
                <CardTitle className="flex items-center gap-2">
                  <CoinsIcon className="size-4 text-warning" />
                  {d.accountsLow.title}
                </CardTitle>
                <Link
                  href="/banking"
                  className="text-sm text-muted-foreground hover:text-foreground"
                >
                  {d.accountsLow.viewAll}
                </Link>
              </CardHeader>
              <CardContent>
                <ul className="divide-y">
                  {lowAccounts.map((a) => (
                    <li
                      key={a.id}
                      className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0"
                    >
                      <div className="min-w-0">
                        <Link
                          href={`/banking/${a.id}`}
                          className="font-medium hover:underline"
                        >
                          <bdi>
                            {locale === "ar" ? a.name : (a.nameEn ?? a.name)}
                          </bdi>
                        </Link>
                        <div className="text-xs text-muted-foreground">
                          {d.accountsLow.threshold}:{" "}
                          {money(a.threshold, a.currency)}
                        </div>
                      </div>
                      <span className="whitespace-nowrap text-sm font-semibold tabular-nums text-warning">
                        {money(a.balance, a.currency)}
                      </span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          {showInvoices && recentInvoices.length > 0 && (
            <Card>
              <CardHeader className="flex-row items-center justify-between">
                <CardTitle>{d.activity.title}</CardTitle>
                <Link
                  href="/invoices"
                  className="text-sm text-muted-foreground hover:text-foreground"
                >
                  {d.activity.viewAll}
                </Link>
              </CardHeader>
              <CardContent>
                <ul className="divide-y">
                  {recentInvoices.map((inv) => (
                    <li
                      key={inv.id}
                      className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0"
                    >
                      <div className="min-w-0">
                        <Link
                          href={`/invoices/${inv.id}`}
                          className="font-mono text-sm hover:underline"
                        >
                          {inv.number ?? inv.ref}
                        </Link>
                        <div className="truncate text-xs text-muted-foreground">
                          <bdi>
                            {inv.customer.displayName ?? inv.customer.name}
                          </bdi>
                        </div>
                      </div>
                      <span className="whitespace-nowrap text-xs font-medium tabular-nums">
                        {money(inv.total, inv.currency)}
                      </span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          {/* The old four count cards, demoted to the one line they were always
              worth: a directory size, not a metric anybody acts on. */}
          {stats && (
            <Card>
              <CardContent className="flex items-center justify-between gap-3 p-4 text-sm">
                <span className="flex items-center gap-2 text-muted-foreground">
                  <Users className="size-4" />
                  {d.stats.total}
                </span>
                <span className="tabular-nums">
                  <Link
                    href="/third-parties"
                    className="font-semibold hover:underline"
                  >
                    {count(stats.total)}
                  </Link>
                  <span className="text-muted-foreground">
                    {"  ·  "}
                    <Link
                      href="/third-parties?type=customer"
                      className="hover:underline"
                    >
                      {count(stats.customers)} {d.stats.customers}
                    </Link>
                    {"  ·  "}
                    <Link
                      href="/third-parties?type=vendor"
                      className="hover:underline"
                    >
                      {count(stats.vendors)} {d.stats.vendors}
                    </Link>
                  </span>
                </span>
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      {!hasAnyWidget && (
        <Card>
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            {d.welcome}
          </CardContent>
        </Card>
      )}
    </Page>
  );
}
