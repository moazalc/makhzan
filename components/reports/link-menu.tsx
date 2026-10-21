"use client";

import Link from "next/link";
import { Check, ChevronDown } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// A button that opens a list of links — the report bar's period, compare and
// long-option controls. Links, not state: the report lives in the URL, so a
// choice is a link to the report with that choice made, and the browser's Back
// button walks the reader's own steps.
// ---------------------------------------------------------------------------

export type LinkMenuItem = { label: string; href: string; active: boolean };
export type LinkMenuGroup = { label?: string; items: LinkMenuItem[] };

export function LinkMenu({
  icon,
  label,
  value,
  groups,
  children,
  className,
}: {
  icon?: React.ReactNode;
  /** What the control is ("Compare"); shown muted before the value. */
  label?: string;
  /** The current choice, in bold. */
  value: string;
  groups: LinkMenuGroup[];
  /** Extra content under the links (the custom date range). */
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <Popover>
      <PopoverTrigger
        className={cn(buttonVariants({ variant: "outline", size: "sm" }), "gap-1.5", className)}
      >
        {icon}
        {label && <span className="text-muted-foreground">{label}:</span>}
        <span className="font-medium">{value}</span>
        <ChevronDown className="size-3.5 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent className="w-64 p-1.5">
        <div className="grid max-h-[70dvh] gap-0.5 overflow-y-auto">
          {groups.map((group, index) => (
            <div key={group.label ?? index} className="grid gap-0.5">
              {group.label && (
                <p className="px-2 pt-2 pb-0.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                  {group.label}
                </p>
              )}
              {group.items.map((item) => (
                <PopoverClose
                  key={item.href}
                  nativeButton={false}
                  render={
                    <Link
                      href={item.href}
                      aria-current={item.active ? "true" : undefined}
                      className={cn(
                        "flex items-center justify-between rounded-md px-2 py-1.5 text-sm hover:bg-accent",
                        item.active && "font-medium text-primary",
                      )}
                    />
                  }
                >
                  {item.label}
                  {item.active && <Check className="size-3.5" />}
                </PopoverClose>
              ))}
            </div>
          ))}
          {children}
        </div>
      </PopoverContent>
    </Popover>
  );
}
