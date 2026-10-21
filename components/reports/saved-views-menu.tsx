"use client";

import Link from "next/link";
import { Bookmark, ChevronDown, X } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { buttonVariants } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { deleteSavedViewAction, saveViewAction } from "@/modules/reports/actions";
import type { SavedView } from "@/modules/reports/saved-views";

// ---------------------------------------------------------------------------
// Saved views, as a menu by the title rather than a row of chips above the
// report. A view is a name and a query string — the report's whole state is in
// the URL — so opening one is a link, and saving one stores what is on screen.
//
// What it is FOR: a view somebody saves and names is the next report request,
// written in their own words. The list read a month from now is the roadmap.
// ---------------------------------------------------------------------------

export function SavedViewsMenu({
  reportKey,
  views,
  currentQuery,
}: {
  reportKey: string;
  views: SavedView[];
  /** The query string of the view on screen, without a leading "?". */
  currentQuery: string;
}) {
  const t = useDict().reports.views;
  const active = views.find((view) => view.query === currentQuery);

  return (
    <Popover>
      <PopoverTrigger className={cn(buttonVariants({ variant: "outline", size: "sm" }), "gap-1.5")}>
        <Bookmark className="size-4" aria-hidden />
        {active ? <span className="font-medium">{active.name}</span> : t.label}
        <ChevronDown className="size-3.5 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-2">
        <div className="grid gap-0.5">
          {views.length === 0 && <p className="px-2 py-1.5 text-sm text-muted-foreground">{t.empty}</p>}
          {views.map((view) => (
            <div
              key={view.id}
              className={cn(
                "flex items-center justify-between gap-2 rounded-md px-2 py-1 text-sm hover:bg-accent",
                view.id === active?.id && "font-medium text-primary",
              )}
            >
              <Link href={`/reports/${reportKey}${view.query ? `?${view.query}` : ""}`} className="min-w-0 flex-1 truncate">
                {view.name}
              </Link>
              <form action={deleteSavedViewAction}>
                <input type="hidden" name="id" value={view.id} />
                <input type="hidden" name="reportKey" value={reportKey} />
                <button
                  type="submit"
                  aria-label={`${t.remove}: ${view.name}`}
                  className="rounded p-0.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              </form>
            </div>
          ))}
        </div>
        <form action={saveViewAction} className="mt-2 flex items-center gap-1.5 border-t pt-2">
          <input type="hidden" name="reportKey" value={reportKey} />
          {/* The whole state, saved verbatim: what opens later is what is on screen now. */}
          <input type="hidden" name="query" value={currentQuery} />
          <input
            type="text"
            name="name"
            required
            placeholder={t.placeholder}
            aria-label={t.placeholder}
            className="min-w-0 flex-1 rounded-md border bg-background px-2 py-1 text-sm"
          />
          <button type="submit" className="rounded-md border px-2 py-1 text-sm font-medium hover:bg-accent">
            {t.save}
          </button>
        </form>
      </PopoverContent>
    </Popover>
  );
}
