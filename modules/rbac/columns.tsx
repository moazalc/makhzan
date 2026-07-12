import Link from "next/link";
import type { Role } from "@/lib/generated/prisma/client";
import { Badge } from "@/components/ui/badge";
import type { Column } from "@/components/data-table/types";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { Locale } from "@/lib/i18n/config";
import { RoleRowActions } from "./components/role-row-actions";

export type RoleRow = Role & {
  _count: { permissions: number; users: number };
};

const dict: Record<Locale, typeof en.roles> = { en: en.roles, ar: ar.roles };

export function roleColumns(canManage: boolean): Column<RoleRow>[] {
  const columns: Column<RoleRow>[] = [
    {
      id: "name",
      header: { en: en.roles.columns.name, ar: ar.roles.columns.name },
      sortable: true,
      cell: (row, { locale }) => (
        <span className="flex items-center gap-2">
          <Link
            href={`/settings/roles/${row.id}`}
            className="font-medium hover:underline"
          >
            {row.name}
          </Link>
          {row.isSystem && (
            <Badge variant="outline">{dict[locale].systemBadge}</Badge>
          )}
        </span>
      ),
    },
    {
      id: "description",
      header: {
        en: en.roles.columns.description,
        ar: ar.roles.columns.description,
      },
      cell: (row) => (
        <span className="text-muted-foreground">{row.description ?? "—"}</span>
      ),
    },
    {
      id: "permissions",
      header: {
        en: en.roles.columns.permissions,
        ar: ar.roles.columns.permissions,
      },
      align: "end",
      cell: (row) => row._count.permissions,
    },
    {
      id: "users",
      header: { en: en.roles.columns.users, ar: ar.roles.columns.users },
      align: "end",
      cell: (row) => row._count.users,
    },
  ];

  if (canManage) {
    columns.push({
      id: "actions",
      header: { en: en.roles.columns.actions, ar: ar.roles.columns.actions },
      align: "end",
      cell: (row) => <RoleRowActions id={row.id} isSystem={row.isSystem} />,
    });
  }

  return columns;
}
