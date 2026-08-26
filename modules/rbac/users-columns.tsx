import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { UserAvatar } from "@/components/ui/user-avatar";
import type { Column } from "@/components/data-table/types";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { Locale } from "@/lib/i18n/config";
import type { UserRow } from "./users-service";
import { UserRowActions } from "./components/user-row-actions";

const dict: Record<Locale, typeof en.users> = { en: en.users, ar: ar.users };

export function userColumns({
  canManage,
  currentUserId,
}: {
  canManage: boolean;
  currentUserId: string;
}): Column<UserRow>[] {
  const columns: Column<UserRow>[] = [
    {
      id: "name",
      header: { en: en.users.columns.name, ar: ar.users.columns.name },
      sortable: true,
      cell: (row, { locale }) => (
        <span className="flex items-center gap-2">
          <UserAvatar id={row.id} name={row.name} imagePath={row.imagePath} />
          {canManage ? (
            <Link
              href={`/settings/users/${row.id}`}
              className="font-medium hover:underline"
            >
              {row.name}
            </Link>
          ) : (
            <span className="font-medium">{row.name}</span>
          )}
          {row.isSuperAdmin && (
            <Badge variant="secondary">{dict[locale].superAdmin}</Badge>
          )}
          {row.disabled && (
            <Badge variant="outline">{dict[locale].disabledBadge}</Badge>
          )}
        </span>
      ),
    },
    {
      id: "email",
      header: { en: en.users.columns.email, ar: ar.users.columns.email },
      sortable: true,
      cell: (row) => <span className="text-muted-foreground">{row.email}</span>,
    },
    {
      id: "role",
      header: { en: en.users.columns.role, ar: ar.users.columns.role },
      // Chips, not a picker: a user can hold several roles now, and assignment
      // lives on the user's own page where each role can be seen in full.
      cell: (row, { locale }) =>
        row.roles.length > 0 ? (
          <span className="flex flex-wrap gap-1">
            {row.roles.map((role) => (
              <Badge key={role.id} variant="secondary">
                {role.name}
              </Badge>
            ))}
          </span>
        ) : (
          <span className="text-muted-foreground">{dict[locale].noRole}</span>
        ),
    },
  ];

  if (canManage) {
    columns.push({
      id: "actions",
      header: { en: en.users.columns.actions, ar: ar.users.columns.actions },
      align: "end",
      cell: (row) => (
        <UserRowActions
          id={row.id}
          disabled={row.disabled}
          isSelf={row.id === currentUserId}
        />
      ),
    });
  }

  return columns;
}
