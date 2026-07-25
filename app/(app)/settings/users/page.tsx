import Link from "next/link";
import { Plus } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import { DataTable } from "@/components/data-table/data-table";
import { buttonVariants } from "@/components/ui/button";
import { getUsers, getAssignableRoles } from "@/modules/rbac/queries";
import { USER_SORTABLE } from "@/modules/rbac/users-service";
import { userColumns } from "@/modules/rbac/users-columns";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { cn } from "@/lib/utils";
import { guardPage } from "@/lib/rbac/guard";

export default async function UsersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("users:read");
  const raw = await searchParams;
  const params = parseListParams(raw, {
    sortable: USER_SORTABLE,
    defaultSort: { field: "name", dir: "asc" },
  });

  const { rows, total } = await getUsers(params);
  const roles = await getAssignableRoles();

  const currentUser = await getCurrentUser();
  const canManage = can(currentUser, "users:manage");

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.users;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </div>

      <DataTable
        columns={userColumns({
          roles,
          canManage,
          currentUserId: currentUser?.id ?? "",
        })}
        rows={rows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
        toolbar={
          canManage ? (
            <Link
              href="/settings/users/new"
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
