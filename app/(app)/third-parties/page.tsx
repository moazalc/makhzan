import Link from "next/link";
import { Plus } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import { parseFilters } from "@/components/data-table/parse-filters";
import { DataTable } from "@/components/data-table/data-table";
import { buttonVariants } from "@/components/ui/button";
import { getThirdParties } from "@/modules/third-parties/queries";
import {
  THIRD_PARTY_SORTABLE,
  type ThirdPartyTypeFilter,
} from "@/modules/third-parties/service";
import { thirdPartyColumns } from "@/modules/third-parties/columns";
import { thirdPartyFilters } from "@/modules/third-parties/filters";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { cn } from "@/lib/utils";
import { guardPage } from "@/lib/rbac/guard";

export default async function ThirdPartiesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("third-parties:read");
  const raw = await searchParams;
  const filters = parseFilters(raw, thirdPartyFilters);
  const type = filters.type.values[0] as ThirdPartyTypeFilter;
  const status = filters.status.values[0] === "archived" ? "archived" : "active";

  const params = parseListParams(raw, {
    sortable: THIRD_PARTY_SORTABLE,
    defaultSort: { field: "createdAt", dir: "desc" },
  });

  const { rows, total } = await getThirdParties({ ...params, type, status });

  const user = await getCurrentUser();
  const canCreate = can(user, "third-parties:create");

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const heading =
    status === "archived"
      ? dict.thirdParties.archived
      : type === "customer"
        ? dict.thirdParties.customers
        : type === "vendor"
          ? dict.thirdParties.vendors
          : dict.thirdParties.all;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{heading}</h1>
          <p className="text-sm text-muted-foreground">
            {dict.thirdParties.subtitle}
          </p>
        </div>
      </div>

      <DataTable
        columns={thirdPartyColumns}
        rows={rows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
        getRowHref={(row) => `/third-parties/${row.id}`}
        filters={thirdPartyFilters}
        export={{ resource: "third-parties" }}
        toolbar={
          canCreate ? (
            <Link
              href="/third-parties/new"
              className={cn(buttonVariants({ size: "sm" }))}
            >
              <Plus />
              {dict.thirdParties.new}
            </Link>
          ) : undefined
        }
      />
    </div>
  );
}
