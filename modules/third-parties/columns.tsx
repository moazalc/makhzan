import Link from "next/link";
import type { ThirdParty } from "@/lib/generated/prisma/client";
import { Badge } from "@/components/ui/badge";
import type { Column } from "@/components/data-table/types";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { Locale } from "@/lib/i18n/config";
import { ThirdPartyRowActions } from "./components/third-party-row-actions";

// Column labels reuse the dictionaries so headers/enum labels stay in one place.
const dict: Record<Locale, typeof en.thirdParties> = {
  en: en.thirdParties,
  ar: ar.thirdParties,
};

export const thirdPartyColumns: Column<ThirdParty>[] = [
  {
    id: "code",
    header: { en: en.thirdParties.columns.code, ar: ar.thirdParties.columns.code },
    sortable: true,
    cell: (row) => <span className="font-mono text-xs">{row.code}</span>,
    exportValue: (row) => row.code,
  },
  {
    id: "name",
    header: { en: en.thirdParties.columns.name, ar: ar.thirdParties.columns.name },
    sortable: true,
    cell: (row) => (
      <Link
        href={`/third-parties/${row.id}`}
        className="font-medium hover:underline"
      >
        {row.displayName ?? row.name}
      </Link>
    ),
    exportValue: (row) => row.displayName ?? row.name,
  },
  {
    id: "kind",
    header: { en: en.thirdParties.columns.kind, ar: ar.thirdParties.columns.kind },
    cell: (row, { locale }) => (
      <Badge variant="secondary">
        {row.kind === "COMPANY"
          ? dict[locale].kind.company
          : dict[locale].kind.individual}
      </Badge>
    ),
    exportValue: (row, { locale }) =>
      row.kind === "COMPANY" ? dict[locale].kind.company : dict[locale].kind.individual,
  },
  {
    id: "roles",
    header: { en: en.thirdParties.columns.roles, ar: ar.thirdParties.columns.roles },
    cell: (row, { locale }) => (
      <div className="flex gap-1">
        {row.isCustomer && <Badge>{dict[locale].role.customer}</Badge>}
        {row.isVendor && (
          <Badge variant="outline">{dict[locale].role.vendor}</Badge>
        )}
      </div>
    ),
    // Both roles are possible, so the export joins them rather than picking one.
    exportValue: (row, { locale }) =>
      [
        row.isCustomer ? dict[locale].role.customer : null,
        row.isVendor ? dict[locale].role.vendor : null,
      ]
        .filter(Boolean)
        .join(" / "),
  },
  {
    id: "city",
    header: { en: en.thirdParties.columns.city, ar: ar.thirdParties.columns.city },
    sortable: true,
    cell: (row) => row.city ?? "—",
    exportValue: (row) => row.city,
  },
  {
    id: "createdAt",
    header: {
      en: en.thirdParties.columns.created,
      ar: ar.thirdParties.columns.created,
    },
    sortable: true,
    align: "end",
    cell: (row, { locale }) => (
      <span className="whitespace-nowrap text-xs text-muted-foreground">
        {new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", {
          dateStyle: "medium",
        }).format(row.createdAt)}
      </span>
    ),
    exportValue: (row) => row.createdAt,
    exportFormat: "date",
  },
  {
    id: "actions",
    header: {
      en: en.thirdParties.columns.actions,
      ar: ar.thirdParties.columns.actions,
    },
    align: "end",
    cell: (row) => <ThirdPartyRowActions id={row.id} status={row.status} />,
  },
];
