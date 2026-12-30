"use client";

import { useState } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Search,
} from "lucide-react";
import { isolate } from "@/lib/bidi";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/**
 * The shared chrome for the document builders — anything composed by picking
 * products out of a catalogue: the sales order, the purchase order and the
 * stock transfer.
 *
 * Why this file exists
 * --------------------
 * The builders used to be ONE long column: party, currency, rate and note each
 * on their own full-width row, then the selected lines, then the totals, then
 * the catalogue a thousand pixels further down. Composing a ten-line order meant
 * scrolling between the catalogue at the bottom and the line you just added at
 * the top, once PER LINE, because picking a part and pricing it are two halves
 * of the same act that sat a screenful apart.
 *
 * So the page no longer scrolls. It splits into two panes that scroll
 * INDEPENDENTLY: the catalogue on one side, the order on the other, with the
 * totals pinned to the bottom of the order pane. Add on the left, price on the
 * right, both in view the whole time.
 *
 * The panes are sized by `PANE_HEIGHT` below rather than by stretching to fill
 * a flex chain from the app shell. That chain (body → shell → main → page →
 * form) resolved to `auto` in practice, so the panes grew to fit their contents
 * and the page scrolled again — putting the totals back below the fold, which
 * is the one thing this layout exists to prevent.
 *
 * The document-level fields — party, currency, rate, note — are set once and
 * then never touched, so they collapse into a single bar above the panes; the
 * two with rich editors (rate, note) live behind a popover that shows their
 * current value on its face.
 *
 * Everything here is presentation. The builders keep their own state, their own
 * server actions and their own product-row markup (a sale row shows two price
 * tiers and availability, a purchase row shows moving-average cost), and pass it
 * in.
 */

// ---------------------------------------------------------------------------
// Workspace: the two-pane frame
// ---------------------------------------------------------------------------

/**
 * How tall the panes are. Self-contained on purpose — one `dvh` calculation
 * rather than a percentage inherited through five ancestors, so the panes are
 * the same predictable size wherever a builder is mounted.
 *
 * The 21rem is everything above them: the 3.5rem topbar, the page padding, the
 * page header, the document bar and the gaps between. The floor keeps the panes
 * usable on a short window (the page may then scroll a little, which is the
 * right trade at that size); the ceiling stops a tall monitor from producing a
 * pane you have to look up and down to read.
 *
 * Only from `lg`, where the panes sit side by side. Below it there is one pane
 * at a time under a document bar that has wrapped onto several rows, and a
 * fixed-height box left a phone a sliver of catalogue between that bar and the
 * tab bar. There the page simply scrolls, as a phone page should; the running
 * total stays in the page header.
 */
const PANE_HEIGHT = "lg:h-[calc(100dvh-21rem)] lg:min-h-[20rem] lg:max-h-[52rem]";
const PANE_HEIGHT_TALL = "lg:h-[calc(100dvh-21rem)] lg:min-h-[44rem] lg:max-h-[52rem]";

/**
 * Side-by-side panes on a wide screen; one pane at a time with a switcher below
 * `lg`, where two columns would leave neither usable. The badge on the order tab
 * is what tells you a part landed while you were looking at the catalogue.
 */
export function BuilderWorkspace({
  tabs,
  catalogue,
  order,
  tall = false,
}: {
  tabs: { catalogue: string; order: string; count: number };
  catalogue: React.ReactNode;
  order: React.ReactNode;
  /** The order pane's footer holds more than totals: keep room for the lines above it. */
  tall?: boolean;
}) {
  const [tab, setTab] = useState<"catalogue" | "order">("catalogue");

  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-1 rounded-lg bg-muted p-1 lg:hidden">
        <PaneTab active={tab === "catalogue"} onClick={() => setTab("catalogue")}>
          {tabs.catalogue}
        </PaneTab>
        <PaneTab active={tab === "order"} onClick={() => setTab("order")}>
          {tabs.order}
          {tabs.count > 0 && (
            <span className="ms-1.5 rounded-full bg-primary px-1.5 py-0.5 text-[0.7rem] leading-none text-primary-foreground tabular-nums">
              {tabs.count}
            </span>
          )}
        </PaneTab>
      </div>

      {/* The catalogue gets the wider share, and more of it at `2xl`, which is
          exactly where its identifier columns appear. An order line is a name
          and four narrow numbers, so the order pane needs far less. */}
      <div
        className={cn(
          // `minmax(0,1fr)` below `lg` too: an implicit column is sized by its
          // content, and the catalogue table would push it past the screen.
          "grid grid-cols-[minmax(0,1fr)] gap-3 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] 2xl:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]",
          tall ? PANE_HEIGHT_TALL : PANE_HEIGHT,
        )}
      >
        <div className={cn("min-h-0 lg:flex", tab === "catalogue" ? "flex" : "hidden")}>
          {catalogue}
        </div>
        <div className={cn("min-h-0 lg:flex", tab === "order" ? "flex" : "hidden")}>{order}</div>
      </div>
    </div>
  );
}

function PaneTab({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "flex flex-1 items-center justify-center rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
        active
          ? "bg-background text-foreground shadow-sm"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

/**
 * One pane. Header and toolbar are fixed, the body scrolls inside itself, the
 * footer is pinned — which is the whole point on the order side, where the
 * totals used to be reachable only by scrolling past every line.
 *
 * Below `lg` the pane has no height of its own (see PANE_HEIGHT): the body grows
 * and the page scrolls.
 */
export function Panel({
  title,
  meta,
  toolbar,
  footer,
  children,
}: {
  title: React.ReactNode;
  meta?: React.ReactNode;
  toolbar?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10">
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-foreground/10 px-3 py-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        {meta}
      </div>
      {toolbar && (
        <div className="shrink-0 border-b border-foreground/10 px-3 py-2">{toolbar}</div>
      )}
      {/* A size container: the catalogue's compact layout follows the PANE's
          width (PHONE_HIDDEN), which on a laptop with the sidebar open is
          barely wider than a phone. */}
      <div className="@container/pane min-h-0 flex-1 lg:overflow-auto lg:overscroll-contain">{children}</div>
      {footer && (
        <div className="shrink-0 border-t border-foreground/10 bg-muted/30">{footer}</div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Document bar: the set-once fields, on one line
// ---------------------------------------------------------------------------

export function DocBar({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex shrink-0 flex-wrap items-end gap-x-3 gap-y-2 rounded-xl bg-muted/40 px-3 py-2.5 ring-1 ring-foreground/10">
      {children}
    </div>
  );
}

export function DocField({
  label,
  htmlFor,
  className,
  children,
}: {
  label: string;
  htmlFor?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("min-w-0 space-y-1", className)}>
      <Label htmlFor={htmlFor} className="text-xs font-normal text-muted-foreground">
        {label}
      </Label>
      {children}
    </div>
  );
}

/**
 * A doc-bar slot whose editor is too tall for the bar (the rate field with its
 * conversion preview, the note textarea). The trigger carries the current value
 * so the bar still reads as a summary of the document, and a dot marks a field
 * that has been filled in — otherwise a note typed and forgotten is invisible.
 */
export function DocPopover({
  label,
  summary,
  filled,
  children,
}: {
  label: string;
  summary?: string;
  filled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Popover>
      <PopoverTrigger
        // Explicit: an unqualified <button> inside the builder's <form> submits it.
        type="button"
        className={cn(
          "flex h-8 max-w-56 items-center gap-1.5 rounded-lg border border-input bg-transparent px-2.5 text-sm transition-colors hover:bg-muted focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-expanded:bg-muted dark:bg-input/30",
        )}
      >
        <span className="shrink-0 text-muted-foreground">{label}</span>
        {/* `bdi` isolates the summary from the label beside it: a rate reads
            "1 USD = 9 LYD" left-to-right even when the chip sits in an Arabic
            bar, while an Arabic note still reads right-to-left. */}
        {summary && <bdi className="truncate tabular-nums">{summary}</bdi>}
        {filled && !summary && <span className="size-1.5 shrink-0 rounded-full bg-primary" />}
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent className="w-80 p-3">{children}</PopoverContent>
    </Popover>
  );
}

// ---------------------------------------------------------------------------
// Catalogue pane pieces
// ---------------------------------------------------------------------------

export function CatalogueSearch({
  value,
  onValueChange,
  placeholder,
  loading,
  inputRef,
}: {
  value: string;
  onValueChange: (next: string) => void;
  placeholder: string;
  loading: boolean;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}) {
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        ref={inputRef}
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
        placeholder={placeholder}
        autoComplete="off"
        className="ps-9 pe-9"
      />
      {loading && (
        <Loader2 className="absolute end-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-muted-foreground" />
      )}
    </div>
  );
}

export function CataloguePager({
  page,
  pageCount,
  total,
  loading,
  onPage,
  labels,
}: {
  page: number;
  pageCount: number;
  total: number;
  loading: boolean;
  onPage: (next: number) => void;
  labels: { prev: string; next: string };
}) {
  return (
    <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs text-muted-foreground">
      <span className="tabular-nums">{total}</span>
      <div className="flex items-center gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="icon-xs"
          aria-label={labels.prev}
          disabled={page <= 1 || loading}
          onClick={() => onPage(Math.max(1, page - 1))}
        >
          <ChevronLeft />
        </Button>
        <span className="tabular-nums">
          {page} / {pageCount}
        </span>
        <Button
          type="button"
          variant="outline"
          size="icon-xs"
          aria-label={labels.next}
          disabled={page >= pageCount || loading}
          onClick={() => onPage(Math.min(pageCount, page + 1))}
        >
          <ChevronRight />
        </Button>
      </div>
    </div>
  );
}

/**
 * The catalogue table. A table with named columns rather than a list of stacked
 * rows: the people using this scan DOWN a column — every alternative number in
 * one place, every price in another — and a two-line row with the identifiers
 * run together on a muted second line reads as a wall of text to anyone who is
 * not already fluent in the layout.
 *
 * What the narrow panes cost is columns, not information. The four identifier
 * columns (alternative number, OEM, maker, car) are real columns from `2xl` up,
 * where the pane is wide enough to hold them, and below that they fold into a
 * second line under the product name — see `SecondaryLine`. Nothing is ever
 * dropped, and the page still never scrolls sideways.
 */
export function CatalogueTable({ children }: { children: React.ReactNode }) {
  return <table className="w-full text-sm">{children}</table>;
}

/**
 * The product-name cell. `w-full max-w-0` is the classic table trick: the cell
 * takes whatever width the other columns leave and its text truncates inside
 * it. Without it the table sized the name column to the LONGEST name, so the
 * prices, the quantity and the add button scrolled out of the pane sideways —
 * on a phone, and on a laptop with the sidebar open.
 */
export const NAME_CELL = "w-full max-w-0 @max-xl/pane:col-span-full @max-xl/pane:max-w-none";

/**
 * Opaque, not translucent: rows scroll underneath it. Only where the pane
 * scrolls. Gone in a narrow pane, whose rows are cards (see CatalogueRow).
 */
export function CatalogueHead({ children }: { children: React.ReactNode }) {
  return (
    <thead className="z-10 hidden bg-card @xl/pane:table-header-group lg:sticky lg:top-0 text-xs text-muted-foreground [&_th]:border-b [&_th]:border-foreground/10 [&_th]:px-2 [&_th]:py-2 [&_th]:font-medium">
      <tr>{children}</tr>
    </thead>
  );
}

export function CatalogueBody({ children }: { children: React.ReactNode }) {
  return <tbody>{children}</tbody>;
}

export function CatalogueRow({
  selected,
  children,
}: {
  selected?: boolean;
  children: React.ReactNode;
}) {
  return (
    <tr
      className={cn(
        "border-t border-foreground/5 transition-colors hover:bg-muted/40 [&>td]:px-2 [&>td]:py-1.5 [&>td]:whitespace-nowrap",
        // A narrow pane makes each row a two-line card: the name across the
        // full width, then the price, the quantity and the add button. As
        // table cells they left the name a third of a phone's width.
        "@max-xl/pane:grid @max-xl/pane:grid-cols-[minmax(0,1fr)_auto_auto] @max-xl/pane:items-center @max-xl/pane:[&>td]:py-1 @max-xl/pane:[&>td]:text-start",
        // The quantity box: the name cell takes all spare width (NAME_CELL), so
        // an input with no width of its own would be squeezed to nothing.
        // In the narrow card it has a width of its own: an input's intrinsic width
        // would otherwise swallow the price's column.
        "[&_input]:min-w-20 @max-xl/pane:[&_input]:w-20",
        selected && "bg-primary/5",
      )}
    >
      {children}
    </tr>
  );
}

/**
 * Columns that only exist once the pane is wide enough to hold them — the
 * pane's width (see Panel), not the screen's: on a wide screen the sidebar and
 * the order pane still take half of it.
 */
export const WIDE_COL = "hidden @6xl/pane:table-cell";

/**
 * Columns a narrow pane has no room for — the ref, the second price, the stock.
 * A narrow row keeps the name, the price you tap to add, the quantity and the
 * add button; the rest moves under the name in a `PhoneLine`.
 *
 * "Narrow" is the pane under 36rem, not the screen: a phone, and also a laptop
 * with the sidebar open, where the two panes sit side by side.
 */
export const PHONE_HIDDEN = "hidden @xl/pane:table-cell";

/** The price column that stays on a phone, where every pixel goes to the name. */
export const PRICE_COL = "w-20 @xl/pane:w-24";

/** The `PHONE_HIDDEN` values, under the product name, in a narrow pane only. */
export function PhoneLine({ children }: { children: React.ReactNode }) {
  return (
    <span className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted-foreground tabular-nums @xl/pane:hidden">
      {children}
    </span>
  );
}

/** The quantity column: narrow enough on a phone to leave the name its room. */
export const QTY_COL = "w-16 @xl/pane:w-24";

/**
 * Those same values under the product name, on the widths where they have no
 * column of their own. Hidden exactly where `WIDE_COL` appears, so a value is
 * shown once and never twice.
 */
export function SecondaryLine({ values }: { values: (string | null | undefined)[] }) {
  // Each keeps its own direction: a part number is Latin however the page runs.
  const sub = values.filter((v): v is string => Boolean(v)).map(isolate).join(" · ");
  if (!sub) return null;
  return <span className="block truncate text-xs text-muted-foreground @6xl/pane:hidden">{sub}</span>;
}

export function CatalogueEmpty({ colSpan, children }: { colSpan: number; children: React.ReactNode }) {
  return (
    <tr>
      <td colSpan={colSpan} className="px-3 py-10 text-center text-sm text-muted-foreground">
        {children}
      </td>
    </tr>
  );
}
