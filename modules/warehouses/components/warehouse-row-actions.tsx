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
import type { WarehouseStatus } from "@/lib/generated/prisma/client";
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
import { archiveWarehouseAction, restoreWarehouseAction } from "../actions";

export function WarehouseRowActions({
  id,
  status,
}: {
  id: string;
  status: WarehouseStatus;
}) {
  const t = useDict().warehouses;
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
        <DropdownMenuItem render={<Link href={`/products/warehouses/${id}`} />}>
          <ExternalLink />
          {t.actions.open}
        </DropdownMenuItem>
        <DropdownMenuItem render={<Link href={`/products/warehouses/${id}/edit`} />}>
          <Pencil />
          {t.actions.edit}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {isArchived ? (
          <DropdownMenuItem
            onClick={() => startTransition(() => restoreWarehouseAction(id))}
          >
            <ArchiveRestore />
            {t.actions.restore}
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem
            variant="destructive"
            onClick={() => startTransition(() => archiveWarehouseAction(id))}
          >
            <Archive />
            {t.actions.archive}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
