"use client";

import Link from "next/link";
import { Pencil } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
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
  invoice,
}: {
  orderId: string;
  status: "DRAFT" | "CONFIRMED" | "DELIVERED" | "CANCELLED";
  invoice: { id: string; status: string } | null;
}) {
  const dict = useDict();
  const t = dict.invoices.orderDetail;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {/* Quiet and first: cancelling is final, and it used to be a red button
          the same size as Confirm, right beside it. */}
      {(status === "DRAFT" || status === "CONFIRMED") && (!invoice || invoice.status === "DRAFT") && (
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
          <SubmitButton size="sm">
            {t.confirm}
          </SubmitButton>
        </form>
      )}

      {status === "CONFIRMED" && !invoice && (
        <form action={createInvoiceFromOrderAction.bind(null, orderId)}>
          <SubmitButton size="sm">
            {t.createInvoice}
          </SubmitButton>
        </form>
      )}

      {invoice && (
        <Link href={`/invoices/${invoice.id}`} className={cn(buttonVariants({ size: "sm" }))}>
          {t.viewInvoice}
        </Link>
      )}

    </div>
  );
}
