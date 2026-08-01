"use client";

import { useTransition } from "react";
import { Trash2 } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { deleteCategoryAction } from "../actions";

export function CategoryRowActions({ id, name }: { id: string; name: string }) {
  const t = useDict().products.categories;
  const [pending, startTransition] = useTransition();

  return (
    <ConfirmAction
      title={t.delete}
      body={name}
      tone="destructive"
      confirmLabel={t.delete}
      onConfirm={() => startTransition(() => deleteCategoryAction(id))}
    >
      <Button type="button" variant="ghost" size="icon-sm" aria-label={t.delete} disabled={pending}>
        <Trash2 className="size-4" />
      </Button>
    </ConfirmAction>
  );
}
