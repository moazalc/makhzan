"use client";

import { useDict } from "@/components/providers/i18n-provider";
import { type PageHeading } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import { AllocationForm, type AllocationWarehouse } from "./allocation-form";
import { deliverInvoiceAction } from "../actions";

export type DeliveryProduct = { productId: string; label: string; required: string };
export type DeliveryWarehouse = AllocationWarehouse;

/**
 * Delivering a sales invoice: goods OUT.
 *
 * The picker itself is AllocationForm, shared with the goods-receipt screen —
 * this is the sales-side mapping onto it. The direction is the whole difference:
 * `deliverInvoice` rejects anything that does not sum to the invoiced quantity
 * exactly, and every pick is capped by what the source warehouse actually holds,
 * so the bulk "send everything from one warehouse" control fills what it can and
 * leaves the rest visibly outstanding rather than writing a quantity the
 * transaction would refuse.
 */
export function DeliveryBuilder({
  heading,
  invoiceId,
  products,
  warehouses,
  stock,
}: {
  heading: PageHeading;
  invoiceId: string;
  products: DeliveryProduct[];
  warehouses: DeliveryWarehouse[];
  /** available per product per warehouse, as strings */
  stock: Record<string, Record<string, string>>;
}) {
  const dict = useDict();
  const t = dict.invoices.delivery;

  return (
    <AllocationForm
      heading={heading}
      mode="out"
      items={products.map((p) => ({
        productId: p.productId,
        label: p.label,
        target: p.required,
      }))}
      warehouses={warehouses}
      stock={stock}
      action={deliverInvoiceAction}
      buildPayload={(lines, note) => JSON.stringify({ invoiceId, note, lines })}
      cancelHref={`/invoices/${invoiceId}`}
      labels={{
        product: t.product,
        warehouse: t.warehouse,
        selectWarehouse: t.selectWarehouse,
        quantity: t.quantity,
        target: t.required,
        allocated: t.allocated,
        stock: t.available,
        add: t.add,
        remove: t.remove,
        note: t.note,
        addNote: t.addNote,
        bulkTitle: t.allWarehouse,
        bulkHint: t.allWarehouseHint,
        bulkApply: t.applyAll,
        viewMode: t.viewMode,
        compact: t.compact,
        detailed: t.detailed,
        statusReady: t.statusReady,
        statusRemaining: t.statusRemaining,
        statusEmpty: t.statusEmpty,
        statusOver: t.statusOver,
        shortBy: t.shortBy,
        overStock: t.overStock,
      }}
      submit={({ disabled }) => (
        <Button type="submit" size="lg" disabled={disabled}>
          {t.submit}
        </Button>
      )}
    />
  );
}
