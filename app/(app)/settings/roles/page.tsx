import Link from "next/link";
import { Plus } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import { DataTable } from "@/components/data-table/data-table";
import { buttonVariants } from "@/components/ui/button";
import { getRoles } from "@/modules/rbac/queries";
import { ROLE_SORTABLE } from "@/modules/rbac/service";
import { roleColumns } from "@/modules/rbac/columns";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { cn } from "@/lib/utils";
import { guardPage } from "@/lib/rbac/guard";

export default async function RolesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("roles:read");
  const raw = await searchParams;
  const params = parseListParams(raw, {
    sortable: ROLE_SORTABLE,
    defaultSort: { field: "name", dir: "asc" },
  });

  const { rows, total } = await getRoles(params);

  const user = await getCurrentUser();
  const canManage = can(user, "roles:manage");

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.roles;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </div>

      <DataTable
        columns={roleColumns(canManage)}
        rows={rows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
        getRowHref={(row) => `/settings/roles/${row.id}`}
        toolbar={
          canManage ? (
            <Link
              href="/settings/roles/new"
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
