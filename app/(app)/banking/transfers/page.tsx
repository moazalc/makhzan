import Link from "next/link";
import { Plus } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import {
  parseFilters,
  dateBounds,
} from "@/components/data-table/parse-filters";
import { DataTable } from "@/components/data-table/data-table";
import { buttonVariants } from "@/components/ui/button";
import { getTransfers } from "@/modules/banking/queries";
import { TRANSFER_SORTABLE } from "@/modules/banking/service";
import { transferColumns } from "@/modules/banking/transfer-columns";
import { transferFilters } from "@/modules/banking/filters";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { cn } from "@/lib/utils";
import { guardPage } from "@/lib/rbac/guard";

export default async function TransfersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("banking:transfer");
  const raw = await searchParams;
  const params = parseListParams(raw, {
    sortable: TRANSFER_SORTABLE,
    defaultSort: { field: "createdAt", dir: "desc" },
  });

  const filters = parseFilters(raw, transferFilters);
  const { from, to } = dateBounds(filters.date);
  const { rows, total } = await getTransfers({ ...params, dateFrom: from, dateTo: to });
  const user = await getCurrentUser();
  const canCreate = can(user, "banking:transfer");

  const locale = await getLocale();
  const t = (await getDictionary(locale)).banking.transfer;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </div>

      <DataTable
        columns={transferColumns}
        rows={rows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
        getRowHref={(row) => `/banking/transfers/${row.id}`}
        filters={transferFilters}
        toolbar={
          canCreate ? (
            <Link
              href="/banking/transfers/new"
              className={cn(buttonVariants({ size: "sm" }))}
            >
              <Plus />
              {t.new}
            </Link>
          ) : undefined
        }
      />
    </div>
  );
}
