"use client";

import { useActionState, useEffect, useRef } from "react";
import { useDict } from "@/components/providers/i18n-provider";
import { toast } from "@/components/ui/toast";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { adjustStockAction, type StockFormState } from "../actions";

// Controlled dialog — the caller (StockRowActions) owns `open`, since it's
// launched from a dropdown item.
export function AdjustStockDialog({
  productId,
  warehouseId,
  productLabel,
  currentQty,
  open,
  onOpenChange,
}: {
  productId: string;
  warehouseId: string;
  productLabel: string;
  currentQty: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const dict = useDict();
  const t = dict.warehouses;
  const [state, formAction, pending] = useActionState<StockFormState, FormData>(
    adjustStockAction,
    {},
  );
  const handled = useRef(false);

  useEffect(() => {
    if (state.ok && !handled.current) {
      handled.current = true;
      onOpenChange(false);
      toast.success(t.adjust.success);
    }
    if (!state.ok) handled.current = false;
  }, [state.ok, t.adjust.success, onOpenChange]);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (t.errors as Record<string, string>)[code] ?? code;
  };
  const formError = err("_form");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.adjust.title}</DialogTitle>
          <DialogDescription>
            {productLabel} · {currentQty}
          </DialogDescription>
        </DialogHeader>

        <form action={formAction} className="space-y-4">
          <input type="hidden" name="productId" value={productId} />
          <input type="hidden" name="warehouseId" value={warehouseId} />

          {formError && (
            <p className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {formError}
            </p>
          )}

          <div className="space-y-2">
            <Label htmlFor="adjust-quantity">{t.adjust.quantity}</Label>
            <Input
              id="adjust-quantity"
              name="quantity"
              type="text"
              inputMode="decimal"
              className="text-end tabular-nums"
              autoComplete="off"
            />
            {err("quantity") ? (
              <p className="text-sm text-destructive">{err("quantity")}</p>
            ) : (
              <p className="text-xs text-muted-foreground">{t.adjust.quantityHint}</p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="adjust-reason">{t.adjust.reason}</Label>
            <Textarea id="adjust-reason" name="reason" rows={2} />
          </div>

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {dict.common.cancel}
            </DialogClose>
            <Button type="submit" disabled={pending}>
              {t.adjust.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
