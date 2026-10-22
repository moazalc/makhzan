"use client";

import { useTransition } from "react";
import { Undo2 } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { toast } from "@/components/ui/toast";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { undoDiscountAction } from "../actions";

/** Undoes one late discount (#21) from its row on the payments tab. */
export function UndoDiscountButton({ discountId, invoiceId }: { discountId: string; invoiceId: string }) {
  const dict = useDict();
  const t = dict.invoices.lateDiscount;
  const [pending, start] = useTransition();

  const undo = () =>
    start(async () => {
      const result = await undoDiscountAction(discountId, invoiceId);
      if (result.ok) toast.success(t.undone);
      else
        toast.error(
          (dict.invoices.errors as Record<string, string>)[result.error ?? ""] ?? result.error ?? "",
        );
    });

  return (
    <ConfirmAction onConfirm={undo} title={t.undoConfirm} tone="warning" confirmLabel={t.undo}>
      <Button type="button" size="xs" variant="ghost" disabled={pending}>
        <Undo2 />
        {t.undo}
      </Button>
    </ConfirmAction>
  );
}
