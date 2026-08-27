import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// The wizard's position indicator.
//
// It is not navigation. Every step past the first is reachable by the browser's
// own back button (D48 is what makes that safe), and a clickable step here would
// be a second, worse version of that — one which could be clicked forward, into
// a screen whose answer has not been given yet.
//
// The sheet step is SKIPPED, not hidden, when it had nothing to ask (§11.2). It
// stays in the list greyed out, because a numbered sequence that changes length
// depending on the file is one nobody can hold in their head.
// ---------------------------------------------------------------------------

export type StepKey = "upload" | "sheet" | "map" | "review" | "done";

const ORDER: StepKey[] = ["upload", "sheet", "map", "review", "done"];

export function Steps({
  current,
  labels,
  /** True when this file gave the sheet step nothing to decide. */
  skippedSheet,
}: {
  current: StepKey;
  labels: Record<StepKey, string>;
  skippedSheet?: boolean;
}) {
  const index = ORDER.indexOf(current);

  return (
    <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      {ORDER.map((step, position) => {
        const done = position < index;
        const active = position === index;
        const skipped = step === "sheet" && skippedSheet && !active;

        return (
          <li key={step} className="flex items-center gap-2">
            {position > 0 && (
              <span aria-hidden className="text-muted-foreground/50">
                {/* A slash, not an arrow: it is direction-neutral, so the
                    sequence reads the same way round under RTL without a
                    mirrored glyph. */}
                /
              </span>
            )}
            <span
              aria-current={active ? "step" : undefined}
              className={cn(
                "flex items-center gap-1.5",
                active && "font-medium text-foreground",
                !active && done && "text-muted-foreground",
                !active && !done && "text-muted-foreground/60",
                skipped && "line-through",
              )}
            >
              {done && !skipped && (
                <Check className="size-3.5 text-success" aria-hidden />
              )}
              {labels[step]}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
