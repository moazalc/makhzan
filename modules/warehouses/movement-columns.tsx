import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import { DateText } from "@/components/ui/date-text";
import { Badge } from "@/components/ui/badge";
import { formatNumber, decimalToNumber } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { MovementRow } from "./service";

const header = (key: keyof typeof en.warehouses.movements.columns) => ({
  en: en.warehouses.movements.columns[key],
  ar: ar.warehouses.movements.columns[key],
});

const typeLabel = (type: string, locale: "en" | "ar") =>
  ((locale === "ar" ? ar : en).warehouses.movements.types as Record<string, string>)[
    type
  ] ?? type;

// Positive deltas read green, negative red — the direction of the move at a glance.
function signedDelta(value: unknown, locale: "en" | "ar") {
  const n = Number(String(value));
  const formatted = formatNumber(Math.abs(n), locale, { maximumFractionDigits: 3 });
  const sign = n > 0 ? "+" : n < 0 ? "−" : "";
  return { text: `${sign}${formatted}`, positive: n > 0, negative: n < 0 };
}

// Factory: the global movements page shows the warehouse column; the per-warehouse
// tab hides it (context is already the warehouse).
export function movementColumns({
  showWarehouse,
}: {
  showWarehouse: boolean;
}): Column<MovementRow>[] {
  const cols: Column<MovementRow>[] = [
    {
      id: "date",
      header: header("date"),
      cell: (row, ctx) => (
        <DateText
          value={row.createdAt}
          ctx={ctx}
          timeStyle="short"
          className="whitespace-nowrap text-xs text-muted-foreground"
        />
      ),
      exportValue: (row) => row.createdAt,
      exportFormat: "datetime",
    },
    {
      id: "product",
      header: header("product"),
      cell: (row) => (
        <Link href={`/products/${row.product.id}`} className="hover:underline">
          <span className="font-mono text-xs text-muted-foreground">{row.product.ref}</span>{" "}
          {row.product.label}
        </Link>
      ),
      exportValue: (row) => `${row.product.ref} ${row.product.label}`,
    },
  ];

  if (showWarehouse) {
    cols.push({
      id: "warehouse",
      header: header("warehouse"),
      cell: (row) => (
        <Link
          href={`/products/warehouses/${row.warehouse.id}`}
          className="hover:underline"
        >
          {row.warehouse.name}
        </Link>
      ),
      exportValue: (row) => row.warehouse.name,
    });
  }

  cols.push(
    {
      id: "type",
      header: header("type"),
      cell: (row, { locale }) => (
        <Badge variant="outline" className="whitespace-nowrap">
          {typeLabel(row.type, locale)}
        </Badge>
      ),
      exportValue: (row, { locale }) => typeLabel(row.type, locale),
    },
    {
      id: "delta",
      header: header("delta"),
      align: "end",
      cell: (row, { locale }) => {
        const d = signedDelta(row.qtyDelta, locale);
        return (
          <span
            className={
              "whitespace-nowrap tabular-nums font-medium " +
              (d.positive
                ? "text-success"
                : d.negative
                  ? "text-destructive"
                  : "")
            }
          >
            {d.text}
          </span>
        );
      },
      // The sign is data, not decoration: it is what makes an OUT movement an
      // OUT movement, so the export keeps the raw signed number.
      exportValue: (row) => decimalToNumber(row.qtyDelta),
      exportFormat: "number",
    },
    {
      id: "after",
      header: header("after"),
      align: "end",
      cell: (row, { locale }) => (
        <span className="whitespace-nowrap tabular-nums text-muted-foreground">
          {formatNumber(row.qtyAfter, locale, { maximumFractionDigits: 3 })}
        </span>
      ),
      exportValue: (row) => decimalToNumber(row.qtyAfter),
      exportFormat: "number",
    },
    {
      // The coded reason names what happened (and is countable); the free note
      // explains this one row. Both, or the dash when neither applies — every
      // movement that is not a hand-made one is explained by its document.
      id: "reason",
      header: header("reason"),
      cell: (row, { locale }) => {
        // A transfer's explanation is its printed note.
        if (row.transfer) {
          return (
            <Link
              href={`/products/warehouses/transfers/${row.transfer.id}/print`}
              className="font-mono text-xs hover:underline"
            >
              {row.transfer.ref}
            </Link>
          );
        }
        const coded = row.reasonCode
          ? (locale === "ar" ? ar : en).warehouses.adjust.reasons[row.reasonCode]
          : null;
        if (!coded && !row.reason) return <span className="text-xs text-muted-foreground">—</span>;
        return (
          <span className="text-xs text-muted-foreground">
            {coded}
            {coded && row.reason && " — "}
            {row.reason}
          </span>
        );
      },
      exportValue: (row, { locale }) =>
        [
          row.transfer?.ref,
          row.reasonCode
            ? (locale === "ar" ? ar : en).warehouses.adjust.reasons[row.reasonCode]
            : null,
          row.reason,
        ]
          .filter(Boolean)
          .join(" — ") || null,
    },
  );

  return cols;
}
