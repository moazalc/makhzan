import Link from "next/link";
import { Plus } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import { parseFilters, dateBounds } from "@/components/data-table/parse-filters";
import { DataTable } from "@/components/data-table/data-table";
import { Page, PageHeader } from "@/components/layout/page";
import { buttonVariants } from "@/components/ui/button";
import { getPartySettlements } from "@/modules/banking/queries";
import { SETTLEMENT_SORTABLE } from "@/modules/banking/settlements";
import { settlementColumns } from "@/modules/banking/settlement-columns";
import { transferFilters } from "@/modules/banking/filters";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { cn } from "@/lib/utils";
import { guardPage } from "@/lib/rbac/guard";

export default async function SettlementsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Reading is banking:read like the rest of the الآجل ledger; only creating
  // needs the narrower banking:settle.
  await guardPage("banking:read");
  const raw = await searchParams;
  const params = parseListParams(raw, {
    sortable: SETTLEMENT_SORTABLE,
    defaultSort: { field: "createdAt", dir: "desc" },
  });

  const filters = parseFilters(raw, transferFilters);
  const { from, to } = dateBounds(filters.date);
  const { rows, total } = await getPartySettlements({
    ...params,
    dateFrom: from,
    dateTo: to,
  });
  const user = await getCurrentUser();
  const canCreate = can(user, "banking:settle");

  const locale = await getLocale();
  const t = (await getDictionary(locale)).banking.settlement;

  return (
    <Page>
      <PageHeader
        title={t.title}
        subtitle={t.subtitle}
        actions={
          canCreate ? (
            <Link
              href="/banking/settlements/new"
              className={cn(buttonVariants({ size: "sm" }))}
            >
              <Plus />
              {t.new}
            </Link>
          ) : undefined
        }
      />

      <DataTable
        columns={settlementColumns}
        rows={rows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
        getRowHref={(row) => `/banking/settlements/${row.id}`}
        filters={transferFilters}
        export={{ resource: "party-settlements" }}
      />
    </Page>
  );
}
