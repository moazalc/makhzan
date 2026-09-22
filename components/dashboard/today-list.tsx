import Link from "next/link";
import { ChevronRight, CheckCircle2 } from "lucide-react";
import type { Dictionary } from "@/lib/i18n/dictionaries/en";
import type { Locale } from "@/lib/i18n/config";
import { formatNumber } from "@/lib/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { fill } from "./format";

// ---------------------------------------------------------------------------
// "Today" — the work list. One card for what used to be seven: the alert strip,
// the chase list, the low-stock list and the low-tills list.
//
// The chip is the URL (`?today=collect`), so filtering is a link: no client
// state, and a filtered view can be bookmarked or sent to a colleague. The
// group order is fixed — money first — so the list looks the same every day,
// and a group with nothing in it keeps its chip at 0 rather than vanishing:
// "Reorder 0" is information, a missing chip is a question.
// ---------------------------------------------------------------------------

export const TODAY_GROUPS = ["collect", "pay", "reorder", "tills", "orders"] as const;
export type TodayGroupKey = (typeof TODAY_GROUPS)[number];

export type TodayRow = {
  id: string;
  href: string;
  title: string;
  /** A document reference, set in mono. */
  ref?: string;
  /** The figure the row is about — an amount, a balance. */
  value?: string;
  detail: string;
  /** The rare row that is genuinely bad. Everything else stays muted. */
  severe?: boolean;
};

export type TodayGroup = {
  key: TodayGroupKey;
  count: number;
  rows: TodayRow[];
  viewAllHref: string;
};

/** Rows per group in the "All" view. A chip shows everything it was given. */
const PER_GROUP_IN_ALL = 3;

export function parseTodayFilter(value: string | string[] | undefined): TodayGroupKey | "all" {
  const v = Array.isArray(value) ? value[0] : value;
  return TODAY_GROUPS.includes(v as TodayGroupKey) ? (v as TodayGroupKey) : "all";
}

export function TodayList({
  groups,
  active,
  locale,
  d,
}: {
  groups: TodayGroup[];
  active: TodayGroupKey | "all";
  locale: Locale;
  d: Dictionary["dashboard"]["today"];
}) {
  const count = (n: number) => formatNumber(n, locale, { maximumFractionDigits: 0 });
  const total = groups.reduce((sum, g) => sum + g.count, 0);
  // A chip for a group the viewer cannot see is never rendered, so a stale
  // `?today=` link to one falls back to everything.
  const current = active === "all" || !groups.some((g) => g.key === active) ? "all" : active;
  const shown = current === "all" ? groups.filter((g) => g.count > 0) : groups.filter((g) => g.key === current);

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <CardTitle className="text-lg">{d.title}</CardTitle>
        <nav className="flex flex-wrap gap-2" aria-label={d.title}>
          <Chip href="/" active={current === "all"} label={d.all} count={count(total)} muted={total === 0} />
          {groups.map((g) => (
            <Chip
              key={g.key}
              href={`/?today=${g.key}`}
              active={current === g.key}
              label={d.groups[g.key]}
              count={count(g.count)}
              muted={g.count === 0}
            />
          ))}
        </nav>
      </CardHeader>
      <CardContent>
        {shown.length === 0 || (current !== "all" && shown[0].count === 0) ? (
          <p className="flex items-center gap-2 py-6 text-base text-muted-foreground">
            <CheckCircle2 className="size-5 text-success" />
            {current === "all" ? d.clear : d.clearGroup}
          </p>
        ) : (
          <div className="space-y-6">
            {shown.map((g) => {
              const rows = current === "all" ? g.rows.slice(0, PER_GROUP_IN_ALL) : g.rows;
              const rest = g.count - rows.length;
              return (
                <section key={g.key}>
                  {current === "all" && (
                    <h3 className="mb-1 text-sm font-semibold text-muted-foreground">
                      {d.groups[g.key]}
                    </h3>
                  )}
                  <ul className="divide-y">
                    {rows.map((r) => (
                      <li key={r.id}>
                        <Link
                          href={r.href}
                          className="-mx-2 flex items-center gap-4 rounded-md px-2 py-3 hover:bg-muted/60"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="truncate text-base font-medium">
                              <bdi>{r.title}</bdi>
                              {r.ref && (
                                <span className="ms-2 font-mono text-sm font-normal text-muted-foreground">
                                  {r.ref}
                                </span>
                              )}
                            </div>
                            <div
                              className={cn(
                                "truncate text-sm",
                                r.severe ? "text-destructive" : "text-muted-foreground",
                              )}
                            >
                              {r.detail}
                            </div>
                          </div>
                          {r.value && (
                            <span
                              className={cn(
                                "whitespace-nowrap text-base font-semibold tabular-nums",
                                r.severe && "text-destructive",
                              )}
                            >
                              {r.value}
                            </span>
                          )}
                          <ChevronRight className="size-5 shrink-0 text-muted-foreground rtl:rotate-180" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                  {rest > 0 && (
                    <Link
                      href={g.viewAllHref}
                      className="mt-2 inline-block text-sm text-muted-foreground hover:text-foreground"
                    >
                      {fill(d.more, { n: count(rest) })} · {d.viewAll}
                    </Link>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function Chip({
  href,
  active,
  label,
  count,
  muted,
}: {
  href: string;
  active: boolean;
  label: string;
  count: string;
  muted: boolean;
}) {
  return (
    <Link
      href={href}
      scroll={false}
      aria-current={active ? "page" : undefined}
      className={cn(
        "inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm transition-colors",
        active
          ? "border-foreground bg-foreground text-background"
          : "hover:border-ring",
        !active && muted && "text-muted-foreground",
      )}
    >
      {label}
      <span className={cn("tabular-nums", !active && !muted && "font-semibold")}>{count}</span>
    </Link>
  );
}
