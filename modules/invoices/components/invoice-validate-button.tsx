"use client";

import { CheckCircle2 } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogClose,
} from "@/components/ui/alert-dialog";
import { validateInvoiceAction } from "../actions";

// Only rendered for DRAFT invoices; the server re-checks the state. Validating
// posts the amount owed and locks the invoice, so it goes behind a confirm.
export function InvoiceValidateButton({ invoiceId }: { invoiceId: string }) {
  const dict = useDict();
  const t = dict.invoices.invoiceDetail;

  return (
    <AlertDialog>
      <AlertDialogTrigger render={<Button size="sm" />}>
        <CheckCircle2 />
        {t.validate}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t.validateTitle}</AlertDialogTitle>
          <AlertDialogDescription>{t.validateHint}</AlertDialogDescription>
        </AlertDialogHeader>
        <form action={validateInvoiceAction.bind(null, invoiceId)}>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button type="button" variant="outline" />}>
              {dict.common.cancel}
            </AlertDialogClose>
            <Button type="submit">
              <CheckCircle2 />
              {t.validate}
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
