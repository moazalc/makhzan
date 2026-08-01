import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import { DataTable } from "@/components/data-table/data-table";
import { Page, PageHeader } from "@/components/layout/page";
import { getCreditBalances } from "@/modules/banking/queries";
import { creditColumns } from "@/modules/banking/credit-columns";
import { guardPage } from "@/lib/rbac/guard";

export default async function CreditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("banking:read");
  const raw = await searchParams;
  const params = parseListParams(raw, { sortable: [] });

  const { rows, total } = await getCreditBalances(params);

  const locale = await getLocale();
  const t = (await getDictionary(locale)).banking.credit;

  return (
    <Page>
      <PageHeader
        title={t.title}
        subtitle={t.subtitle}
      />

      <DataTable
        columns={creditColumns}
        rows={rows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
        getRowHref={(row) => `/third-parties/${row.counterparty.id}`}
        export={{ resource: "credit-balances" }}
      />
    </Page>
  );
}
