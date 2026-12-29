import Link from "next/link";
import { Breadcrumbs, type Crumb } from "@/components/layout/breadcrumbs";
import { cn } from "@/lib/utils";

/**
 * The page-level layout contract. Every route under (app) is one of a handful of
 * archetypes — list, detail, form — and they all open the same way: a crumb
 * trail, a title, and one action cluster. This is that shape, so a page body is
 * only the part that differs.
 *
 * Before this, 79 routes hand-rolled `<h1 className="text-2xl …">` inside their
 * own flex row, which is why titles, subtitles and action placement drifted.
 */

/**
 * Every page under (app) is `full`. The capped widths are kept as an escape
 * hatch, but nothing uses them: the caps read as a bug on a wide monitor —
 * two thirds of the screen empty next to a squeezed panel — rather than as the
 * comfortable measure they're meant to be. Content is kept readable by the
 * grids inside the page (FormGrid, DetailGrid) gaining columns as the viewport
 * grows, not by walling off the page.
 */
const WIDTHS = {
  full: "",
  narrow: "max-w-4xl",
  prose: "max-w-2xl",
} as const;

export function Page({
  width = "full",
  className,
  children,
}: {
  width?: keyof typeof WIDTHS;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("space-y-6", WIDTHS[width], className)}>{children}</div>
  );
}

export type PageHeaderProps = {
  title: React.ReactNode;
  subtitle?: string;
  /** Status pill or similar, sits inline after the title. */
  badge?: React.ReactNode;
  /** Secondary identity under the title — a reference number, a date. */
  meta?: React.ReactNode;
  /** Action cluster. Use <PageActions> to get the hierarchy right. */
  actions?: React.ReactNode;
  /** Dynamic crumbs appended after the nav-derived module/page trail. */
  breadcrumbs?: Crumb[];
  hideBreadcrumbs?: boolean;
};

/**
 * The identity half of a page header, without the actions. This is what a
 * form-owning CLIENT component takes as a prop so it can render its OWN header:
 * a builder's save button has to know `canSubmit`/`pending`, which live in the
 * builder's state, so the header has to be rendered from inside it rather than
 * by the server page above. The page passes the title and crumbs; the builder
 * supplies the actions and the live `meta`.
 */
export type PageHeading = Omit<PageHeaderProps, "actions">;

export function PageHeader({
  title,
  subtitle,
  badge,
  meta,
  actions,
  breadcrumbs,
  hideBreadcrumbs,
}: PageHeaderProps) {
  // `title` is a node, not a string: a few headings carry inline marks that
  // must respond to direction — the transfer page's from→to arrow has to flip
  // under RTL, which a literal "→" in a string would not do.
  return (
    <header className="space-y-3 border-b pb-4">
      {!hideBreadcrumbs && <Breadcrumbs tail={breadcrumbs} />}

      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
            {badge}
          </div>
          {meta}
          {subtitle && (
            <p className="max-w-prose text-sm text-muted-foreground">{subtitle}</p>
          )}
        </div>

        {actions && (
          <div className="flex flex-wrap items-center gap-2 sm:shrink-0">{actions}</div>
        )}
      </div>
    </header>
  );
}

/**
 * The action hierarchy, made structural: secondary actions first, then the one
 * primary (the expected next step), then a "more" menu for the rare ones. Pass
 * them as the three slots rather than a flat row, and the ordering — including
 * the RTL flip — is handled here rather than remembered per page.
 */
export function PageActions({
  secondary,
  primary,
  more,
}: {
  secondary?: React.ReactNode;
  primary?: React.ReactNode;
  more?: React.ReactNode;
}) {
  return (
    <>
      {secondary}
      {primary}
      {more}
    </>
  );
}

/**
 * URL-driven tabs for a detail page that carries more than one table
 * (a warehouse's stock vs its movements, an account's transactions vs its
 * الآجل ledger). Links rather than state, so a tab is shareable and survives a
 * reload — which is how these were already written, just re-implemented per
 * page with a different active style each time.
 */
export function PageTabs({ children }: { children: React.ReactNode }) {
  return (
    <div
      role="tablist"
      className="flex gap-1 overflow-x-auto border-b border-foreground/10"
    >
      {children}
    </div>
  );
}

export function PageTab({
  href,
  active,
  count,
  children,
}: {
  href: string;
  active: boolean;
  /**
   * How many rows are behind the tab, shown beside its name when there are any.
   * Kept in the same text run as the label rather than wrapped in its own
   * direction: parentheses are bidi-neutral and digits are weak-LTR, so
   * `المستندات (3)` resolves correctly on its own — forcing `dir="ltr"` here is
   * what would push the group to the wrong side.
   */
  count?: number;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      role="tab"
      aria-selected={active}
      className={cn(
        "-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium transition-colors",
        active
          ? "border-primary text-foreground"
          : "border-transparent text-muted-foreground hover:border-foreground/20 hover:text-foreground",
      )}
    >
      {children}
      {count !== undefined && count > 0 && (
        <span className="ms-1.5 text-xs font-normal text-muted-foreground">
          ({count})
        </span>
      )}
    </Link>
  );
}

/** Monospaced reference line under a title (document number, SKU). */
export function PageRef({ children }: { children: React.ReactNode }) {
  return <p className="font-mono text-sm text-muted-foreground">{children}</p>;
}
