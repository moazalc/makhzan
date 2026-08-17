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
    // instead, so their rules run edge to edge.
    <Card className={cn("py-0", className)}>
      {/* auto-fit, not a fixed column count per breakpoint: a strip carries
          anywhere from three to eight figures, and fixed columns left a
          four-item strip with a third of the card empty on a wide monitor.
          Empty tracks collapse, so the cells always fill the width. */}
      <CardContent className="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] p-0">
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
    // Each cell rules all four of its own edges and pulls each rule outside
    // itself, so neighbouring rules land on the same pixel and the card's
    // overflow-hidden clips the ones at the outer edge. The strip used to get
    // its lines from a `gap-px` over a `bg-border` container, which drew the
    // grid's *unfilled* trailing cells as solid grey blocks whenever the item
    // count wasn't a multiple of the column count — five items, four columns.
    //
    // The bottom rule is the cell's own, not "the rule of the cell below": on a
    // partly-filled last row the cells above the gap had nothing underneath to
    // draw it, so a strip of eight items over six columns lost the line under
    // four of them.
    <div className="-ms-px -mt-px -mb-px border-s border-t border-b border-border bg-card p-4">
      {/* No uppercase: it costs word shape, which is the thing a tired reader
          matches on, and it does nothing at all for the Arabic labels. */}
      <dt className="text-sm font-medium text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "mt-1 text-xl font-semibold tabular-nums",
          TONES[tone],
        )}
      >
        {value}
      </dd>
      {hint && (
        <p className="mt-0.5 text-sm text-muted-foreground">{hint}</p>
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
  // A node, not a string, for the same reason PageHeader's title is: a few
  // headings carry an inline mark that has to sit WITH the title rather than in
  // the actions slot — a statement block's currency and its RECEIVABLE/PAYABLE
  // badge name the block together.
  title: React.ReactNode;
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
          <h2 className="font-heading text-lg font-semibold tracking-tight">
            {title}
          </h2>
          {description && (
            <p className="text-sm text-muted-foreground">{description}</p>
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
        // Detail pages run full-bleed now, so a two-column grid on a wide
        // monitor left ~700px of empty run between a label and the next
        // column. One more step at 2xl keeps the pairs near each other.
        "grid gap-x-8 gap-y-5",
        columns === 2 && "sm:grid-cols-2 2xl:grid-cols-3",
        columns === 3 && "sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4",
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
    <div className="min-w-0 space-y-0.5">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      {/* The value is the content; it outranks its own label in both size and
          weight, which is the opposite of how these read before. */}
      <dd className="text-base font-medium">{children}</dd>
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
        <span className={mono ? "font-mono text-sm" : undefined}>{value}</span>
      ) : (
        // An empty value should recede — it is the one case where the label is
        // the more informative half of the pair.
        <span className="font-normal text-muted-foreground">{empty}</span>
      )}
    </DetailRow>
  );
}
