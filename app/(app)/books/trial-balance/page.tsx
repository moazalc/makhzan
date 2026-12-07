import Link from "next/link";
import { Printer } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { guardPage } from "@/lib/rbac/guard";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { Page, PageHeader } from "@/components/layout/page";
import { DataTableExport } from "@/components/data-table/data-table-export";
import { JournalModeNote } from "@/components/books/journal-mode-note";
import { MonthRange } from "@/components/books/month-range";
import { TrialBalanceView } from "@/components/books/trial-balance-view";
import { loadTrialBalance } from "@/modules/books/list";

export default async function TrialBalancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("books:read");
  const raw = await searchParams;
  const tb = await loadTrialBalance(raw);
  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.books;
  const query = `from=${tb.range.from}&to=${tb.range.to}`;

  return (
    <Page>
      <PageHeader
        title={t.trialBalance.title}
        subtitle={t.trialBalance.subtitle}
        actions={
          <div className="flex items-center gap-2">
            <DataTableExport resource="books-trial-balance" params={{ from: tb.range.from, to: tb.range.to }} />
            <Link href={`/books/trial-balance/print?${query}`} className={cn(buttonVariants({ size: "sm", variant: "outline" }))}>
              <Printer />
              {t.trialBalance.print}
            </Link>
          </div>
        }
      />
      <JournalModeNote text={t.modeOff} />
      <MonthRange from={tb.range.from} to={tb.range.to} labels={t.range} />
      <TrialBalanceView tb={tb} locale={locale} dict={dict} />
    </Page>
  );
}
