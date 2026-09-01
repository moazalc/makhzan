"use client";

import Link from "next/link";
import { Info } from "lucide-react";
import {
  PreviewCard,
  PreviewCardContent,
  PreviewCardTrigger,
} from "@/components/ui/preview-card";
import { useCalendar } from "@/components/providers/i18n-provider";
import { formatDate, formatMoney } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
import type { getPriceHistoryAction } from "@/modules/invoices/actions";

// Shape flows from the server action, not the server-only service module —
// same discipline the builders use for their product rows.
export type PriceHistoryEntry =
  Awaited<ReturnType<typeof getPriceHistoryAction>>[string][number];

// The little ⓘ that sits beside a price cell in the order pickers and answers
// "what did this party pay last time". Purely informational — it never writes
// to the line.
//
// A PreviewCard, NOT a Tooltip: every row carries a link to its invoice, and a
// tooltip closes as soon as the pointer leaves the trigger, so the link would be
// unreachable by mouse and absent from the tab order. That link is the whole
// point of the panel. Rendered by both builders, which supply their own labels (the
// sales side says "sold to this customer", the purchase side "bought from this
// vendor") but agree on everything else.
//
// Each row is quoted in ITS OWN document currency, never converted: Phase 3.5
// froze per-transaction rates precisely so a historical figure still means what
// it meant on the day. A dollar sale stays a dollar sale even on a dinar quote.
export function PriceHistoryTooltip({
  entries,
  locale,
  labels,
  hrefFor,
}: {
  /** Newest first. Undefined while still loading; empty means "never traded". */
  entries: PriceHistoryEntry[] | undefined;
  locale: Locale;
  labels: { trigger: string; title: string; empty: string; was: string };
  /**
   * Where the row links. Sale and purchase invoices live on different routes
   * (`/invoices/:id` vs `/invoices/purchases/:id`), so the caller decides.
   */
  hrefFor: (invoiceId: string) => string;
}) {
  const calendar = useCalendar();
  // Nothing to say yet — no party picked, or the fetch hasn't landed. Showing a
  // dead icon that opens onto "no history" would read as a fact.
  if (!entries) return null;

  return (
    <PreviewCard>
      {/* Short open delay: the default is tuned for link previews you hover past
          by accident, but this ⓘ is aimed at deliberately. */}
      <PreviewCardTrigger
        delay={150}
        type="button"
        aria-label={labels.trigger}
        className="text-muted-foreground hover:text-foreground"
      >
        <Info className="size-3.5" />
      </PreviewCardTrigger>
      <PreviewCardContent className="max-w-80 space-y-2 text-start">
        <p className="font-medium">{labels.title}</p>
        {entries.length === 0 ? (
          <p className="text-background/70">{labels.empty}</p>
        ) : (
          <ul className="space-y-1">
            {entries.map((e) => (
              <li key={e.invoiceId} className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-medium tabular-nums">
                  {formatMoney(e.unitPrice, e.currency, locale)}
                </span>
                {e.discounted && (
                  <span className="text-xs text-background/60 line-through tabular-nums">
                    {labels.was} {formatMoney(e.listPrice, e.currency, locale)}
                  </span>
                )}
                <span className="text-xs text-background/70 tabular-nums">
                  {formatDate(e.date, { locale, calendar })}
                </span>
                <Link
                  href={hrefFor(e.invoiceId)}
                  className="font-mono text-xs text-background/90 underline underline-offset-2 hover:text-background"
                >
                  {e.label}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </PreviewCardContent>
    </PreviewCard>
  );
}
