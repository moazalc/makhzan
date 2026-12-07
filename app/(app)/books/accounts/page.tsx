import type { LedgerAccountType } from "@/lib/generated/prisma/client";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { guardPage } from "@/lib/rbac/guard";
import { Page, PageHeader } from "@/components/layout/page";
import { SectionCard } from "@/components/layout/detail";
import { StaticTable } from "@/components/data-table/static-table";
import { JournalModeNote } from "@/components/books/journal-mode-note";
import { accountColumns } from "@/modules/books/account-columns";
import { listAccountBalances } from "@/modules/books/ledger";

const TYPES: LedgerAccountType[] = ["ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE"];

export default async function BooksAccountsPage() {
  await guardPage("books:read");
  const accounts = await listAccountBalances();
  const t = (await getDictionary(await getLocale())).books;

  return (
    <Page>
      <PageHeader title={t.accounts.title} subtitle={t.accounts.subtitle} />
      <JournalModeNote text={t.modeOff} />
      {accounts.length === 0 ? (
        <StaticTable columns={accountColumns} rows={[]} getRowId={(a) => a.id} emptyLabel={t.accounts.empty} />
      ) : (
        TYPES.map((type) => {
          const rows = accounts.filter((a) => a.type === type);
          if (rows.length === 0) return null;
          return (
            <SectionCard key={type} title={t.accountType[type]} contentClassName="p-0">
              <StaticTable columns={accountColumns} rows={rows} getRowId={(a) => a.id} />
            </SectionCard>
          );
        })
      )}
    </Page>
  );
}
