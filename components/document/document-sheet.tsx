/**
 * Paper primitives shared by printable documents.
 *
 * Rules, taken from the invoice document that proved them: greys and one rule
 * line only, so a mono office laser prints it faithfully; no interactivity; no
 * `Decimal` ever crossing to the client; logical CSS properties (`text-start`,
 * `pe-*`) so one stylesheet serves both ar and en.
 *
 * What lives here is what has more than one caller. `line-items-table` from
 * spec §6.2 still does not: the invoice's line table (money, conditional
 * tax/discount columns), the stock document's (code + warehouse, no money at
 * all) and the payment receipt's (allocations against documents) disagree on
 * every column, so a "generic" table extracted from them would be an interface
 * invented rather than observed. See docs/gaps.md.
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
 * The issuing organization as a document sees it: a party, plus the two
 * branding slots (§6.3). Every printable read fetches the whole `Organization`
 * row, so these arrive for free — a document never has to ask for them.
 */
export type DocumentOrg = Partial<DocumentParty> & {
  logoPath?: string | null;
  stampPath?: string | null;
};

/** Paper sizes we print on. A5 is for receipts; everything else is A4. */
export const SHEET_SIZES = {
  A4: { width: "210mm", minHeight: "297mm", pad: "14mm", css: "A4" },
  A5: { width: "148mm", minHeight: "210mm", pad: "10mm", css: "A5" },
} as const;

export type SheetSize = keyof typeof SHEET_SIZES;

/**
 * One sheet of paper. `min-h` holds the page open on screen so a short document
 * still looks like paper; the print rules release it so a long one flows onto as
 * many pages as it needs.
 *
 * The `@page` rule is emitted HERE rather than in `app/(print)/layout.tsx`,
 * because paper size is a property of the document and not of the route group —
 * a payment receipt is A5 on the same layout that serves an A4 invoice. Exactly
 * one sheet renders per print route, so exactly one `@page` rule is ever in
 * play. The pagination rules stay in the layout: they were measured against
 * Gecko's fragmentation behaviour and apply to any document that runs long.
 *
 * `flow` marks a document that can legitimately run past one page. It drops the
 * flex column when printing, because Gecko fragments a multi-page flex container
 * badly and leaves a trailing blank sheet — measured, not guessed. The cost is
 * that the footer no longer pins to the bottom, which only matters on a
 * document short enough to have empty space, which by definition is not one
 * that needed `flow`.
 */
export function DocumentSheet({
  size = "A4",
  flow,
  children,
}: {
  size?: SheetSize;
  flow?: boolean;
  children: React.ReactNode;
}) {
  const paper = SHEET_SIZES[size];
  return (
    <>
      {/* Geometry is emitted under `@media screen` ONLY. The layout's print
          block releases `.doc-sheet` to `width: auto; min-height: auto` so a
          long document flows, and this style tag renders after it — an
          unqualified rule here would out-order that release and pin every
          document to one page's worth of box. */}
      <style>{`
        @page { size: ${paper.css}; margin: 0; }
        @media screen {
          .doc-sheet { width: ${paper.width}; min-height: ${paper.minHeight}; }
        }
      `}</style>
      <article
        className={`doc-sheet${flow ? " doc-sheet-flow" : ""} mx-auto flex flex-col bg-white text-[10pt] leading-relaxed text-black`}
        style={{ padding: paper.pad }}
      >
        {children}
      </article>
    </>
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

/**
 * The party a document is addressed to or from, under its own label — "Bill to"
 * on an invoice, "Received from" on a goods receipt, "Statement for" on a
 * statement. The label is what makes an address block mean something.
 */
export function PartyBlock({
  label,
  name,
  code,
  party,
  locale,
}: {
  label: string;
  name: string;
  code?: string | null;
  party: Partial<DocumentParty> | null;
  locale?: Locale;
}) {
  return (
    <div>
      <p className="mb-1 text-[8pt] font-semibold uppercase tracking-wider text-neutral-500">
        {label}
      </p>
      <p className="font-semibold">{name}</p>
      {code && <p className="font-mono text-[9pt] text-neutral-600">{code}</p>}
      <AddressLines party={party} locale={locale} />
    </div>
  );
}

/**
 * A label/value pair in a document's meta table — the small right-hand block of
 * dates and references beside the party. Renders a `<tr>`, so it belongs inside
 * a `<tbody>`.
 */
export function DocumentMeta({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <tr>
      <td className="pe-4 py-0.5 text-neutral-500">{label}</td>
      <td className={`py-0.5 text-end${mono ? " font-mono" : ""}`}>{value}</td>
    </tr>
  );
}
