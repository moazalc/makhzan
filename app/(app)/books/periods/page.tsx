import Link from "next/link";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { guardPage } from "@/lib/rbac/guard";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { cn } from "@/lib/utils";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { Column } from "@/components/data-table/types";
import { StaticTable } from "@/components/data-table/static-table";
import { Page, PageHeader } from "@/components/layout/page";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { DateText } from "@/components/ui/date-text";
import { JournalModeNote } from "@/components/books/journal-mode-note";
import { ReopenPeriodButton } from "@/components/books/reopen-period-button";
import { listPeriods, type PeriodRow } from "@/modules/books/periods";

type Labels = typeof en.books.periods;
type LabelKey = { [K in keyof Labels]: Labels[K] extends string ? K : never }[keyof Labels];
const header = (key: LabelKey) => ({ en: en.books.periods[key], ar: ar.books.periods[key] });

// Books 3c, plan Decision 12: one row per month, the earliest open month
// offers its close review, the latest closed one a reopen (super admin only).
export default async function PeriodsPage() {
  await guardPage("books:read");
  const [rows, user, locale] = await Promise.all([listPeriods(), getCurrentUser(), getLocale()]);
  const dict = await getDictionary(locale);
  const t = dict.books.periods;
  const mayClose = can(user, "books:close");
  const mayReopen = mayClose && !!user?.isSuperAdmin;

  const columns: Column<PeriodRow>[] = [
    { id: "month", header: header("month"), cell: (r) => <span className="font-mono">{r.period}</span> },
    {
      id: "status",
      header: header("status"),
      cell: (r) => <Badge variant={r.closed ? "secondary" : "success"}>{r.closed ? t.closed : t.open}</Badge>,
    },
    { id: "closedBy", header: header("closedBy"), cell: (r) => r.closedBy ?? "" },
    {
      id: "closedAt",
      header: header("closedAt"),
      cell: (r, ctx) =>
        r.closedAt ? (
          <span className="whitespace-nowrap text-muted-foreground">
            <DateText value={r.closedAt} ctx={ctx} />
          </span>
        ) : (
          ""
        ),
    },
    // Months closed before revaluation was dropped still link to theirs.
    ...(rows.some((r) => r.revaluationEntry)
      ? [
        {
          id: "revaluation",
          header: header("revaluation"),
          cell: (r) =>
            r.revaluationEntry ? (
              <Link href={`/books/journal/${r.revaluationEntry.id}`} className="font-mono text-xs text-primary hover:underline">
                {r.revaluationEntry.number}
              </Link>
            ) : (
              ""
            ),
        } satisfies Column<PeriodRow>,
        ]
      : []),
    {
      id: "actions",
      header: header("actions"),
      cell: (r) => {
        if (r.canClose && mayClose) {
          return (
            <Link href={`/books/periods/${r.period}`} className={cn(buttonVariants({ size: "sm", variant: "outline" }))}>
              {t.review}
            </Link>
          );
        }
        if (r.canReopen && mayReopen) return <ReopenPeriodButton period={r.period} />;
        return null;
      },
    },
  ];

  return (
    <Page>
      <PageHeader title={t.title} subtitle={t.subtitle} />
      <JournalModeNote text={dict.books.modeOff} />
      <StaticTable columns={columns} rows={rows} getRowId={(r) => r.period} emptyLabel={t.empty} />
    </Page>
  );
}
