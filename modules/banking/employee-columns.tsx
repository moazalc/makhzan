import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import { Badge } from "@/components/ui/badge";
import { UserAvatar } from "@/components/ui/user-avatar";
import { formatMoney } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { EmployeeRow } from "./service";

const header = (key: keyof typeof en.banking.employee.columns) => ({
  en: en.banking.employee.columns[key],
  ar: ar.banking.employee.columns[key],
});

export const employeeColumns: Column<EmployeeRow>[] = [
  {
    id: "ref",
    header: header("ref"),
    sortable: true,
    cell: (row) => (
      <Link
        href={`/banking/employees/${row.id}`}
        className="font-mono text-xs text-primary hover:underline"
      >
        {row.ref}
      </Link>
    ),
  },
  {
    id: "name",
    header: header("name"),
    sortable: true,
    cell: (row, { locale }) => (
      <span className="font-medium">{locale === "ar" ? row.name : row.nameEn ?? row.name}</span>
    ),
  },
  {
    id: "user",
    header: header("user"),
    cell: (row) =>
      row.user ? (
        <span className="flex items-center gap-2">
          <UserAvatar
            id={row.user.id}
            name={row.user.name}
            imagePath={row.user.imagePath}
          />
          {row.user.email}
        </span>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
  },
  {
    id: "baseSalary",
    header: header("baseSalary"),
    sortable: true,
    align: "end",
    cell: (row, { locale }) => (
      <span className="tabular-nums">{formatMoney(row.baseSalary, row.currency, locale)}</span>
    ),
  },
  {
    id: "advance",
    header: header("advance"),
    align: "end",
    cell: (row, { locale }) =>
      row.advanceOutstanding.isZero() ? (
        <span className="text-muted-foreground">—</span>
      ) : (
        <span className="tabular-nums font-medium">
          {formatMoney(row.advanceOutstanding, row.currency, locale)}
        </span>
      ),
  },
  {
    id: "status",
    header: header("status"),
    cell: (row, { locale }) => {
      const t = (locale === "ar" ? ar : en).banking.employee.status;
      return (
        <Badge variant={row.status === "ACTIVE" ? "secondary" : "outline"}>
          {row.status === "ACTIVE" ? t.active : t.archived}
        </Badge>
      );
    },
  },
];
