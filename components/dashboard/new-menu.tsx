import Link from "next/link";
import { ChevronDown, Plus, type LucideIcon } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";

export type NewAction = { href: string; icon: LucideIcon; label: string };

/**
 * The quick actions, folded into the header. They used to hold the best
 * column on the page — and two of them were admin settings, which is not what
 * anybody opens a dashboard to do.
 */
export function NewMenu({ label, actions }: { label: string; actions: NewAction[] }) {
  if (actions.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button />}>
        <Plus />
        {label}
        <ChevronDown className="opacity-70" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {actions.map((a) => {
          const Icon = a.icon;
          return (
            <DropdownMenuItem key={a.href} render={<Link href={a.href} />}>
              <Icon />
              {a.label}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
