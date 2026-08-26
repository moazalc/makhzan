import Link from "next/link";
import type { Column } from "@/components/data-table/types";
import { Badge } from "@/components/ui/badge";
import { formatNumber, decimalToNumber } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import type { MovementRow, MovementSource } from "./service";

const header = (key: keyof typeof en.products.tabs.movement.columns) => ({
  en: en.products.tabs.movement.columns[key],
  ar: ar.products.tabs.movement.columns[key],
});

const dict = (locale: "en" | "ar") => (locale === "ar" ? ar : en);

const typeLabel = (type: string, locale: "en" | "ar") =>
  (dict(locale).warehouses.movements.types as Record<string, string>)[type] ?? type;

// Positive deltas read green, negative red — the direction at a glance. Same
// renderer as the warehouse register; a ledger should not change colours
// depending on which page you opened it from.
function signedDelta(value: unknown, locale: "en" | "ar") {
  const n = Number(String(value));
  const formatted = formatNumber(Math.abs(n), locale, { maximumFractionDigits: 3 });
  const sign = n > 0 ? "+" : n < 0 ? "−" : "";
  return { text: `${sign}${formatted}`, positive: n > 0, negative: n < 0 };
}

/**
 * The product's own ledger: every count change, newest first, with the document
 * that caused it.
 *
 * `sources` is the resolved `sourceType`/`sourceId` map (see
 * `resolveMovementSources`) — the loose citation turned into a link and a
 * party name. A movement whose source does not resolve, or which never had one
 * (a hand-made receipt or correction), falls back to its reason text.
 */
export function productMovementColumns({
  sources,
}: {
  sources: Map<string, MovementSource>;
}): Column<MovementRow>[] {
  return [
    {
      id: "date",
      header: header("date"),
      sortable: true,
      cell: (row, { locale }) => (
        <span className="whitespace-nowrap text-xs text-muted-foreground">
          {new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", {
            dateStyle: "medium",
            timeStyle: "short",
          }).format(row.createdAt)}
        </span>
      ),
      exportValue: (row) => row.createdAt,
      exportFormat: "datetime",
    },
    {
      id: "movement",
      header: header("movement"),
      cell: (row, { locale }) => (
        <Badge variant="outline" className="whitespace-nowrap">
          {typeLabel(row.type, locale)}
        </Badge>
      ),
      exportValue: (row, { locale }) => typeLabel(row.type, locale),
    },
    {
      id: "party",
      header: header("party"),
      cell: (row) => (
        <span className="text-sm">{sources.get(row.id)?.partyName ?? "—"}</span>
      ),
      exportValue: (row) => sources.get(row.id)?.partyName ?? null,
    },
    {
      id: "source",
      header: header("source"),
      cell: (row, { locale }) => {
        const source = sources.get(row.id);
        if (!source) {
          // No document behind it: a hand-made receipt or a correction. The
          // reason IS the source here — the coded one names what happened and
          // the note explains this particular row.
          const t = dict(locale).warehouses.adjust;
          const coded = row.reasonCode ? t.reasons[row.reasonCode] : null;
          return (
            <span className="text-xs text-muted-foreground">
              {coded ?? dict(locale).products.tabs.movement.manual}
              {row.reason && <span className="block">{row.reason}</span>}
            </span>
          );
        }
        return source.href ? (
          <Link href={source.href} className="font-mono text-xs hover:underline">
            {source.ref}
          </Link>
        ) : (
          <span className="font-mono text-xs text-muted-foreground">{source.ref}</span>
        );
      },
      exportValue: (row, { locale }) =>
        sources.get(row.id)?.ref ??
        [row.reasonCode ? dict(locale).warehouses.adjust.reasons[row.reasonCode] : null, row.reason]
          .filter(Boolean)
          .join(" — "),
    },
    {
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
    },
    {
      id: "quantity",
      header: header("quantity"),
      align: "end",
      cell: (row, { locale }) => {
        const d = signedDelta(row.qtyDelta, locale);
        return (
          <span
            className={
              "whitespace-nowrap tabular-nums font-medium " +
              (d.positive ? "text-success" : d.negative ? "text-destructive" : "")
            }
          >
            {d.text}
          </span>
        );
      },
      // The sign is data, not decoration — the export keeps it.
      exportValue: (row) => decimalToNumber(row.qtyDelta),
      exportFormat: "number",
    },
    {
      // Already stored on every row, and the thing that makes a ledger
      // auditable: without it, "how did we get to 117" is a hand sum.
      id: "balance",
      header: header("balance"),
      align: "end",
      cell: (row, { locale }) => (
        <span className="whitespace-nowrap tabular-nums text-muted-foreground">
          {formatNumber(row.qtyAfter, locale, { maximumFractionDigits: 3 })}
        </span>
      ),
      exportValue: (row) => decimalToNumber(row.qtyAfter),
      exportFormat: "number",
    },
  ];
}
