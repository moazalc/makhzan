import Link from "next/link";
import {
  Users,
  UserCheck,
  Truck,
  Archive,
  Plus,
  ShieldCheck,
  UserCog,
  type LucideIcon,
} from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getCurrentUser } from "@/lib/rbac/session";
import { can } from "@/lib/rbac/access";
import {
  getThirdPartySummary,
  getRecentThirdPartyRecords,
} from "@/modules/third-parties/queries";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export default async function DashboardPage() {
  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const d = dict.dashboard;
  const user = await getCurrentUser();

  const showThirdParties = can(user, "third-parties:read");
  // Only touch the (permission-gated) service when the viewer may read it.
  const stats = showThirdParties ? await getThirdPartySummary() : null;
  const recent = showThirdParties ? await getRecentThirdPartyRecords(5) : [];

  const intlLocale = locale === "ar" ? "ar" : "en";
  const nf = new Intl.NumberFormat(intlLocale);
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

  const quickActions = (
    [
      can(user, "third-parties:create") && {
        href: "/third-parties/new",
        icon: Plus,
        label: d.quickActions.newThirdParty,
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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{d.title}</h1>
        <p className="text-sm text-muted-foreground">{d.subtitle}</p>
      </div>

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
                        {nf.format(c.value)}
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
        {showThirdParties && (
          <Card className="lg:col-span-2">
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
      </div>

      {!showThirdParties && quickActions.length === 0 && (
        <Card>
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            {d.welcome}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
