import { getMainCurrency } from "@/lib/fx";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Prisma } from "@/lib/generated/prisma/client";
import { getLocale } from "@/lib/i18n/locale";
import { getCalendar } from "@/lib/calendar/calendar";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { formatDate } from "@/lib/format";
import { guardPage } from "@/lib/rbac/guard";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { ReverseEntryButton } from "@/components/books/reverse-entry-button";
import { Badge } from "@/components/ui/badge";
import { Page, PageHeader } from "@/components/layout/page";
import { DetailGrid, DetailRow, DetailValue, SectionCard } from "@/components/layout/detail";
import { StaticTable, StaticTableFootCell } from "@/components/data-table/static-table";
import { JournalModeNote } from "@/components/books/journal-mode-note";
import { SourceCell, entryLineColumns } from "@/modules/books/entry-columns";
import { usd } from "@/modules/books/format";
import { getEntry } from "@/modules/books/queries";

export default async function JournalEntryPage({ params }: { params: Promise<{ id: string }> }) {
  await guardPage("books:read");
  const { id } = await params;
  const entry = await getEntry(id);
  if (!entry) notFound();

  const locale = await getLocale();
  const calendar = await getCalendar();
  const dict = await getDictionary(locale);
  const t = dict.books;
  // Decision 10: only a posted manual entry that nothing has reversed yet.
  const reversible =
    can(await getCurrentUser(), "journal:manual") && entry.kind === "MANUAL" && entry.status === "POSTED" && !entry.reversedBy;
  const totalDr = entry.lines.reduce((s, l) => s.plus(l.debitMain), new Prisma.Decimal(0));
  const totalCr = entry.lines.reduce((s, l) => s.plus(l.creditMain), new Prisma.Decimal(0));
  const link = (e: { id: string; number: string } | null) =>
    e ? (
      <Link href={`/books/journal/${e.id}`} className="font-mono text-primary hover:underline">
        {e.number}
      </Link>
    ) : (
      "—"
    );

  return (
    <Page>
      <PageHeader
        title={<span className="font-mono">{entry.number}</span>}
        badge={<Badge variant="secondary">{t.kind[entry.kind]}</Badge>}
        breadcrumbs={[{ label: entry.number }]}
        actions={reversible ? <ReverseEntryButton entryId={entry.id} /> : undefined}
      />
      <JournalModeNote text={t.modeOff} />

      <SectionCard title={t.entry.details}>
        <DetailGrid columns={3}>
          <DetailValue label={t.entry.date} value={formatDate(entry.date, { locale, calendar })} />
          <DetailValue label={t.entry.period} value={entry.period} mono />
          <DetailValue label={t.entry.status} value={t.status[entry.status]} />
          <DetailRow label={t.entry.source}>
            <SourceCell type={entry.sourceType} link={entry.source} locale={locale} kind={entry.kind} />
          </DetailRow>
          <DetailValue label={t.entry.reason} value={entry.reason} />
          <DetailValue label={t.entry.createdBy} value={entry.createdBy?.name ?? t.entry.system} />
          {entry.approvedBy && <DetailValue label={t.entry.approvedBy} value={entry.approvedBy.name} />}
          {entry.reverses && <DetailRow label={t.entry.reverses}>{link(entry.reverses)}</DetailRow>}
          {entry.reversedBy && <DetailRow label={t.entry.reversedBy}>{link(entry.reversedBy)}</DetailRow>}
        </DetailGrid>
      </SectionCard>

      <StaticTable
        columns={entryLineColumns(await getMainCurrency())}
        rows={entry.lines}
        getRowId={(l) => l.id}
        footer={
          <tr>
            <StaticTableFootCell emphasis>{t.entry.total}</StaticTableFootCell>
            <StaticTableFootCell align="end" emphasis>
              {usd(totalDr, locale)}
            </StaticTableFootCell>
            <StaticTableFootCell align="end" emphasis>
              {usd(totalCr, locale)}
            </StaticTableFootCell>
            <StaticTableFootCell colSpan={3} />
          </tr>
        }
      />
    </Page>
  );
}
