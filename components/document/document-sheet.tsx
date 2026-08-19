/**
 * Paper primitives shared by printable documents.
 *
 * Rules, taken from the invoice document that proved them: greys and one rule
 * line only, so a mono office laser prints it faithfully; no interactivity; no
 * `Decimal` ever crossing to the client; logical CSS properties (`text-start`,
 * `pe-*`) so one stylesheet serves both ar and en.
 *
 * What lives here is what has more than one caller. `line-items-table` and
 * `totals-block` from spec §6.2 do not: the invoice's line table and the stock
 * document's disagree on their columns, and one of them carries no money at
 * all, so a "generic" line table extracted from those two would be an interface
 * invented rather than observed. Same for the signature block, which the stock
 * document alone uses. See docs/gaps.md.
 *
 * Paper size lives HERE, not in `app/(print)/layout.tsx`, because `@page` is
 * document-scoped: one global rule means every document is A4 forever, and a
 * receipt printed on A4 is most of a wasted sheet. A print route renders
 * exactly one sheet, so the sheet is the right thing to declare its own
 * geometry (spec §6.2).
 */

import { countryName } from "@/lib/countries";
import type { Locale } from "@/lib/i18n/config";

/**
 * The sizes a document can be, with the on-screen box that matches each. Full
 * class strings rather than interpolated fragments — Tailwind scans source
 * text, so `w-[${x}]` would produce no CSS at all.
 */
const SHEETS = {
  A4: { box: "min-h-[297mm] w-[210mm]", width: "210mm" },
  A5: { box: "min-h-[210mm] w-[148mm]", width: "148mm" },
} as const;

export type SheetSize = keyof typeof SHEETS;

/** The on-screen width of a sheet, for chrome that must line up with it. */
export function sheetWidth(size: SheetSize = "A4") {
  return SHEETS[size].width;
}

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
  /** Paper size. Drives both the on-screen box and the `@page` rule. */
  size?: SheetSize;
  flow?: boolean;
  children: React.ReactNode;
}) {
  const sheet = SHEETS[size];
  return (
    <>
      {/* `@page` cannot be scoped to an element, so this is a page-wide
          declaration that happens to be emitted by the only sheet on the page.
          A print route that rendered two differently-sized sheets would have
          them fight — it would also be a document that does not exist. */}
      <style>{`@page { size: ${size}; margin: 0; }`}</style>
      <article
        className={`doc-sheet${flow ? " doc-sheet-flow" : ""} mx-auto flex ${sheet.box} flex-col bg-white p-[14mm] text-[10pt] leading-relaxed text-black`}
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
