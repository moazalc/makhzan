"use client";

import { Info } from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// The small ⓘ next to a label whose name is not self-explanatory.
//
// It carries its own TooltipProvider so it can be dropped into a Server
// Component — the pages that need it (a filter bar, a form label) are server
// rendered, and requiring each to wrap itself in a provider would mean every
// one of them becoming a client component for the sake of one icon.
//
// For an explanation the reader needs BEFORE acting, use a Banner instead: a
// tooltip is opt-in, and anything load-bearing should not be.
// ---------------------------------------------------------------------------

export function InfoTooltip({
  /** Accessible name for the trigger — what the icon is about, in a few words. */
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger
          type="button"
          aria-label={label}
          className={cn(
            "text-muted-foreground transition-colors hover:text-foreground",
            className,
          )}
        >
          <Info className="size-3.5" />
        </TooltipTrigger>
        <TooltipContent className="max-w-72 flex-col items-start gap-1.5 text-start">
          {children}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
