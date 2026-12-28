import { DataTable } from "@/components/data-table/data-table";
import { parseFilters } from "@/components/data-table/parse-filters";
import type { Column } from "@/components/data-table/types";
import { formatMoney, formatNumber } from "@/lib/format";
import { parseListParams } from "@/lib/list-params";
import type { Locale } from "@/lib/i18n/config";
import {
  ORDER_LINE_SORTABLE,
  filterInvoiceLines,
  invoiceLineFilters,
  orderLineTotals,
  sortOrderLines,
} from "../line-list";
import type { MoneyView } from "../money-view";
import type { OrderDetail } from "../service";

type Line = OrderDetail["lines"][number];

const LINE_PAGE_SIZES = [10, 20, 50] as const;

/**
 * A sale or purchase order's lines, as the invoice's products tab shows its
 * own: search, brand/car filters, sort, totals and export, all in memory over
 * the lines already loaded with the order (modules/invoices/line-list.ts).
 */
export function OrderLinesTable({
  order,
  columns,
  view,
  raw,
  locale,
}: {
  order: OrderDetail;
  columns: Column<Line>[];
  view: Pick<MoneyView, "currency" | "m">;
  raw: Record<string, string | string[] | undefined>;
  locale: Locale;
}) {
  const docDiscountPct = Number(order.discountPct.toString());
  const listParams = parseListParams(raw, {
    sortable: ORDER_LINE_SORTABLE,
    pageSizeOptions: LINE_PAGE_SIZES,
  });
  const filterDefs = invoiceLineFilters(order.lines);
  const filters = parseFilters(raw, filterDefs);
  const lines = sortOrderLines(
    filterInvoiceLines(order.lines, {
      q: listParams.q,
      brand: filters.brand.values,
      car: filters.car.values,
    }),
    listParams.sort,
    docDiscountPct,
  );
  const totals = orderLineTotals(lines, docDiscountPct);
  const start = (listParams.page - 1) * listParams.pageSize;

  return (
    <DataTable
      columns={columns}
      rows={lines.slice(start, start + listParams.pageSize)}
      total={lines.length}
      page={listParams.page}
      pageSize={listParams.pageSize}
      pageSizeOptions={[...LINE_PAGE_SIZES]}
      sort={listParams.sort}
      searchValue={listParams.q}
      getRowId={(l) => l.id}
      filters={filterDefs}
      export={{ resource: "order-lines", params: { orderId: order.id } }}
      totals={{
        qty: (
          <span className="tabular-nums">
            {formatNumber(totals.qty.toString(), locale, { maximumFractionDigits: 3 })}
          </span>
        ),
        total: <span className="tabular-nums">{formatMoney(view.m(totals.total), view.currency, locale)}</span>,
      }}
    />
  );
}
