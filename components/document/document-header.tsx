import type { Locale } from "@/lib/i18n/config";
import { getBrandingPaths } from "@/modules/organization/service";
import { AddressLines, type DocumentParty } from "./document-sheet";

/**
 * The letterhead: who issued this, and what it is.
 *
 * Left is the organization, right is the document's own identity — title, and
 * whatever short line identifies it (a number on an invoice, a date range on a
 * statement). `badge` is for the thing that must never be mistaken for a real
 * document, e.g. an invoice's DRAFT stamp.
 *
 * The logo is read here rather than passed in: every caller would otherwise
 * thread the same two paths through its own props for no decision of its own,
 * and `getBrandingPaths()` is `cache()`d and carries no `enforce()` precisely so
 * the print layer can call it (§6.3 finding 10) — a clerk printing a delivery
 * note has `invoices:read`, not `organization:read`, and gating it would mean
 * the company's own paper comes out unbranded for most of the people printing it.
 */
export async function DocumentHeader({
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
  const { logo } = await getBrandingPaths();

  return (
    <header className="flex items-start justify-between gap-8 border-b-2 border-black pb-4">
      <div className="flex items-start gap-4">
        {/* A plain <img> on an auth-checked route, for the same reason the
            attachment gallery uses one: next/image would need its own fetch of
            a URL it has no session for. Height-capped rather than width-capped
            so a wide wordmark and a square badge both sit on the same baseline
            as the company name beside them. `print-color-adjust` is what stops
            a browser dropping the image in its default ink-saving print mode —
            an unbranded document is the whole failure this fixes. */}
        {logo && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src="/api/files/org/logo"
            alt=""
            className="max-h-[18mm] w-auto max-w-[45mm] shrink-0 object-contain [print-color-adjust:exact]"
          />
        )}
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
