"use client";

import Link from "next/link";
import { Copy } from "lucide-react";
import { Banner } from "./banner";
import { StatusBadge } from "./status-badge";
import { Button } from "./button";
import { useDict } from "@/components/providers/i18n-provider";
import type { DupeKind } from "@/lib/dupe-keys";

// ---------------------------------------------------------------------------
// The "this already exists" panel, shared by the third-party and product forms.
//
// It is a CAUTION, not an error. The submission is valid and will be accepted
// the moment the person says so — what the panel buys is that they had to look
// at the existing rows first. A red form would say "you did something wrong",
// which is untrue often enough (two real customers do share a name) that people
// would learn to click past it, and a warning everyone clicks past is worse
// than no warning: it costs a keystroke and detects nothing.
//
// Two details are load-bearing, and both are pinned in
// tests/duplicate-warning.test.tsx:
//
//   • "Save anyway" is a submit BUTTON carrying `confirmDuplicate=1` as its own
//     name/value, NOT a hidden input. A hidden input would be sent on the first
//     submit too, and the warning would never appear.
//   • Every match opens in a NEW TAB. The answer to "is this the same customer"
//     is on the other record, and navigating there would discard the form the
//     person has just filled in.
// ---------------------------------------------------------------------------

export type DuplicateMatch = {
  id: string;
  /** The human handle — a party code or a product ref. */
  ref: string;
  label: string;
  status: "ACTIVE" | "ARCHIVED";
  matchedOn: DupeKind[];
};

export function DuplicateWarning({
  matches,
  hrefFor,
  pending,
}: {
  matches: DuplicateMatch[];
  hrefFor: (id: string) => string;
  pending?: boolean;
}) {
  const dict = useDict();
  const t = dict.duplicates;
  if (matches.length === 0) return null;

  return (
    <Banner
      tone="caution"
      icon={Copy}
      title={matches.length === 1 ? t.titleOne : t.titleMany}
    >
      <div className="space-y-3">
        <p>{t.description}</p>

        <ul className="space-y-1.5">
          {matches.map((match) => (
            <li key={match.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Link
                href={hrefFor(match.id)}
                target="_blank"
                rel="noreferrer"
                className="font-medium text-foreground underline underline-offset-2"
              >
                {/* Both halves inside <bdi>: a part number or a party name can
                    mix scripts, and an unisolated Latin run reorders inside an
                    RTL line — the same defect the print layer fixed. */}
                <bdi>{match.ref}</bdi> — <bdi>{match.label}</bdi>
              </Link>
              {match.status === "ARCHIVED" && (
                // The case worth the whole feature: re-creating an archived
                // customer splits their receivable across two accounts, and
                // the right move is to restore rather than create.
                <StatusBadge tone="neutral" label={t.archived} />
              )}
              <span className="text-xs text-muted-foreground">
                {match.matchedOn.map((kind) => t.matchedOn[kind]).join(t.separator)}
              </span>
            </li>
          ))}
        </ul>

        <Button
          type="submit"
          name="confirmDuplicate"
          value="1"
          variant="outline"
          size="sm"
          disabled={pending}
        >
          {t.saveAnyway}
        </Button>
      </div>
    </Banner>
  );
}
