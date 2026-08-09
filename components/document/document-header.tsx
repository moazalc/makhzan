import type { Locale } from "@/lib/i18n/config";
import { AddressLines, type DocumentParty } from "./document-sheet";

/**
 * The letterhead: who issued this, and what it is.
 *
 * Left is the organization, right is the document's own identity — title, and
 * whatever short line identifies it (a number on an invoice, a date range on a
 * statement). `badge` is for the thing that must never be mistaken for a real
 * document, e.g. an invoice's DRAFT stamp.
 *
 * The logo has no place here yet: `Organization` has no `logoPath` and there is
 * no storage layer to serve one from (spec §6.3). This is where it lands.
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
  org: Partial<DocumentParty> | null;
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
      <div>
        <h1 className="text-[16pt] font-bold leading-tight">{org?.name ?? "—"}</h1>
        {org?.legalName && <p className="text-[9pt]">{org.legalName}</p>}
        <AddressLines party={org} locale={locale} />
        {org?.taxId && (
          <p className="text-[9pt]">
            {taxIdLabel}: {org.taxId}
          </p>
        )}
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
