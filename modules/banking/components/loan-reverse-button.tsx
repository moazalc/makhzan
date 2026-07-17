"use client";

import { Undo2 } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { reverseLoanAction } from "../actions";

// Only rendered for an OPEN loan with no repayments (the server enforces the
// same). Posts compensating entries and marks the loan REVERSED.
export function LoanReverseButton({ loanId }: { loanId: string }) {
  const t = useDict().banking.loan.reverse;

  return (
    <form
      action={reverseLoanAction.bind(null, loanId)}
      onSubmit={(e) => {
        if (!window.confirm(t.confirm)) e.preventDefault();
      }}
    >
      <Button type="submit" variant="destructive" size="sm">
        <Undo2 className="rtl:-scale-x-100" />
        {t.trigger}
      </Button>
    </form>
  );
}
