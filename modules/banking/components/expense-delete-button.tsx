"use client";

import { Trash2 } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { deleteExpenseAction } from "../actions";

// Delete is only rendered for UNPAID expenses (the server enforces the same).
export function ExpenseDeleteButton({ expenseId }: { expenseId: string }) {
  const dict = useDict();
  const t = dict.banking.expense;

  return (
    <form
      action={deleteExpenseAction.bind(null, expenseId)}
      onSubmit={(e) => {
        if (!window.confirm(t.deleteConfirm)) e.preventDefault();
      }}
    >
      <Button type="submit" variant="destructive" size="sm">
        <Trash2 />
        {t.rowActions.delete}
      </Button>
    </form>
  );
}
