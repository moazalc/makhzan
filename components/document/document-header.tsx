import { orgName } from "@/lib/org-name";
import type { Locale } from "@/lib/i18n/config";
import { AddressLines, type DocumentOrg } from "./document-sheet";

/**
 * The letterhead: who issued this, and what it is.
 *
 * Left is the organization, right is the document's own identity — title, and
 * whatever short line identifies it (a number on an invoice, a date range on a
 * statement). `badge` is for the thing that must never be mistaken for a real
 * document, e.g. an invoice's DRAFT stamp.
 *
 * ── The alignment, because it was wrong and the fix is not obvious ──
 * The logo and the identity text are `items-center`, not `items-start`. Most
 * companies here fill in a name and nothing else — no legal name, no tax id, no
 * address — so the text beside the logo is ONE LINE. Top-aligned, that single
 * line pinned to the top edge of a 16mm image and read as floating above the
 * logo rather than belonging to it. Centred, it reads as a lockup at every
 * profile length: one line sits on the logo's midline, five lines bracket it.
 * The OUTER row stays `items-start` so the title keeps the top corner, which is
 * where a reader looks for it.
 *
 * The logo comes from `Organization.logoPath` (§6.3) and is served by
 * `/api/files/org/logo`, which requires a session but no specific permission —
 * deliberately, so a clerk with only `invoices:read` still prints branded paper.
 * The stored path rides along as a cache-buster because that URL is stable
 * across replacements; without it a new logo would not show up until the
 * one-minute cache expired.
 *
 * `<img>` rather than `next/image`: the file sits behind an auth-checked route
 * that the optimizer cannot fetch, and it is a fixed-height letterhead mark on a
 * page that exists to be printed once.
 */
export function DocumentHeader({
  org,
  title,
  reference,
  subtitle,
  badge,
  taxIdLabel,
  locale,
}: {
  org: DocumentOrg | null;
  title: string;
  /** The document's number, set in mono — an invoice ref, a delivery ref. */
  reference?: string | null;
  /** Prose under the title instead of a number — a statement's period. */
  subtitle?: string | null;
  badge?: React.ReactNode;
  taxIdLabel: string;
  locale?: Locale;
}) {
  const name = orgName(org ?? null, locale ?? "en");

  return (
    <header className="doc-rule flex items-start justify-between gap-8 pb-3">
      <div className="flex items-center gap-4">
        {org?.logoPath && (
          // eslint-disable-next-line @next/next/no-img-element -- private file behind an auth-checked route
          <img
            src={`/api/files/org/logo?v=${encodeURIComponent(org.logoPath)}`}
            alt=""
            className="h-[16mm] w-auto max-w-[42mm] shrink-0 object-contain"
          />
        )}
        <div className="min-w-0">
          {/* `<bdi>` on every field the user typed. An Arabic company name that
              ends in a Latin word ("شركه 7BRO FOR AUTO PARTS CHINA") reorders
              unpredictably when it inherits the page's direction; isolated, it
              lays out by its own. Same for the address, which is why
              `AddressLines` isolates too. */}
          <h1 className="doc-org">
            <bdi>{name ?? "—"}</bdi>
          </h1>
          {org?.legalName && (
            <p className="doc-muted">
              <bdi>{org.legalName}</bdi>
            </p>
          )}
          <AddressLines party={org ?? null} locale={locale} />
          {org?.taxId && (
            <p className="doc-muted">
              {taxIdLabel}: <bdi>{org.taxId}</bdi>
            </p>
          )}
        </div>
      </div>

      <div className="shrink-0 text-end">
        <h2 className="doc-title">{title}</h2>
        {reference && <p className="doc-code mt-0.5 text-[10.5pt]">{reference}</p>}
        {/* A subtitle is a date range on a statement but a warehouse NAME on a
            count sheet, so it is isolated like any other user string. */}
        {subtitle && (
          <p className="doc-muted mt-0.5">
            <bdi>{subtitle}</bdi>
          </p>
        )}
        {badge}
      </div>
    </header>
  );
}
