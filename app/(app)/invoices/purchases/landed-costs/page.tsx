import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import {
  parseFilters,
  selectedValues,
  dateBounds,
} from "@/components/data-table/parse-filters";
import { DataTable } from "@/components/data-table/data-table";
import { getLandedCostList, getLandedCostVendors } from "@/modules/invoices/queries";
import { landedCostFilters } from "@/modules/invoices/filters";
import { LANDED_COST_SORTABLE } from "@/modules/invoices/service";
import { landedCostColumns } from "@/modules/invoices/landed-cost-columns";
import { getBaseCurrency } from "@/lib/fx";
import { guardPage } from "@/lib/rbac/guard";

// Every landed cost across every shipment (spec §3.5.8) — the page that did not
// exist until Phase 3.5, when the only routes were create and edit, both nested
// under a single invoice.
//
// Read-only register, like goods receipts: raising a cost needs an invoice for
// context, so creation stays on the bill. Finding one does not, which is the
// whole point of this page.
export default async function LandedCostsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("invoices:read");
  const raw = await searchParams;
  const params = parseListParams(raw, {
    sortable: LANDED_COST_SORTABLE,
    defaultSort: { field: "date", dir: "desc" },
  });

  const vendors = await getLandedCostVendors();
  const defs = landedCostFilters(vendors);
  const filters = parseFilters(raw, defs);
  const { from, to } = dateBounds(filters.date);

  const [{ rows, total }, baseCurrency] = await Promise.all([
    getLandedCostList({
      ...params,
      status: selectedValues<"UNPAID" | "PARTIAL" | "PAID">(filters.status),
      vendorId: selectedValues<string>(filters.vendor)?.[0],
      dateFrom: from,
      dateTo: to,
    }),
    getBaseCurrency(),
  ]);

  const locale = await getLocale();
  const t = (await getDictionary(locale)).purchases.landedCosts;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.listTitle}</h1>
        <p className="text-sm text-muted-foreground">{t.listSubtitle}</p>
      </div>

      <DataTable
        columns={landedCostColumns(baseCurrency)}
        rows={rows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
        getRowHref={(row) => `/invoices/purchases/landed-costs/${row.id}`}
        filters={defs}
        export={{ resource: "landed-costs" }}
      />
    </div>
  );
}
