"use client";

import Link from "next/link";
import { Pencil } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button, buttonVariants } from "@/components/ui/button";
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
  canReceive,
}: {
  orderId: string;
  status: "DRAFT" | "CONFIRMED" | "DELIVERED" | "CANCELLED";
  invoiceId: string | null;
  // true while any product still has an outstanding qty (receipts are partial,
  // so this stays true across instalments until the PO is fully received)
  canReceive: boolean;
}) {
  const dict = useDict();
  const t = dict.purchases.orderDetail;

  return (
    <div className="flex items-center gap-2">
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

      {/* Receiving normally happens from the vendor invoice — that's the document
          in hand when the shipment lands. It stays here only while no invoice
          exists yet, because receiving before the vendor's invoice arrives is
          allowed by design and would otherwise have nowhere to happen from. */}
      {status === "CONFIRMED" && canReceive && !invoiceId && (
        <Link
          href={`/invoices/purchases/orders/${orderId}/receive`}
          className={cn(buttonVariants({ size: "sm", variant: "outline" }))}
        >
          {t.receive}
        </Link>
      )}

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
          className={cn(buttonVariants({ size: "sm", variant: "outline" }))}
        >
          {t.viewInvoice}
        </Link>
      )}

      {(status === "DRAFT" || status === "CONFIRMED") && (
        <form
          action={cancelPurchaseOrderAction.bind(null, orderId)}
          onSubmit={(e) => {
            if (!window.confirm(t.cancelConfirm)) e.preventDefault();
          }}
        >
          <Button type="submit" size="sm" variant="destructive">
            {t.cancel}
          </Button>
        </form>
      )}
    </div>
  );
}
