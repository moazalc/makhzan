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

const WIDTHS = {
  /** List pages and dashboards — the table wants the room. */
  full: "",
  /** Detail and form pages — long measure hurts scanning of label/value pairs. */
  narrow: "max-w-4xl",
  /** Single-column forms and settings panels. */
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

export function PageHeader({
  title,
  subtitle,
  /** Status pill or similar, sits inline after the title. */
  badge,
  /** Secondary identity under the title — a reference number, a date. */
  meta,
  /** Action cluster. Use <PageActions> to get the hierarchy right. */
  actions,
  /** Dynamic crumbs appended after the nav-derived module/page trail. */
  breadcrumbs,
  hideBreadcrumbs,
}: {
  title: string;
  subtitle?: string;
  badge?: React.ReactNode;
  meta?: React.ReactNode;
  actions?: React.ReactNode;
  breadcrumbs?: Crumb[];
  hideBreadcrumbs?: boolean;
}) {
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
          <div className="flex shrink-0 items-center gap-2">{actions}</div>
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

/** Monospaced reference line under a title (document number, SKU). */
export function PageRef({ children }: { children: React.ReactNode }) {
  return <p className="font-mono text-xs text-muted-foreground">{children}</p>;
}
