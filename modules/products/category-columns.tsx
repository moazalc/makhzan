import { Folder, CornerDownRight, CornerDownLeft } from "lucide-react";
import { isRtl } from "@/lib/i18n/config";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import { Badge } from "@/components/ui/badge";
import type { Column } from "@/components/data-table/types";
import type { CategoryListRow } from "./service";
import { CategoryRowActions } from "./components/category-row-actions";

const dict = { en: en.products.categories, ar: ar.products.categories };
const cols = { en: dict.en.columns, ar: dict.ar.columns };

export const categoryColumns: Column<CategoryListRow>[] = [
  {
    id: "name",
    header: { en: cols.en.name, ar: cols.ar.name },
    cell: (row, { locale }) => {
      const isChild = row.parentId !== null;
      // The corner marker points from a parent toward its child, so it must
      // follow the reading direction: down-right in LTR, down-left in RTL.
      const CornerIcon = isRtl(locale) ? CornerDownLeft : CornerDownRight;
      return (
        <span
          className="inline-flex items-center gap-2"
          style={{ paddingInlineStart: row.depth * 20 }}
        >
          {isChild ? (
            <CornerIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          ) : (
            <Folder className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          )}
          <span className={isChild ? "" : "font-medium"}>{row.name}</span>
          {row.nameEn && (
            <span className="text-xs text-muted-foreground" dir="ltr">
              {row.nameEn}
            </span>
          )}
        </span>
      );
    },
  },
  {
    id: "parent",
    header: { en: cols.en.parent, ar: cols.ar.parent },
    cell: (row, { locale }) =>
      row.parentName ?? (
        <span className="text-muted-foreground">{dict[locale].topLevel}</span>
      ),
  },
  {
    id: "level",
    header: { en: cols.en.level, ar: cols.ar.level },
    cell: (row, { locale }) =>
      row.parentId === null ? (
        <Badge variant="secondary">{dict[locale].level.top}</Badge>
      ) : (
        <Badge variant="outline">{dict[locale].level.sub}</Badge>
      ),
  },
  {
    id: "products",
    header: { en: cols.en.products, ar: cols.ar.products },
    align: "end",
    cell: (row) => <span className="tabular-nums">{row.productCount}</span>,
  },
  {
    id: "actions",
    header: { en: cols.en.actions, ar: cols.ar.actions },
    align: "end",
    cell: (row) => <CategoryRowActions id={row.id} name={row.name} />,
  },
];
