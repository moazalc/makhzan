import Link from "next/link";
import {
  Users,
  UserCheck,
  Truck,
  Archive,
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
  type LucideIcon,
} from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { Page, PageHeader } from "@/components/layout/page";
import { getCurrentUser } from "@/lib/rbac/session";
import { can } from "@/lib/rbac/access";
import {
  getThirdPartySummary,
  getRecentThirdPartyRecords,
} from "@/modules/third-parties/queries";
import {
  getCashPositionByCurrency,
  getCreditPositionByCurrency,
} from "@/modules/banking/queries";
import {
  getOpenInvoicesSummary,
  getRecentInvoices,
} from "@/modules/invoices/queries";
import { getLowStockProducts } from "@/modules/warehouses/queries";
import type { Prisma } from "@/lib/generated/prisma/client";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { formatMoney, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

export default async function DashboardPage() {
  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const d = dict.dashboard;
  const user = await getCurrentUser();

  // Every widget is gated: we only touch a (permission-checked) service when the
  // viewer may read it, and only render the widget when there's data to show.
  const showThirdParties = can(user, "third-parties:read");
  const showBanking = can(user, "banking:read");
  const showInvoices = can(user, "invoices:read");
  const showStock = can(user, "stock:read");

  // One round-trip: gated fetches resolve to null when the viewer can't read them.
  const [stats, recent, cash, credit, openInvoices, recentInvoices, lowStock] =
    await Promise.all([
      showThirdParties ? getThirdPartySummary() : null,
      showThirdParties ? getRecentThirdPartyRecords(5) : [],
      showBanking ? getCashPositionByCurrency() : null,
      showBanking ? getCreditPositionByCurrency() : null,
      showInvoices ? getOpenInvoicesSummary() : null,
      showInvoices ? getRecentInvoices(6) : [],
      showStock ? getLowStockProducts(8) : null,
    ]);

  const intlLocale = locale === "ar" ? "ar" : "en";
  const df = new Intl.DateTimeFormat(intlLocale, { dateStyle: "medium" });

  const statCards: {
    label: string;
    value: number;
    href: string;
    icon: LucideIcon;
  }[] = stats
    ? [
        { label: d.stats.total, value: stats.total, href: "/third-parties", icon: Users },
        { label: d.stats.customers, value: stats.customers, href: "/third-parties?type=customer", icon: UserCheck },
        { label: d.stats.vendors, value: stats.vendors, href: "/third-parties?type=vendor", icon: Truck },
        { label: d.stats.archived, value: stats.archived, href: "/third-parties?status=archived", icon: Archive },
      ]
    : [];

  // Money KPI cards: each amount is grouped by currency, so a card renders one
  // line per currency rather than a total.
  //
  // These stay per-currency under the Phase 3.5 rule (spec §3.5.9) because every
  // one of them is a POSITION, not a measurement: cash on hand is dollars in a
  // dollar account, and a customer's آجل balance is owed in the currency it was
  // raised in. Converting them for display would state a number the bank will
  // not hand over.
  //
  // A FLOW KPI — revenue, cost, margin, expenses, stock value — is the opposite
  // and must be a single base figure read off the `*Base` columns. There is no
  // flow KPI on this page yet; when one lands, it does NOT belong in
  // `moneyCards`.
  type MoneyLine = { currency: string; total: Prisma.Decimal };
  const moneyCards: {
    key: string;
    label: string;
    icon: LucideIcon;
    href: string;
    lines: MoneyLine[];
  }[] = [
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
  ].filter(Boolean) as {
    key: string;
    label: string;
    icon: LucideIcon;
    href: string;
    lines: MoneyLine[];
  }[];

  const quickActions = (
    [
      can(user, "third-parties:create") && {
        href: "/third-parties/new",
        icon: Plus,
        label: d.quickActions.newThirdParty,
      },
      can(user, "invoices:create") && {
        href: "/invoices/orders/new",
        icon: FileText,
        label: d.quickActions.newInvoice,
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

  // A viewer with no readable module at all just gets the welcome card.
  const hasAnyWidget =
    statCards.length > 0 ||
    moneyCards.length > 0 ||
    (openInvoices &&
      (openInvoices.sale.length > 0 || openInvoices.purchase.length > 0)) ||
    (lowStock && lowStock.count > 0) ||
    quickActions.length > 0;

  return (
    <Page>
      {/* The dashboard is the breadcrumb root, so it shows none of its own. */}
      <PageHeader title={d.title} subtitle={d.subtitle} hideBreadcrumbs />

      {moneyCards.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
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
                            {formatMoney(l.total, l.currency, locale)}
                          </div>
                        ))
                      )}
                    </div>
                  </CardContent>
                </Card>
              </Link>
            );
          })}
        </div>
      )}

      {statCards.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {statCards.map((c) => {
            const Icon = c.icon;
            return (
              <Link key={c.href} href={c.href} className="group">
                <Card className="transition-colors group-hover:border-ring">
                  <CardContent className="flex items-center gap-4 p-4">
                    <div className="rounded-md bg-muted p-2">
                      <Icon className="size-5 text-muted-foreground" />
                    </div>
                    <div>
                      <div className="text-2xl font-semibold tabular-nums">
                        {formatNumber(c.value, locale, { maximumFractionDigits: 0 })}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {c.label}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </Link>
            );
          })}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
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
                      { label: d.openInvoices.sales, buckets: openInvoices.sale },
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
                                {formatMoney(
                                  b.outstanding,
                                  b.currency,
                                  locale,
                                )}
                              </div>
                              <div className="text-xs text-muted-foreground">
                                {formatNumber(b.count, locale, {
                                  maximumFractionDigits: 0,
                                })}{" "}
                                {group.label.toLowerCase()}
                                {b.overdue > 0 && (
                                  <span className="text-destructive">
                                    {" · "}
                                    {formatNumber(b.overdue, locale, {
                                      maximumFractionDigits: 0,
                                    })}{" "}
                                    {d.openInvoices.overdue}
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

          {lowStock && (
            <Card>
              <CardHeader className="flex-row items-center justify-between">
                <CardTitle className="flex items-center gap-2">
                  {lowStock.count > 0 && (
                    <AlertTriangle className="size-4 text-warning" />
                  )}
                  {d.lowStock.title}
                </CardTitle>
                <Link
                  href="/products/warehouses"
                  className="text-sm text-muted-foreground hover:text-foreground"
                >
                  {d.lowStock.viewAll}
                </Link>
              </CardHeader>
              <CardContent>
                {lowStock.items.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {d.lowStock.empty}
                  </p>
                ) : (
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
                            {locale === "ar" ? p.label : p.labelEn ?? p.label}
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
                          formatNumber(
                            lowStock.count - lowStock.items.length,
                            locale,
                            { maximumFractionDigits: 0 },
                          ),
                        )}
                      </li>
                    )}
                  </ul>
                )}
              </CardContent>
            </Card>
          )}

          {showThirdParties && (
            <Card>
              <CardHeader className="flex-row items-center justify-between">
                <CardTitle>{d.recent.title}</CardTitle>
                <Link
                  href="/third-parties"
                  className="text-sm text-muted-foreground hover:text-foreground"
                >
                  {d.recent.viewAll}
                </Link>
              </CardHeader>
              <CardContent>
                {recent.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{d.recent.empty}</p>
                ) : (
                  <ul className="divide-y">
                    {recent.map((r) => (
                      <li
                        key={r.id}
                        className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0"
                      >
                        <div className="min-w-0">
                          <Link
                            href={`/third-parties/${r.id}`}
                            className="font-medium hover:underline"
                          >
                            {r.displayName ?? r.name}
                          </Link>
                          <div className="font-mono text-xs text-muted-foreground">
                            {r.code}
                          </div>
                        </div>
                        <span className="whitespace-nowrap text-xs text-muted-foreground">
                          {df.format(r.createdAt)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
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

          {showInvoices && (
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
                {recentInvoices.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {d.activity.empty}
                  </p>
                ) : (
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
                            {inv.customer.displayName ?? inv.customer.name}
                          </div>
                        </div>
                        <span className="whitespace-nowrap text-xs font-medium tabular-nums">
                          {formatMoney(inv.total, inv.currency, locale)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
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
