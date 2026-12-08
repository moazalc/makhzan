import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2, XCircle } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { formatMoney } from "@/lib/format";
import { guardPage } from "@/lib/rbac/guard";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { Column } from "@/components/data-table/types";
import { StaticTable, StaticTableFootCell } from "@/components/data-table/static-table";
import { Page, PageHeader } from "@/components/layout/page";
import { SectionCard } from "@/components/layout/detail";
import { JournalModeNote } from "@/components/books/journal-mode-note";
import { ClosePeriodButton } from "@/components/books/close-period-button";
import { usd } from "@/modules/books/format";
import { listPeriods, reviewClose, type CheckItem, type ReviewLine, type RevaluationTag } from "@/modules/books/periods";

type Labels = typeof en.books.periods;
type LabelKey = { [K in keyof Labels]: Labels[K] extends string ? K : never }[keyof Labels];
const header = (key: LabelKey) => ({ en: en.books.periods[key], ar: ar.books.periods[key] });

const TAG_HREF: Record<RevaluationTag["kind"], string> = {
  counterparty: "/third-parties/",
  employee: "/banking/employees/",
  bankAccount: "/banking/",
};

/** Codes whose detail is only a restatement (the mode, today's month, "already closed"); the rest carry data worth showing. */
const PLAIN_CODES = new Set(["JOURNAL_OFF", "PERIOD_NOT_ENDED", "ALREADY_CLOSED"]);

const columns: Column<ReviewLine>[] = [
  {
    id: "account",
    header: header("account"),
    cell: (l, { locale }) => (
      <Link href={`/books/accounts/${l.accountId}`} className="text-primary hover:underline">
        <span className="me-2 font-mono text-xs">{l.accountCode}</span>
        {locale === "ar" ? l.accountName : (l.accountNameEn ?? l.accountName)}
      </Link>
    ),
  },
  {
    id: "party",
    header: header("party"),
    cell: (l, { locale }) =>
      l.tag ? (
        <Link href={`${TAG_HREF[l.tag.kind]}${l.tag.id}`} className="text-primary hover:underline">
          {locale === "ar" ? l.tag.name : (l.tag.nameEn ?? l.tag.name)}
        </Link>
      ) : (
        ""
      ),
  },
  { id: "currency", header: header("currency"), cell: (l) => l.currency },
  { id: "held", header: header("held"), align: "end", cell: (l, { locale }) => formatMoney(l.held, l.currency, locale) },
  { id: "currentUsd", header: header("currentUsd"), align: "end", cell: (l, { locale }) => usd(l.usd, locale) },
  { id: "newUsd", header: header("newUsd"), align: "end", cell: (l, { locale }) => usd(l.target, locale) },
  { id: "difference", header: header("difference"), align: "end", cell: (l, { locale }) => usd(l.diff, locale) },
];

// Books 3c, plan Decision 12: the close review. Every checklist item with its
// result, the revaluation the close would post, and the button.
export default async function PeriodReviewPage({ params }: { params: Promise<{ period: string }> }) {
  await guardPage("books:read");
  const { period } = await params;
  // Only a month the periods table lists: from the first journal month to last month.
  const row = (await listPeriods()).find((r) => r.period === period);
  if (!row) notFound();

  const [{ checks, revaluation }, user, locale] = await Promise.all([reviewClose(period), getCurrentUser(), getLocale()]);
  const dict = await getDictionary(locale);
  const t = dict.books.periods;
  const errors = dict.books.errors as Record<string, string>;
  const mayClose = can(user, "books:close") && !row.closedAt;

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

      <SectionCard title={t.previewTitle}>
        <StaticTable
          columns={columns}
          rows={revaluation.lines}
          getRowId={(l) => `${l.accountId}:${l.currency}:${l.counterpartyId ?? ""}:${l.employeeId ?? ""}:${l.bankAccountId ?? ""}`}
          emptyLabel={t.previewEmpty}
          footer={
            revaluation.lines.length > 0 ? (
              <tr>
                <StaticTableFootCell colSpan={6} emphasis>
                  {t.total}
                </StaticTableFootCell>
                <StaticTableFootCell align="end" emphasis>
                  {usd(revaluation.total, locale)}
                </StaticTableFootCell>
              </tr>
            ) : undefined
          }
        />
      </SectionCard>
    </Page>
  );
}
