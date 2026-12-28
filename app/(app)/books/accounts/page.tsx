import { getMainCurrency } from "@/lib/fx";
import type { LedgerAccountType } from "@/lib/generated/prisma/client";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { guardPage } from "@/lib/rbac/guard";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { Page, PageHeader } from "@/components/layout/page";
import { SectionCard } from "@/components/layout/detail";
import { StaticTable } from "@/components/data-table/static-table";
import { AccountDialog } from "@/components/books/account-dialog";
import { JournalModeNote } from "@/components/books/journal-mode-note";
import { accountColumns } from "@/modules/books/account-columns";
import { loadAccountBalances } from "@/modules/books/list";

const TYPES: LedgerAccountType[] = ["ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE"];

export default async function BooksAccountsPage() {
  await guardPage("books:read");
  const columns = accountColumns(await getMainCurrency());
  const accounts = await loadAccountBalances();
  const t = (await getDictionary(await getLocale())).books;
  const canManual = can(await getCurrentUser(), "journal:manual");

  return (
    <Page>
      <PageHeader title={t.accounts.title} subtitle={t.accounts.subtitle} actions={canManual ? <AccountDialog mode="create" /> : undefined} />
      <JournalModeNote text={t.modeOff} />
      {accounts.length === 0 ? (
        <StaticTable columns={columns} rows={[]} getRowId={(a) => a.id} emptyLabel={t.accounts.empty} />
      ) : (
        TYPES.map((type) => {
          const rows = accounts.filter((a) => a.type === type);
          if (rows.length === 0) return null;
          return (
            <SectionCard key={type} title={t.accountType[type]} contentClassName="p-0">
              <StaticTable columns={columns} rows={rows} getRowId={(a) => a.id} />
            </SectionCard>
          );
        })
      )}
    </Page>
  );
}
