/**
 * Paper primitives shared by printable documents.
 *
 * Rules, taken from the invoice document that proved them: greys and one rule
 * line only, so a mono office laser prints it faithfully; no interactivity; no
 * `Decimal` ever crossing to the client; logical CSS properties (`text-start`,
 * `pe-*`) so one stylesheet serves both ar and en.
 *
 * Scope note: the `@page` rules still live in `app/(print)/layout.tsx` and are
 * A4 for every document. Moving them in here so size can vary per document is
 * what A5 receipts will need — it buys the statement nothing, so it waits for
 * the document that actually has a different size.
 */

import { countryName } from "@/lib/countries";
import type { Locale } from "@/lib/i18n/config";

export type DocumentParty = {
  name: string;
  legalName?: string | null;
  taxId?: string | null;
  email: string | null;
  phone: string | null;
  website?: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string | null;
};

/**
 * One A4 sheet. `min-h` holds the page open on screen so a short document still
 * looks like paper; the print rules in the layout release it so a long one
 * flows onto as many pages as it needs.
 */
export function DocumentSheet({ children }: { children: React.ReactNode }) {
  return (
    <article className="doc-sheet mx-auto flex min-h-[297mm] w-[210mm] flex-col bg-white p-[14mm] text-[10pt] leading-relaxed text-black">
      {children}
    </article>
  );
}

/**
 * The postal lines of an org or a party, in reading order.
 *
 * `locale` resolves the stored ISO code to a country name. It is optional
 * because the code is still better than nothing, but on a document that goes to
 * a customer a bare "CN" is not an address line — pass it.
 */
export function AddressLines({
  party,
  locale,
}: {
  party: Partial<DocumentParty> | null;
  locale?: Locale;
}) {
  if (!party) return null;
  const cityLine = [party.city, party.state, party.postalCode].filter(Boolean).join(", ");
  const country = locale ? countryName(party.country, locale) : party.country;
  const lines = [party.addressLine1, party.addressLine2, cityLine, country].filter(Boolean);
  return (
    <div className="text-[9pt] text-neutral-700">
      {lines.map((line, index) => (
        <p key={index}>{line}</p>
      ))}
    </div>
  );
}
