import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/**
 * Detail-page vocabulary. A record page used to be an undifferentiated stack of
 * <Card>s — seven of them on a product — every section carrying the same weight,
 * so the numbers that matter were the same size as `boxType` and you had to
 * scroll to find anything.
 *
 * The shape here is: one <SummaryStrip> of the facts you came for, then
 * <SectionCard>s for the rest. The <dl> label/value pair each page used to
 * redeclare as a local `Row`/`Value` lives here once.
 */

/**
 * The band under the page header holding the handful of figures that answer
 * "what is the state of this record" without scrolling.
 */
export function SummaryStrip({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    // py-0/p-0 override Card's own --card-spacing padding: the cells carry it
    // instead, so the 1px gap-border rules run edge to edge.
    <Card className={cn("py-0", className)}>
      <CardContent className="grid grid-cols-2 gap-px bg-border p-0 sm:grid-cols-3 lg:grid-cols-4">
        {children}
      </CardContent>
    </Card>
  );
}

const TONES = {
  default: "text-foreground",
  muted: "text-muted-foreground",
  success: "text-success",
  warning: "text-warning",
  danger: "text-destructive",
  info: "text-info",
} as const;

export function SummaryItem({
  label,
  value,
  hint,
  tone = "default",
}: {
  label: string;
  /** Kept as a node so a caller can pass a badge or a currency toggle. */
  value: React.ReactNode;
  hint?: React.ReactNode;
  tone?: keyof typeof TONES;
}) {
  return (
    <div className="bg-card p-4">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </dt>
      <dd
        className={cn(
          "mt-1 text-lg font-semibold tabular-nums",
          TONES[tone],
        )}
      >
        {value}
      </dd>
      {hint && (
        <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>
      )}
    </div>
  );
}

/**
 * A titled block of a detail page. Replaces the bare
 * Card + CardHeader + CardTitle triplet so a section can carry a description
 * and its own actions without every page inventing that markup again.
 */
export function SectionCard({
  title,
  description,
  actions,
  className,
  contentClassName,
  children,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  className?: string;
  contentClassName?: string;
  children: React.ReactNode;
}) {
  return (
    <Card className={className}>
      {/* Card supplies the outer py and the gap to the content below; the
          header only needs its inline padding and the rule under it. */}
      <div className="flex items-start justify-between gap-4 border-b px-(--card-spacing) pb-(--card-spacing)">
        <div className="min-w-0 space-y-0.5">
          <h2 className="font-heading text-sm font-semibold tracking-tight">
            {title}
          </h2>
          {description && (
            <p className="text-xs text-muted-foreground">{description}</p>
          )}
        </div>
        {actions && (
          <div className="flex shrink-0 items-center gap-2">{actions}</div>
        )}
      </div>
      <CardContent className={contentClassName}>{children}</CardContent>
    </Card>
  );
}

/** Two-column detail body: the record on the left, related activity on the right. */
export function DetailColumns({
  main,
  aside,
}: {
  main: React.ReactNode;
  aside: React.ReactNode;
}) {
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="space-y-6 lg:col-span-2">{main}</div>
      <div className="space-y-6">{aside}</div>
    </div>
  );
}

/** The label/value grid inside a section. */
export function DetailGrid({
  columns = 2,
  children,
}: {
  columns?: 1 | 2 | 3;
  children: React.ReactNode;
}) {
  return (
    <dl
      className={cn(
        "grid gap-x-6 gap-y-4",
        columns === 2 && "sm:grid-cols-2",
        columns === 3 && "sm:grid-cols-2 lg:grid-cols-3",
      )}
    >
      {children}
    </dl>
  );
}

/** One label/value pair with arbitrary content — badges, links, toggles. */
export function DetailRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-1">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  );
}

/**
 * The common case: a string that may be absent. An em dash reads as "no value"
 * in both locales, so this needs no dictionary key — pages used to thread
 * `dict.<module>.noValue` through every single row to say the same thing.
 */
export function DetailValue({
  label,
  value,
  mono,
  empty = "—",
}: {
  label: string;
  value: string | null | undefined;
  mono?: boolean;
  empty?: string;
}) {
  return (
    <DetailRow label={label}>
      {value ? (
        <span className={mono ? "font-mono text-xs" : undefined}>{value}</span>
      ) : (
        <span className="text-muted-foreground">{empty}</span>
      )}
    </DetailRow>
  );
}
