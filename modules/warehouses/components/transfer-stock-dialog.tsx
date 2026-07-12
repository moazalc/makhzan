"use client";

import { useActionState, useMemo, useState } from "react";
import { useDict } from "@/components/providers/i18n-provider";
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
import { Select } from "@/components/ui/select";
import { createTransferAction, type FormState } from "../actions";
import type { WarehousePickOption } from "../stock-columns";

// Controlled single-product transfer, launched from a stock row's dropdown. The
// source is fixed (this warehouse); the user picks a destination + quantity.
// Reuses the standalone builder's action by serializing a one-line payload.
// Success redirects (server action) to the destination's movements, so — unlike
// receive/adjust — there's no `ok`/toast round-trip here.
export function TransferStockDialog({
  productId,
  productLabel,
  fromWarehouseId,
  fromWarehouseName,
  currentQty,
  availableQty,
  warehouses,
  open,
  onOpenChange,
}: {
  productId: string;
  productLabel: string;
  fromWarehouseId: string;
  fromWarehouseName: string;
  currentQty: string;
  availableQty: string;
  warehouses: WarehousePickOption[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const dict = useDict();
  const t = dict.warehouses;
  const [state, formAction, pending] = useActionState<FormState, FormData>(
    createTransferAction,
    {},
  );

  const destinations = useMemo(
    () => warehouses.filter((w) => w.id !== fromWarehouseId),
    [warehouses, fromWarehouseId],
  );

  const [toId, setToId] = useState("");
  const [qty, setQty] = useState("");

  const available = Number(availableQty);
  const qtyNum = Number(qty);
  const qtyInvalid = qty !== "" && (!Number.isFinite(qtyNum) || qtyNum <= 0 || qtyNum > available);
  const canSubmit = Boolean(toId) && qty !== "" && !qtyInvalid;

  const payload = JSON.stringify({
    fromWarehouseId,
    toWarehouseId: toId,
    lines: qty ? [{ productId, quantity: qty }] : [],
  });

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
          <DialogTitle>{t.transfer.oneTitle}</DialogTitle>
          <DialogDescription>
            {productLabel} · {fromWarehouseName} · {currentQty}
          </DialogDescription>
        </DialogHeader>

        <form action={formAction} className="space-y-4">
          <input type="hidden" name="payload" value={payload} />

          {formError && (
            <p className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {formError}
            </p>
          )}

          <div className="space-y-2">
            <Label htmlFor="transfer-to">{t.transfer.to}</Label>
            <Select
              id="transfer-to"
              value={toId}
              onChange={(e) => setToId(e.target.value)}
            >
              <option value="" disabled>
                {t.transfer.selectTo}
              </option>
              {destinations.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.ref} · {w.name}
                </option>
              ))}
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="transfer-qty">{t.transfer.quantity}</Label>
            <Input
              id="transfer-qty"
              type="text"
              inputMode="decimal"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              className="text-end tabular-nums"
              autoComplete="off"
              aria-invalid={qtyInvalid}
            />
            <p className={qtyInvalid ? "text-sm text-destructive" : "text-xs text-muted-foreground"}>
              {qtyInvalid ? t.errors.INSUFFICIENT_STOCK : `${t.transfer.available}: ${currentQty}`}
            </p>
          </div>

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {dict.common.cancel}
            </DialogClose>
            <Button type="submit" disabled={!canSubmit || pending}>
              {t.transfer.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
