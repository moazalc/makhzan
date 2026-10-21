"use client";

import { AlertTriangle, Info } from "lucide-react";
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
  /**
   * "caution" swaps the ⓘ for a ⚠ and colours it: the same affordance, but for
   * something that is BLOCKING the reader rather than merely naming a term. A
   * grey ⓘ on a row that refuses to be edited reads as a footnote, and the one
   * question that row has to answer — "why can't I type in this?" — is the one
   * a footnote gets skipped over.
   */
  tone = "info",
  children,
  className,
}: {
  label: string;
  /**
   * "help" is a filled amber "!" — for the one explanation a whole page hangs
   * on (how a report counts its figures), which a grey ⓘ beside a title is too
   * quiet to be found.
   */
  tone?: "info" | "caution" | "help";
  children: React.ReactNode;
  className?: string;
}) {
  const Icon = tone === "caution" ? AlertTriangle : Info;
  const help = tone === "help";
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger
          type="button"
          aria-label={label}
          className={cn(
            "transition-colors",
            help
              ? "inline-grid size-5 place-items-center rounded-full bg-warning text-xs leading-none font-bold text-black/80 hover:bg-warning/85"
              : tone === "caution"
                ? "text-warning hover:text-warning/80"
                : "text-muted-foreground hover:text-foreground",
            className,
          )}
        >
          {help ? "!" : <Icon className="size-3.5" />}
        </TooltipTrigger>
        <TooltipContent className="max-w-72 flex-col items-start gap-1.5 text-start">
          {children}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
