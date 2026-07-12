"use client";

import { useTransition } from "react";
import Link from "next/link";
import { MoreHorizontal, Pencil, UserX, UserCheck } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { toast } from "@/components/ui/toast";
import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { toggleUserDisabledAction } from "../users-actions";

export function UserRowActions({
  id,
  disabled,
  isSelf,
}: {
  id: string;
  disabled: boolean;
  isSelf: boolean;
}) {
  const t = useDict().users;
  const [pending, startTransition] = useTransition();

  function toggle() {
    startTransition(async () => {
      await toggleUserDisabledAction(id, !disabled);
      toast.success(disabled ? t.activated : t.deactivated);
    });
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
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuItem render={<Link href={`/settings/users/${id}`} />}>
          <Pencil />
          {t.actions.edit}
        </DropdownMenuItem>
        {/* Can't disable your own account. */}
        {!isSelf && (
          <>
            <DropdownMenuSeparator />
            {disabled ? (
              <DropdownMenuItem onClick={toggle}>
                <UserCheck />
                {t.actions.activate}
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem variant="destructive" onClick={toggle}>
                <UserX />
                {t.actions.deactivate}
              </DropdownMenuItem>
            )}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
