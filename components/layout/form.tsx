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

/**
 * The `_form`-level error banner. Named for its position in a form, but it is
 * the same banner detail pages use for `?error=` redirects — one component in
 * components/ui/error-banner.tsx owns the look.
 */
export { ErrorBanner as FormError } from "@/components/ui/error-banner";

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
          {/* Same size as SectionCard's heading on the detail page this saves
              into — a form section and the section it becomes should not read
              as two different levels of thing. */}
          <h2 className="font-heading text-lg font-semibold tracking-tight">
            {title}
          </h2>
          {description && (
            <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>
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
        // Forms run full-bleed like every other page now, which on a wide
        // monitor turned a two-up grid into two ~1200px inputs — a text box
        // wider than the sentence going into it is harder to use, not easier.
        // The extra steps let the fields flow into more columns instead of
        // each one stretching, so the row fills the screen and a control keeps
        // a sane measure.
        "grid gap-x-8 gap-y-5",
        columns === 2 && "sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4",
        columns === 3 && "sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4",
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
        <p className="me-auto text-sm text-muted-foreground">{hint}</p>
      )}
      {children}
    </div>
  );
}
