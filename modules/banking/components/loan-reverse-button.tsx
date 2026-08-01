"use client";

import { Undo2 } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { reverseLoanAction } from "../actions";

// Only rendered for an OPEN loan with no repayments (the server enforces the
// same). Posts compensating entries and marks the loan REVERSED.
export function LoanReverseButton({ loanId }: { loanId: string }) {
  const t = useDict().banking.loan.reverse;

  return (
    <ConfirmAction
      title={t.trigger}
      body={t.confirm}
      tone="destructive"
      confirmLabel={t.trigger}
      action={reverseLoanAction.bind(null, loanId)}
    >
      <Button type="button" variant="destructive" size="sm">
        <Undo2 className="rtl:-scale-x-100" />
        {t.trigger}
      </Button>
    </ConfirmAction>
  );
}
