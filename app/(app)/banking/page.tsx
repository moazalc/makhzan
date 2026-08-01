import Link from "next/link";
import { Plus } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import {
  parseFilters,
  selectedValues,
} from "@/components/data-table/parse-filters";
import { DataTable } from "@/components/data-table/data-table";
import { buttonVariants } from "@/components/ui/button";
import { getAccounts } from "@/modules/banking/queries";
import { ACCOUNT_SORTABLE } from "@/modules/banking/service";
import { accountColumns } from "@/modules/banking/columns";
import { accountFilters } from "@/modules/banking/filters";
import type { Currency } from "@/lib/generated/prisma/client";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { cn } from "@/lib/utils";
import { guardPage } from "@/lib/rbac/guard";

export default async function BankingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("banking:read");
  const raw = await searchParams;
  const filters = parseFilters(raw, accountFilters);
  const status = filters.status.values[0] === "archived" ? "archived" : "active";

  const params = parseListParams(raw, {
    sortable: ACCOUNT_SORTABLE,
    defaultSort: { field: "createdAt", dir: "desc" },
  });

  const { rows, total } = await getAccounts({
    ...params,
    status,
    currency: selectedValues<Currency>(filters.currency),
  });

  const user = await getCurrentUser();
  const canCreate = can(user, "banking:create");

  const locale = await getLocale();
  const t = (await getDictionary(locale)).banking;
  const heading = status === "archived" ? t.archived : t.all;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{heading}</h1>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </div>

      <DataTable
        columns={accountColumns}
        rows={rows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
        getRowHref={(row) => `/banking/${row.id}`}
        filters={accountFilters}
        toolbar={
          canCreate ? (
            <Link href="/banking/new" className={cn(buttonVariants({ size: "sm" }))}>
              <Plus />
              {t.new}
            </Link>
          ) : undefined
        }
      />
    </div>
  );
}
