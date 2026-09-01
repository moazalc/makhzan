import Link from "next/link";
import { Bookmark, X } from "lucide-react";
import { getDictionary } from "@/lib/i18n/dictionaries";
import type { Locale } from "@/lib/i18n/config";
import { cn } from "@/lib/utils";
import { deleteSavedViewAction, saveViewAction } from "@/modules/reports/actions";
import type { SavedView } from "@/modules/reports/saved-views";

// ---------------------------------------------------------------------------
// Saved views, above the report.
//
// A row of links plus one text field. It looks trivial, and it is — a view is a
// name and a query string, because the report's whole state already lives in
// the URL.
//
// What it is FOR is not trivial. The report catalogue beyond the first three is
// unknown, and this is how it gets discovered: a view somebody saves and names
// is the next report request, written in their own words, at the moment they
// wanted it. The list read a month from now is the roadmap.
// ---------------------------------------------------------------------------

export async function SavedViewsBar({
  reportKey,
  views,
  currentQuery,
  locale,
}: {
  reportKey: string;
  views: SavedView[];
  /** The query string of the view currently on screen, without a leading "?". */
  currentQuery: string;
  locale: Locale;
}) {
  const dict = await getDictionary(locale);
  const t = dict.reports.views;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Bookmark className="size-4 shrink-0 text-muted-foreground" aria-hidden />

      {views.length === 0 && (
        <span className="text-xs text-muted-foreground">{t.empty}</span>
      )}

      {views.map((view) => {
        const active = view.query === currentQuery;
        return (
          <span
            key={view.id}
            className={cn(
              "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs",
              active ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground",
            )}
          >
            <Link
              href={`/reports/${reportKey}${view.query ? `?${view.query}` : ""}`}
              aria-current={active ? "true" : undefined}
              className="hover:underline"
            >
              {view.name}
            </Link>
            {/* A delete button per view, rather than a management screen: the
                list is short by construction and a separate page for it would
                be more machinery than the feature. */}
            <form action={deleteSavedViewAction} className="contents">
              <input type="hidden" name="id" value={view.id} />
              <input type="hidden" name="reportKey" value={reportKey} />
              <button
                type="submit"
                aria-label={`${t.remove}: ${view.name}`}
                className="rounded-full p-0.5 hover:bg-destructive/10 hover:text-destructive"
              >
                <X className="size-3" aria-hidden />
              </button>
            </form>
          </span>
        );
      })}

      <form action={saveViewAction} className="flex items-center gap-1">
        <input type="hidden" name="reportKey" value={reportKey} />
        {/* The whole state, saved verbatim. Nothing is re-derived on the way
            in, so what gets opened later is exactly what is on screen now. */}
        <input type="hidden" name="query" value={currentQuery} />
        <input
          type="text"
          name="name"
          placeholder={t.placeholder}
          aria-label={t.placeholder}
          className="w-48 rounded-md border bg-background px-2 py-1 text-xs"
        />
        <button
          type="submit"
          className="rounded-md border px-2 py-1 text-xs font-medium hover:bg-accent"
        >
          {t.save}
        </button>
      </form>
    </div>
  );
}
