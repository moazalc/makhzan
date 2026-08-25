"use client";

import * as React from "react";
import type { ActionId, ActionImpl } from "kbar";
import { cn } from "@/lib/utils";

/**
 * One row of the palette. A forwardRef because KBarResults measures rows to
 * virtualise the list — it needs the DOM node, not just the markup.
 */
export const ResultItem = React.forwardRef(function ResultItem(
  {
    action,
    active,
    currentRootActionId,
  }: {
    action: ActionImpl;
    active: boolean;
    currentRootActionId: ActionId;
  },
  ref: React.Ref<HTMLDivElement>,
) {
  const ancestors = React.useMemo(() => {
    if (!currentRootActionId) return action.ancestors;
    const index = action.ancestors.findIndex((a) => a.id === currentRootActionId);
    return action.ancestors.slice(index + 1);
  }, [action.ancestors, currentRootActionId]);

  return (
    <div
      ref={ref}
      className={cn(
        "flex cursor-pointer items-center justify-between gap-3 px-4 py-2.5",
        // The active row is drawn with a start-edge bar, which `border-s`
        // puts on the correct side in Arabic without a second rule.
        active && "border-s-2 border-primary bg-muted",
        // Nudged back by the bar's width so the text doesn't shift as the
        // selection moves down the list.
        active ? "ps-[calc(--spacing(4)-2px)]" : null,
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        {action.icon}
        <div className="flex min-w-0 flex-col">
          <div className="truncate text-sm">
            {ancestors.map((ancestor) => (
              <React.Fragment key={ancestor.id}>
                <span className="text-muted-foreground">{ancestor.name}</span>
                <span className="mx-1.5 text-muted-foreground">›</span>
              </React.Fragment>
            ))}
            <span>{action.name}</span>
          </div>
          {action.subtitle && (
            <span className="truncate text-xs text-muted-foreground">
              {action.subtitle}
            </span>
          )}
        </div>
      </div>

      {action.shortcut?.length ? (
        <div className="flex shrink-0 gap-1">
          {action.shortcut.map((key, i) => (
            <kbd
              key={key + i}
              className="flex h-5 items-center rounded border bg-muted px-1.5 font-mono text-[10px] font-medium"
            >
              {key}
            </kbd>
          ))}
        </div>
      ) : null}
    </div>
  );
});
