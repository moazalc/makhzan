import Link from "next/link";
import { Plus } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import {
  parseFilters,
  selectedValues,
  dateBounds,
} from "@/components/data-table/parse-filters";
import { DataTable } from "@/components/data-table/data-table";
import { buttonVariants } from "@/components/ui/button";
import { getLoans } from "@/modules/banking/queries";
import { LOAN_SORTABLE } from "@/modules/banking/service";
import { loanColumns } from "@/modules/banking/loan-columns";
import { loanFilters } from "@/modules/banking/filters";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { cn } from "@/lib/utils";
import { guardPage } from "@/lib/rbac/guard";

export default async function LoansPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("loans:manage");
  const raw = await searchParams;
  const params = parseListParams(raw, {
    sortable: LOAN_SORTABLE,
    defaultSort: { field: "createdAt", dir: "desc" },
  });

  const filters = parseFilters(raw, loanFilters);
  const { from, to } = dateBounds(filters.date);
  const { rows, total } = await getLoans({
    ...params,
    status: selectedValues<"OPEN" | "SETTLED" | "REVERSED">(filters.status),
    dateFrom: from,
    dateTo: to,
  });
  const user = await getCurrentUser();
  const canManage = can(user, "loans:manage");

  const locale = await getLocale();
  const t = (await getDictionary(locale)).banking.loan;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </div>

      <DataTable
        columns={loanColumns}
        rows={rows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
        getRowHref={(row) => `/banking/loans/${row.id}`}
        filters={loanFilters}
        export={{ resource: "loans" }}
        toolbar={
          canManage ? (
            <Link href="/banking/loans/new" className={cn(buttonVariants({ size: "sm" }))}>
              <Plus />
              {t.new}
            </Link>
          ) : undefined
        }
      />
    </div>
  );
}
