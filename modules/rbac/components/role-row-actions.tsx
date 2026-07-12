"use client";

import { useTransition } from "react";
import Link from "next/link";
import { MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { deleteRoleAction } from "../actions";

export function RoleRowActions({
  id,
  isSystem,
}: {
  id: string;
  isSystem: boolean;
}) {
  const t = useDict().roles;
  const [pending, startTransition] = useTransition();

  function remove() {
    startTransition(() => deleteRoleAction(id));
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(buttonVariants({ variant: "ghost", size: "icon-sm" }))}
        aria-label={t.columns.actions}
        disabled={pending}
      >
        <MoreHorizontal className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-40">
        <DropdownMenuItem render={<Link href={`/settings/roles/${id}`} />}>
          <Pencil />
          {t.actions.edit}
        </DropdownMenuItem>
        {/* System roles can't be deleted (the isSystem guardrail). */}
        {!isSystem && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={remove}>
              <Trash2 />
              {t.actions.delete}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
