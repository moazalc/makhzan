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
  return (
    <header className="flex items-start justify-between gap-8 border-b-2 border-black pb-4">
      <div className="flex items-start gap-4">
        {org?.logoPath && (
          // eslint-disable-next-line @next/next/no-img-element -- private file behind an auth-checked route
          <img
            src={`/api/files/org/logo?v=${encodeURIComponent(org.logoPath)}`}
            alt=""
            className="h-[20mm] w-auto max-w-[45mm] shrink-0 object-contain"
          />
        )}
        <div>
          <h1 className="text-[16pt] font-bold leading-tight">{org?.name ?? "—"}</h1>
          {org?.legalName && <p className="text-[9pt]">{org.legalName}</p>}
          <AddressLines party={org ?? null} locale={locale} />
          {org?.taxId && (
            <p className="text-[9pt]">
              {taxIdLabel}: {org.taxId}
            </p>
          )}
        </div>
      </div>
      <div className="shrink-0 text-end">
        <h2 className="text-[18pt] font-bold uppercase tracking-wide">{title}</h2>
        {reference && <p className="font-mono text-[11pt]">{reference}</p>}
        {subtitle && <p className="text-[10pt]">{subtitle}</p>}
        {badge}
      </div>
    </header>
  );
}
