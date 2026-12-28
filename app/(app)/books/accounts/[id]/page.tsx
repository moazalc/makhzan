import { getMainCurrency } from "@/lib/fx";
import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import { guardPage } from "@/lib/rbac/guard";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { DataTable } from "@/components/data-table/data-table";
import { Page, PageHeader } from "@/components/layout/page";
import { SummaryItem, SummaryStrip } from "@/components/layout/detail";
import { AccountDialog } from "@/components/books/account-dialog";
import { JournalModeNote } from "@/components/books/journal-mode-note";
import { MonthRange } from "@/components/books/month-range";
import { balance } from "@/modules/books/format";
import { ledgerColumns } from "@/modules/books/ledger-columns";
import { loadLedger } from "@/modules/books/list";

export default async function AccountLedgerPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("books:read");
  const { id } = await params;
  const raw = await searchParams;
  // Fixed order, no search, no sort (plan Decision 10): a running balance over a searched subset is fiction.
  const list = parseListParams(raw, { sortable: [] });
  const loaded = await loadLedger(id, raw, list);
  if (!loaded) notFound();

  const locale = await getLocale();
  const t = (await getDictionary(locale)).books;
  const { ledger, range } = loaded;
  const acc = ledger.account;
  const name = locale === "ar" ? acc.name : (acc.nameEn ?? acc.name);

  const main = await getMainCurrency();

  return (
    <Page>
      <PageHeader
        title={
          <span>
            <span className="me-3 font-mono text-lg text-muted-foreground">{acc.code}</span>
            {name}
          </span>
        }
        subtitle={t.ledger.subtitle}
        actions={
          acc.isUser && can(await getCurrentUser(), "journal:manual") ? (
            <AccountDialog mode="rename" account={{ id: acc.id, name: acc.name, nameEn: acc.nameEn }} />
          ) : undefined
        }
        breadcrumbs={[{ label: `${acc.code} ${name}` }]}
      />
      <JournalModeNote text={t.modeOff} />
      <SummaryStrip>
        <SummaryItem label={t.accounts.balance.replace("{currency}", main)} value={balance(acc.balanceMain, locale)} />
        {acc.held && acc.currency && <SummaryItem label={t.accounts.held} value={balance(acc.held, locale, acc.currency)} />}
      </SummaryStrip>
      <MonthRange from={range.from} to={range.to} labels={t.range} />
      <DataTable
        columns={ledgerColumns(main, loaded.heldCurrency)}
        rows={loaded.rows}
        total={loaded.total}
        page={list.page}
        pageSize={list.pageSize}
        sort={null}
        searchValue=""
        searchable={false}
        getRowId={(row) => row.id}
        getRowHref={(row) => (row.entryId ? `/books/journal/${row.entryId}` : null)}
        filters={loaded.filters}
        export={{
          resource: "books-ledger",
          params: { accountId: acc.id, from: range.from, to: range.to },
        }}
      />
    </Page>
  );
}
