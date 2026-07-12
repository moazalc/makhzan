"use client";

import { useTransition } from "react";
import { Trash2 } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { deleteManufacturerAction } from "../actions";

export function ManufacturerRowActions({ id, name }: { id: string; name: string }) {
  const t = useDict().products.manufacturers;
  const [pending, startTransition] = useTransition();

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={t.delete}
      disabled={pending}
      onClick={() => {
        if (!window.confirm(`${t.delete}: ${name}?`)) return;
        startTransition(() => deleteManufacturerAction(id));
      }}
    >
      <Trash2 className="size-4" />
    </Button>
  );
}
