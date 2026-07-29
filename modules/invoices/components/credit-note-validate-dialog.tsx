"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { toast } from "@/components/ui/toast";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { validateCreditNoteAction, type DialogFormState } from "../actions";

export type CreditNoteWarehouse = { id: string; name: string };

// A dialog rather than a one-click button because validating a credit note is
// the irreversible step: it reduces the balance and, when the goods came back,
// moves stock. It's also where OVER_SETTLEMENT and INSUFFICIENT_STOCK surface,
// and those need somewhere to be read.
//
// The restock decision lives here as well as in the builder. It was previously
// answered once, at creation, and then invisible — but it's the one thing on the
// note that moves stock, and nothing has moved until this button is pressed. So
// it's shown again, pre-set to what the draft says, and can still be changed.
export function CreditNoteValidateDialog({
  creditNoteId,
  returnToStock,
  isPurchase,
  warehouseId,
  warehouses,
  hasStockLines,
}: {
  creditNoteId: string;
  returnToStock: boolean;
  isPurchase: boolean;
  // The warehouse the draft's lines already name, when they name one.
  warehouseId: string | null;
  warehouses: CreditNoteWarehouse[];
  // False when every line is free text — nothing on the note can hold stock, so
  // the restock question has no meaning.
  hasStockLines: boolean;
}) {
  const dict = useDict();
  const t = dict.invoices.creditNote;
  const [open, setOpen] = useState(false);
  const [restock, setRestock] = useState(returnToStock);
  const [warehouse, setWarehouse] = useState(warehouseId ?? warehouses[0]?.id ?? "");
  const [state, formAction, pending] = useActionState<DialogFormState, FormData>(
    validateCreditNoteAction,
    {},
  );
  const handled = useRef(false);

  // Reopening after a failed attempt should start from the draft again, not from
  // whatever half-state the last try left behind.
  const handleOpenChange = (next: boolean) => {
    if (next) {
      setRestock(returnToStock);
      setWarehouse(warehouseId ?? warehouses[0]?.id ?? "");
    }
    setOpen(next);
  };

  useEffect(() => {
    if (state.ok && !handled.current) {
      handled.current = true;
      setOpen(false);
      toast.success(t.validateSuccess);
    }
    if (!state.ok) handled.current = false;
  }, [state.ok, t.validateSuccess]);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (dict.invoices.errors as Record<string, string>)[code] ?? code;
  };
  const formError = err("_form");

  const askRestock = hasStockLines;
  const needsWarehouse = askRestock && restock && !warehouse;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger render={<Button size="sm" />}>
        <CheckCircle2 />
        {t.validate}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.validateTitle}</DialogTitle>
        </DialogHeader>

        <form action={formAction} className="space-y-4">
          <input type="hidden" name="creditNoteId" value={creditNoteId} />

          {formError && (
            <p className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {formError}
            </p>
          )}

          <p className="text-sm text-muted-foreground">{t.validateHint}</p>

          {askRestock && (
            <div className="space-y-2 rounded-lg ring-1 ring-foreground/10 p-3">
              {/* Submitted from state rather than by the Checkbox itself, so the
                  posted value doesn't depend on the primitive's hidden-input
                  behaviour. */}
              <input type="hidden" name="returnToStock" value={restock ? "on" : "off"} />
              <div className="flex items-center gap-2">
                <Checkbox
                  id="cnv-restock"
                  checked={restock}
                  onCheckedChange={(v) => setRestock(v === true)}
                />
                <Label htmlFor="cnv-restock" className="font-medium">
                  {isPurchase ? t.returnToVendor : t.returnToStock}
                </Label>
              </div>
              <p className="text-xs text-muted-foreground">
                {isPurchase ? t.returnHintPurchase : t.returnHintSale}
              </p>

              {restock && (
                <div className="space-y-2 pt-1">
                  <Label htmlFor="cnv-warehouse">{t.cols.warehouse}</Label>
                  <Select
                    id="cnv-warehouse"
                    name="warehouseId"
                    value={warehouse}
                    onChange={(e) => setWarehouse(e.target.value)}
                  >
                    <option value="">{t.selectWarehouse}</option>
                    {warehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </Select>
                  <p className="text-xs text-muted-foreground">{t.validateHintStock}</p>
                </div>
              )}
            </div>
          )}

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {dict.common.cancel}
            </DialogClose>
            <Button type="submit" disabled={pending || needsWarehouse}>
              {t.validate}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
