import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import {
  parseFilters,
  selectedValues,
} from "@/components/data-table/parse-filters";
import { DataTable } from "@/components/data-table/data-table";
import { Page, PageHeader } from "@/components/layout/page";
import { getCreditBalances } from "@/modules/banking/queries";
import {
  creditColumns,
  creditStatementHref,
} from "@/modules/banking/credit-columns";
import { creditFilters } from "@/modules/banking/filters";
import type { CreditDirection, Currency } from "@/lib/generated/prisma/client";
import { guardPage } from "@/lib/rbac/guard";

export default async function CreditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("banking:read");
  const raw = await searchParams;
  const params = parseListParams(raw, { sortable: [] });
  const filters = parseFilters(raw, creditFilters);

  const { rows, total } = await getCreditBalances({
    ...params,
    direction: selectedValues<CreditDirection>(filters.direction),
    currency: selectedValues<Currency>(filters.currency),
    outstanding: filters.outstanding.values.length > 0,
  });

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
        // A balance is a summary of a ledger, and the ledger is the statement —
        // so the row opens the party's statement tab rather than their details.
        getRowHref={(row) => creditStatementHref(row.counterparty.id)}
        filters={creditFilters}
        export={{ resource: "credit-balances" }}
      />
    </Page>
  );
}
