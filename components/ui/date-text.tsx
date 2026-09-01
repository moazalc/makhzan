import { formatDateCell } from "@/lib/format";
import type { CellContext } from "@/components/data-table/types";

/**
 * A date, rendered in the viewer's calendar.
 *
 * Every list cell and detail line goes through this rather than through its own
 * `Intl.DateTimeFormat`, which is what makes the calendar a preference instead
 * of a 35-file edit. The `title` is the other calendar — see `formatDateCell`:
 * a column shows one date and keeps the other a hover away, so a preference can
 * never widen a table out of its own layout.
 */
export function DateText({
  value,
  ctx,
  dateStyle,
  timeStyle,
  empty,
  className,
}: {
  value: Date | string | null | undefined;
  ctx: CellContext;
  dateStyle?: "short" | "medium" | "long";
  timeStyle?: "short" | "medium";
  empty?: string;
  className?: string;
}) {
  const { text, title } = formatDateCell(value, { ...ctx, dateStyle, timeStyle, empty });
  return (
    <span className={className} title={title}>
      {text}
    </span>
  );
}
