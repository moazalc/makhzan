"use client";

import Link from "next/link";
import { Pencil } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { cn } from "@/lib/utils";
import {
  confirmPurchaseOrderAction,
  cancelPurchaseOrderAction,
  createInvoiceFromPOAction,
} from "../actions";

// Buttons shown by PO status. The server re-checks every transition, so a stale
// button fails safely. Mirror of OrderActions, pointed at the purchase actions.
export function PurchaseOrderActions({
  orderId,
  status,
  invoiceId,
}: {
  orderId: string;
  status: "DRAFT" | "CONFIRMED" | "DELIVERED" | "CANCELLED";
  invoiceId: string | null;
}) {
  const dict = useDict();
  const t = dict.purchases.orderDetail;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {/* Quiet and first, as on a sale order: cancelling is final, and it was a
          red button the same size as Confirm, right beside it. */}
      {(status === "DRAFT" || status === "CONFIRMED") && (
        <ConfirmAction
          title={t.cancel}
          body={t.cancelConfirm}
          tone="destructive"
          confirmLabel={t.cancel}
          action={cancelPurchaseOrderAction.bind(null, orderId)}
        >
          <Button type="button" size="sm" variant="ghost">
            {t.cancel}
          </Button>
        </ConfirmAction>
      )}
      {status === "DRAFT" && (
        <Link
          href={`/invoices/purchases/orders/${orderId}/edit`}
          className={cn(buttonVariants({ size: "sm", variant: "outline" }))}
        >
          <Pencil />
          {dict.purchases.form.edit}
        </Link>
      )}

      {status === "DRAFT" && (
        <form action={confirmPurchaseOrderAction.bind(null, orderId)}>
          <Button type="submit" size="sm">
            {t.confirm}
          </Button>
        </form>
      )}

      {/* No Receive button here by design. Receiving requires a validated vendor
          invoice — it's what fixes the cost the goods land at, and it's the only
          thing that keeps the landed-cost window open (see receivePurchaseOrder).
          So the route in is always the invoice; from a PO you create the invoice
          first, which is the button below. */}
      {status === "CONFIRMED" && !invoiceId && (
        <form action={createInvoiceFromPOAction.bind(null, orderId)}>
          <Button type="submit" size="sm">
            {t.createInvoice}
          </Button>
        </form>
      )}

      {invoiceId && (
        <Link
          href={`/invoices/purchases/${invoiceId}`}
          className={cn(buttonVariants({ size: "sm" }))}
        >
          {t.viewInvoice}
        </Link>
      )}

    </div>
  );
}
