"use client";

import { useTransition } from "react";
import Link from "next/link";
import {
  MoreHorizontal,
  Pencil,
  ExternalLink,
  Archive,
  ArchiveRestore,
} from "lucide-react";
import type { BankAccountStatus } from "@/lib/generated/prisma/client";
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
import { archiveAccountAction, restoreAccountAction } from "../actions";

export function AccountRowActions({
  id,
  status,
}: {
  id: string;
  status: BankAccountStatus;
}) {
  const t = useDict().banking;
  const [pending, startTransition] = useTransition();
  const isArchived = status === "ARCHIVED";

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
        <DropdownMenuItem render={<Link href={`/banking/${id}`} />}>
          <ExternalLink />
          {t.actions.open}
        </DropdownMenuItem>
        <DropdownMenuItem render={<Link href={`/banking/${id}/edit`} />}>
          <Pencil />
          {t.actions.edit}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {isArchived ? (
          <DropdownMenuItem
            onClick={() => startTransition(() => restoreAccountAction(id))}
          >
            <ArchiveRestore />
            {t.actions.restore}
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem
            variant="destructive"
            onClick={() => startTransition(() => archiveAccountAction(id))}
          >
            <Archive />
            {t.actions.archive}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
