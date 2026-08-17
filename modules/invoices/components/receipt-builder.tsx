"use client";

import { useDict } from "@/components/providers/i18n-provider";
import { type PageHeading } from "@/components/layout/page";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { AllocationForm, type AllocationWarehouse } from "./allocation-form";
import { receivePurchaseOrderAction } from "../actions";

export type ReceiptProduct = {
  productId: string;
  label: string;
  ordered: string;
  received: string; // already received by earlier instalments
  remaining: string; // the ceiling for this receipt
};
export type ReceiptWarehouse = AllocationWarehouse;

const FORM_ID = "receipt-form";

/**
 * Receiving a purchase order: goods IN.
 *
 * The purchase-side mapping onto AllocationForm, shared with the delivery
 * screen. Receipts are PARTIAL — each product may take anything from nothing up
 * to its outstanding quantity, so a short shipment is recorded now and the rest
 * later — and nothing is capped by stock, because a warehouse always has room
 * for more. That is the entire difference from the sales side, and it lives in
 * `mode="in"`.
 */
export function ReceiptBuilder({
  heading,
  orderId,
  products,
  warehouses,
  onHand,
  warnLanded,
  landedCostsHref,
}: {
  heading: PageHeading;
  orderId: string;
  products: ReceiptProduct[];
  warehouses: ReceiptWarehouse[];
  /** current on-hand per product per warehouse (informational only), as strings */
  onHand: Record<string, Record<string, string>>;
  /** Nothing has been recorded against this shipment yet and the landed-cost
   *  window is still open. Receiving is what closes it, so the warning belongs
   *  ON the button rather than in a banner above a long form nobody scrolls
   *  back up through. */
  warnLanded: boolean;
  landedCostsHref: string;
}) {
  const dict = useDict();
  const t = dict.purchases.receive;

  return (
    <AllocationForm
      formId={FORM_ID}
      heading={heading}
      mode="in"
      items={products.map((p) => ({
        productId: p.productId,
        label: p.label,
        target: p.remaining,
        // Only worth showing once an earlier instalment has landed.
        hint:
          Number(p.received) > 0
            ? `${t.ordered}: ${Number(p.ordered)} · ${t.alreadyReceived}: ${Number(p.received)}`
            : undefined,
      }))}
      warehouses={warehouses}
      stock={onHand}
      action={receivePurchaseOrderAction}
      buildPayload={(lines, note) => JSON.stringify({ orderId, note, lines })}
      cancelHref={`/invoices/purchases/orders/${orderId}`}
      labels={{
        product: t.product,
        warehouse: t.warehouse,
        selectWarehouse: t.selectWarehouse,
        quantity: t.quantity,
        target: t.outstanding,
        allocated: t.allocated,
        stock: t.onHand,
        add: t.split,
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
        <ConfirmAction
          enabled={warnLanded}
          title={t.landedWarningTitle}
          body={t.landedWarning}
          tone="warning"
          confirmLabel={t.receiveAnyway}
          secondary={{ label: t.landedWarningAction, href: landedCostsHref }}
          formId={FORM_ID}
        >
          <Button type="submit" size="lg" disabled={disabled}>
            {t.submit}
          </Button>
        </ConfirmAction>
      )}
    />
  );
}
