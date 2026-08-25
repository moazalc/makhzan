"use client";

import { KBarResults, useMatches } from "kbar";
import { useDict } from "@/components/providers/i18n-provider";
import { ResultItem } from "./result-item";

/** The result list: section headings interleaved with rows. */
export function PaletteResults() {
  const { results, rootActionId } = useMatches();
  const dict = useDict();

  if (results.length === 0) {
    return (
      <p className="px-4 py-8 text-center text-sm text-muted-foreground">
        {dict.palette.empty}
      </p>
    );
  }

  return (
    <KBarResults
      items={results}
      // A string item is a section heading; anything else is an action.
      onRender={({ item, active }) =>
        typeof item === "string" ? (
          <div className="px-4 pt-3 pb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
            {item}
          </div>
        ) : (
          <ResultItem
            action={item}
            active={active}
            currentRootActionId={rootActionId ?? ""}
          />
        )
      }
    />
  );
}
