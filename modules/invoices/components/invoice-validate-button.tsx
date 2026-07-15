"use client";

import { CheckCircle2 } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { validateInvoiceAction } from "../actions";

// Only rendered for DRAFT invoices; the server re-checks the state.
export function InvoiceValidateButton({ invoiceId }: { invoiceId: string }) {
  const dict = useDict();
  const t = dict.invoices.invoiceDetail;

  return (
    <form action={validateInvoiceAction.bind(null, invoiceId)}>
      <Button type="submit" size="sm">
        <CheckCircle2 />
        {t.validate}
      </Button>
    </form>
  );
}
