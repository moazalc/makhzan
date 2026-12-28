import { notFound } from "next/navigation";
import { CheckCircle2, XCircle } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { guardPage } from "@/lib/rbac/guard";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { Page, PageHeader } from "@/components/layout/page";
import { SectionCard } from "@/components/layout/detail";
import { JournalModeNote } from "@/components/books/journal-mode-note";
import { ClosePeriodButton } from "@/components/books/close-period-button";
import { listPeriods, reviewClose, type CheckItem } from "@/modules/books/periods";

/** Codes whose detail is only a restatement (the mode, today's month, "already closed"); the rest carry data worth showing. */
const PLAIN_CODES = new Set(["JOURNAL_OFF", "PERIOD_NOT_ENDED", "ALREADY_CLOSED"]);

// Books 3c, plan Decision 12: the close review. Every checklist item with its
// result, and the button.
export default async function PeriodReviewPage({ params }: { params: Promise<{ period: string }> }) {
  await guardPage("books:read");
  const { period } = await params;
  // Only a month the periods table lists: from the first journal month to last month.
  const row = (await listPeriods()).find((r) => r.period === period);
  if (!row) notFound();

  const [{ checks }, user, locale] = await Promise.all([reviewClose(period), getCurrentUser(), getLocale()]);
  const dict = await getDictionary(locale);
  const t = dict.books.periods;
  const errors = dict.books.errors as Record<string, string>;
  const mayClose = can(user, "books:close") && !row.closed;

  const reasonOf = (c: CheckItem) => {
    const text = c.code ? (errors[c.code] ?? c.code) : null;
    const detail = c.detail && !(c.code && PLAIN_CODES.has(c.code)) ? c.detail : null;
    return [text, detail].filter(Boolean).join(" ");
  };

  return (
    <Page>
      <PageHeader
        title={t.reviewTitle.replace("{period}", period)}
        subtitle={t.reviewSubtitle}
        breadcrumbs={[{ label: period }]}
        actions={mayClose ? <ClosePeriodButton period={period} checks={checks} /> : undefined}
      />
      <JournalModeNote text={dict.books.modeOff} />

      <SectionCard title={t.checksTitle}>
        <ul className="space-y-3">
          {checks.map((c) => (
            <li key={c.key} className="flex items-start gap-3">
              {c.ok ? (
                <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" aria-label={t.passed} />
              ) : (
                <XCircle className="mt-0.5 size-5 shrink-0 text-destructive" aria-label={t.failed} />
              )}
              <div>
                <p className="font-medium">{t.checks[c.key]}</p>
                {!c.ok && <p className="text-sm text-destructive">{reasonOf(c)}</p>}
              </div>
            </li>
          ))}
        </ul>
      </SectionCard>
    </Page>
  );
}
