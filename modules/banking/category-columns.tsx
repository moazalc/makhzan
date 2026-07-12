import type { Column } from "@/components/data-table/types";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { listExpenseCategories } from "./service";

export type CategoryRow = Awaited<ReturnType<typeof listExpenseCategories>>[number];

const header = (key: keyof typeof en.banking.expense.categories.columns) => ({
  en: en.banking.expense.categories.columns[key],
  ar: ar.banking.expense.categories.columns[key],
});

export const categoryColumns: Column<CategoryRow>[] = [
  {
    id: "name",
    header: header("name"),
    cell: (row, { locale }) => (
      <span className="font-medium">
        {locale === "ar" ? row.name : row.nameEn ?? row.name}
      </span>
    ),
  },
  {
    id: "count",
    header: header("count"),
    align: "end",
    cell: (row) => <span className="tabular-nums">{row._count.expenses}</span>,
  },
];
