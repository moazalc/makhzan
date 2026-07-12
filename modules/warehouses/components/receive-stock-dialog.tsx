"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { toast } from "@/components/ui/toast";
import {
  Dialog,
  DialogTrigger,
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
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { receiveStockAction, type StockFormState } from "../actions";

export type ProductOption = { id: string; ref: string; label: string };

export function ReceiveStockDialog({
  warehouseId,
  warehouseName,
  products,
}: {
  warehouseId: string;
  warehouseName: string;
  products: ProductOption[];
}) {
  const dict = useDict();
  const t = dict.warehouses;
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState<StockFormState, FormData>(
    receiveStockAction,
    {},
  );
  const handled = useRef(false);

  useEffect(() => {
    if (state.ok && !handled.current) {
      handled.current = true;
      setOpen(false);
      toast.success(t.receive.success);
    }
    if (!state.ok) handled.current = false;
  }, [state.ok, t.receive.success]);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (t.errors as Record<string, string>)[code] ?? code;
  };
  const formError = err("_form");

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" />}>
        <Plus />
        {t.receive.trigger}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.receive.title}</DialogTitle>
          <DialogDescription>{warehouseName}</DialogDescription>
        </DialogHeader>

        <form action={formAction} className="space-y-4">
          <input type="hidden" name="warehouseId" value={warehouseId} />

          {formError && (
            <p className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {formError}
            </p>
          )}

          <div className="space-y-2">
            <Label htmlFor="receive-product">{t.receive.product}</Label>
            <Select id="receive-product" name="productId" defaultValue="">
              <option value="" disabled>
                —
              </option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.ref} · {p.label}
                </option>
              ))}
            </Select>
            {err("productId") && (
              <p className="text-sm text-destructive">{err("productId")}</p>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="receive-quantity">{t.receive.quantity}</Label>
              <Input
                id="receive-quantity"
                name="quantity"
                type="text"
                inputMode="decimal"
                className="text-end tabular-nums"
                autoComplete="off"
              />
              {err("quantity") && (
                <p className="text-sm text-destructive">{err("quantity")}</p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="receive-unitCost">{t.receive.unitCost}</Label>
              <Input
                id="receive-unitCost"
                name="unitCost"
                type="text"
                inputMode="decimal"
                className="text-end tabular-nums"
                autoComplete="off"
              />
              {err("unitCost") && (
                <p className="text-sm text-destructive">{err("unitCost")}</p>
              )}
            </div>
          </div>

          <Label className="flex items-center gap-2 font-normal">
            <Checkbox name="initial" value="on" />
            {t.receive.initial}
          </Label>

          <div className="space-y-2">
            <Label htmlFor="receive-reason">{t.receive.reason}</Label>
            <Textarea id="receive-reason" name="reason" rows={2} />
          </div>

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {dict.common.cancel}
            </DialogClose>
            <Button type="submit" disabled={pending}>
              {t.receive.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
