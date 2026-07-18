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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { validateVendorInvoiceAction, type DialogFormState } from "../actions";

// Validating a vendor invoice needs the vendor's OWN invoice number, so it's a small
// dialog rather than a one-click button (unlike a customer invoice we issue).
export function VendorInvoiceValidateDialog({ invoiceId }: { invoiceId: string }) {
  const dict = useDict();
  const t = dict.purchases.validate;
  const action = validateVendorInvoiceAction.bind(null, invoiceId);
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState<DialogFormState, FormData>(action, {});
  const handled = useRef(false);

  useEffect(() => {
    if (state.ok && !handled.current) {
      handled.current = true;
      setOpen(false);
      toast.success(t.success);
    }
    if (!state.ok) handled.current = false;
  }, [state.ok, t.success]);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (dict.invoices.errors as Record<string, string>)[code] ?? code;
  };
  const formError = err("_form");

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" />}>
        <CheckCircle2 />
        {dict.purchases.invoiceDetail.validate}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
        </DialogHeader>

        <form action={formAction} className="space-y-4">
          {formError && (
            <p className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {formError}
            </p>
          )}

          <p className="text-sm text-muted-foreground">{t.hint}</p>

          <div className="space-y-2">
            <Label htmlFor="vendor-ref">{t.vendorRef}</Label>
            <Input
              id="vendor-ref"
              name="vendorRef"
              type="text"
              autoComplete="off"
              placeholder={t.vendorRefPlaceholder}
            />
            {err("vendorRef") && <p className="text-sm text-destructive">{err("vendorRef")}</p>}
          </div>

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {dict.common.cancel}
            </DialogClose>
            <Button type="submit" disabled={pending}>
              {t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
