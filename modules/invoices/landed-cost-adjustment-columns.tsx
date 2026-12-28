import type { Column } from "@/components/data-table/types";
import { DateText } from "@/components/ui/date-text";
import { formatMoney, formatNumber } from "@/lib/format";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";

// Books 3d. What a change to a landed cost did to each product, once the goods
// were received: how much was received, how much is still on hand, and where
// the money went — into the product's cost (on hand) or to cost of goods sold
// (already sold). One row per product per change, newest change first.
const t = { en: en.purchases.landedCosts, ar: ar.purchases.landedCosts };

export type AdjustmentInput = {
  id: string;
  kind: "CREATE" | "EDIT" | "DELETE";
  date: Date | string;
  deltaMain: string;
  lines: {
    productId: string;
    productName: string;
    receivedQty: string;
    onHandQty: string;
    stockMain: string;
    cogsMain: string;
  }[];
};

export type AdjustmentRow = {
  id: string;
  kind: AdjustmentInput["kind"];
  date: Date | string;
  productName: string;
  receivedQty: string;
  onHandQty: string;
  stockMain: string;
  cogsMain: string;
};

export function flattenAdjustments(adjustments: AdjustmentInput[]): AdjustmentRow[] {
  return adjustments.flatMap((a) =>
    a.lines.map((l) => ({
      id: `${a.id}:${l.productId}`,
      kind: a.kind,
      date: a.date,
      productName: l.productName,
      receivedQty: l.receivedQty,
      onHandQty: l.onHandQty,
      stockMain: l.stockMain,
      cogsMain: l.cogsMain,
    })),
  );
}

export function landedCostAdjustmentColumns(currency: string): Column<AdjustmentRow>[] {
  const h = (key: keyof typeof t.en.adjCols) => ({
    en: t.en.adjCols[key],
    ar: t.ar.adjCols[key],
  });
  return [
    {
      id: "date",
      header: h("date"),
      cell: (r, ctx) => <DateText value={r.date} ctx={ctx} />,
    },
    {
      id: "kind",
      header: h("kind"),
      cell: (r, ctx) => t[ctx.locale].adjKind[r.kind],
    },
    { id: "product", header: h("product"), cell: (r) => <bdi>{r.productName}</bdi> },
    {
      id: "received",
      header: h("received"),
      align: "end",
      cell: (r, ctx) => formatNumber(r.receivedQty, ctx.locale, { maximumFractionDigits: 3 }),
    },
    {
      id: "onHand",
      header: h("onHand"),
      align: "end",
      cell: (r, ctx) => formatNumber(r.onHandQty, ctx.locale, { maximumFractionDigits: 3 }),
    },
    {
      id: "toStock",
      header: h("toStock"),
      align: "end",
      cell: (r, ctx) => formatMoney(r.stockMain, currency, ctx.locale),
    },
    {
      id: "toCogs",
      header: h("toCogs"),
      align: "end",
      cell: (r, ctx) => formatMoney(r.cogsMain, currency, ctx.locale),
    },
  ];
}
