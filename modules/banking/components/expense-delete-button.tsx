"use client";

import { Trash2 } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { deleteExpenseAction } from "../actions";

// Delete is only rendered for UNPAID expenses (the server enforces the same).
export function ExpenseDeleteButton({ expenseId }: { expenseId: string }) {
  const dict = useDict();
  const t = dict.banking.expense;

  return (
    <ConfirmAction
      title={t.rowActions.delete}
      body={t.deleteConfirm}
      tone="destructive"
      confirmLabel={t.rowActions.delete}
      action={deleteExpenseAction.bind(null, expenseId)}
    >
      <Button type="button" variant="destructive" size="sm">
        <Trash2 />
        {t.rowActions.delete}
      </Button>
    </ConfirmAction>
  );
}
