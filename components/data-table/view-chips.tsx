import Link from "next/link";
import { cn } from "@/lib/utils";

export type ViewChip = {
  key: string;
  label: string;
  href: string;
  active: boolean;
  count?: number;
  /** Draws the count in the warning colour — "Late 4" should not read like "Paid 4". */
  alert?: boolean;
};

/**
 * The handful of views a list is mostly opened for — "late", "to invoice" —
 * one click each, with how many rows are behind them. Links, not state: a chip
 * is a URL, so it can be bookmarked and shared like any other filter.
 */
export function ViewChips({ chips }: { chips: ViewChip[] }) {
  return (
    <nav className="flex flex-wrap gap-2">
      {chips.map((c) => (
        <Link
          key={c.key}
          href={c.href}
          aria-current={c.active ? "page" : undefined}
          className={cn(
            "rounded-full border px-3.5 py-1.5 text-sm transition-colors",
            c.active ? "border-foreground bg-foreground text-background" : "hover:border-ring",
          )}
        >
          {c.label}
          {c.count !== undefined && (
            <span
              className={cn(
                "ms-1.5 tabular-nums",
                c.active
                  ? "opacity-80"
                  : c.alert && c.count > 0
                    ? "font-medium text-destructive"
                    : "text-muted-foreground",
              )}
            >
              {c.count}
            </span>
          )}
        </Link>
      ))}
    </nav>
  );
}

/**
 * The href for one chip: the current query with `view` set (or removed for the
 * default) and the page reset — page 3 of "all" is not page 3 of "late".
 */
export function viewHref(
  path: string,
  raw: Record<string, string | string[] | undefined>,
  view: string | null,
) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    if (key === "view" || key === "page" || value === undefined) continue;
    params.set(key, Array.isArray(value) ? value[0] : value);
  }
  if (view) params.set("view", view);
  const qs = params.toString();
  return qs ? `${path}?${qs}` : path;
}
