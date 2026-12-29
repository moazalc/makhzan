"use client";

import Link from "next/link";
import { Pencil } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { cn } from "@/lib/utils";
import {
  confirmOrderAction,
  cancelOrderAction,
  createInvoiceFromOrderAction,
} from "../actions";

// Buttons shown by order status. The server re-checks every transition, so a
// stale button (e.g. a second tab) fails safely rather than corrupting state.
export function OrderActions({
  orderId,
  status,
  invoiceId,
}: {
  orderId: string;
  status: "DRAFT" | "CONFIRMED" | "DELIVERED" | "CANCELLED";
  invoiceId: string | null;
}) {
  const dict = useDict();
  const t = dict.invoices.orderDetail;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {/* Quiet and first: cancelling is final, and it used to be a red button
          the same size as Confirm, right beside it. */}
      {(status === "DRAFT" || status === "CONFIRMED") && (
        <ConfirmAction
          title={t.cancel}
          body={t.cancelConfirm}
          tone="destructive"
          confirmLabel={t.cancel}
          action={cancelOrderAction.bind(null, orderId)}
        >
          <Button type="button" size="sm" variant="ghost">
            {t.cancel}
          </Button>
        </ConfirmAction>
      )}
      {status === "DRAFT" && (
        <Link
          href={`/invoices/orders/${orderId}/edit`}
          className={cn(buttonVariants({ size: "sm", variant: "outline" }))}
        >
          <Pencil />
          {dict.invoices.form.edit}
        </Link>
      )}

      {status === "DRAFT" && (
        <form action={confirmOrderAction.bind(null, orderId)}>
          <Button type="submit" size="sm">
            {t.confirm}
          </Button>
        </form>
      )}

      {status === "CONFIRMED" && !invoiceId && (
        <form action={createInvoiceFromOrderAction.bind(null, orderId)}>
          <Button type="submit" size="sm">
            {t.createInvoice}
          </Button>
        </form>
      )}

      {invoiceId && (
        <Link href={`/invoices/${invoiceId}`} className={cn(buttonVariants({ size: "sm" }))}>
          {t.viewInvoice}
        </Link>
      )}

    </div>
  );
}
