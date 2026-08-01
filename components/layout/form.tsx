import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/**
 * Form-page vocabulary, the counterpart to components/layout/detail.tsx.
 *
 * Long forms (the product form is 30-odd inputs) were a flat run of `<fieldset>`
 * with a bold legend and no visual grouping, one control per row, and a Save
 * button you had to scroll to the bottom to reach. These give a form the same
 * card rhythm as the detail page it saves into, a two-up grid so short inputs
 * stop eating a full row each, and an action bar that stays reachable.
 *
 * The row primitive itself is components/ui/field.tsx — unchanged, still the
 * only place a label/control/hint/error stack is defined.
 */

/** The `_form`-level error banner every module form was re-declaring inline. */
export function FormError({ children }: { children?: React.ReactNode }) {
  if (!children) return null;
  return (
    <p
      role="alert"
      className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive"
    >
      {children}
    </p>
  );
}

/**
 * A titled group of fields. Renders as a fieldset so the grouping is real for
 * assistive tech, inside a card so it is real visually too.
 */
export function FormSection({
  title,
  description,
  className,
  children,
}: {
  title: string;
  description?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <fieldset className={className}>
      <Card>
        <div className="border-b px-(--card-spacing) pb-(--card-spacing)">
          {/* Not a <legend>: it would be lifted out of flow and break the card's
              border, so the group heading is a plain element inside the card. */}
          <h2 className="font-heading text-sm font-semibold tracking-tight">
            {title}
          </h2>
          {description && (
            <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
          )}
        </div>
        {/* Sections mix loose <Field>s with <FormGrid>s; this is the gap
            between those stacked blocks. */}
        <CardContent className="space-y-5">{children}</CardContent>
      </Card>
    </fieldset>
  );
}

/**
 * Field grid. Most inputs are short (a ref, a price, a unit) and waste a full
 * row on their own; `span` lets the long ones (description, notes) opt back out.
 */
export function FormGrid({
  columns = 2,
  className,
  children,
}: {
  columns?: 1 | 2 | 3;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "grid gap-x-6 gap-y-5",
        columns === 2 && "sm:grid-cols-2",
        columns === 3 && "sm:grid-cols-2 lg:grid-cols-3",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** Makes a child of <FormGrid> take the full row. */
export function FormSpan({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return <div className={cn("sm:col-span-full", className)}>{children}</div>;
}

/**
 * The save/cancel bar. Sticks to the bottom of the scroll container so it stays
 * reachable in a long form instead of sitting below 30 inputs. Actions are
 * end-aligned, which the logical `justify-end` mirrors correctly under RTL.
 */
export function FormActions({
  hint,
  children,
}: {
  /** Optional note beside the buttons — "changes apply immediately", etc. */
  hint?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-end gap-3 rounded-xl border bg-background/85 px-4 py-3 shadow-sm backdrop-blur">
      {hint && (
        <p className="me-auto text-xs text-muted-foreground">{hint}</p>
      )}
      {children}
    </div>
  );
}
