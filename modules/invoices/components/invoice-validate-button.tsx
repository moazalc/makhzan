"use client";

import { CheckCircle2 } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { validateInvoiceAction } from "../actions";

// Only rendered for DRAFT invoices; the server re-checks the state. Validating
// posts the amount owed and locks the invoice, so it goes behind a confirm.
export function InvoiceValidateButton({ invoiceId }: { invoiceId: string }) {
  const t = useDict().invoices.invoiceDetail;

  return (
    <ConfirmAction
      title={t.validateTitle}
      body={t.validateHint}
      tone="warning"
      confirmLabel={t.validate}
      action={validateInvoiceAction.bind(null, invoiceId)}
    >
      <Button type="button" size="sm">
        <CheckCircle2 />
        {t.validate}
      </Button>
    </ConfirmAction>
  );
}
