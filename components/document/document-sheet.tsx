/**
 * Paper primitives shared by printable documents.
 *
 * Rules, taken from the eight documents that proved them:
 *
 * - **The look lives in `app/globals.css`**, under "The paper stylesheet" —
 *   `.doc-title`, `.doc-label`, `.doc-table`, `.doc-code`. Documents compose
 *   those classes; they do not pick font sizes or cell padding out of the air.
 *   Every one of them used to, and the eight drifted apart one cell at a time.
 * - **Every string the user typed is wrapped in `<bdi>`.** A part called
 *   "بروالتي امامي كروم دودج رام 1500 2013-2018" mixes scripts, and text that
 *   inherits the page's direction instead of its own reorders into nonsense —
 *   the numbers migrate to the wrong end. `<bdi>` isolates the run without
 *   touching the cell's alignment, so columns stay flush. This is not optional
 *   polish: it is the difference between a printed part number being right and
 *   being wrong.
 * - No interactivity, and no `Decimal` ever crossing to the client.
 * - Logical CSS properties (`text-start`, `pe-*`) so one stylesheet serves ar
 *   and en.
 *
 * What lives here is what has more than one caller. A single generic line-items
 * table still does not: the invoice's (money, conditional tax/discount
 * columns), the stock document's (code + warehouse, no money at all) and the
 * voucher's (allocations against documents) disagree on every column. They
 * share `.doc-table` instead, which is the part that was genuinely common.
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
  /** The Arabic form of the name, shown on Arabic documents (see `orgName`). */
  nameAr?: string | null;
  logoPath?: string | null;
  stampPath?: string | null;
};

/**
 * Paper sizes we print on. A5 is for receipts; everything else is A4.
 *
 * `A4L` is the same sheet turned sideways, for the wide LISTS — a stock count
 * sheet or a reorder report carries a part's ref, its alternative and OEM
 * numbers and its brand, and squeezing nine columns into 180mm leaves the
 * description column too narrow to read the part name in. A document about one
 * record has never needed it and should not use it.
 */
export const SHEET_SIZES = {
  A4: { width: "210mm", minHeight: "297mm", pad: "14mm", css: "A4" },
  A4L: { width: "297mm", minHeight: "210mm", pad: "12mm", css: "A4 landscape" },
  A5: { width: "148mm", minHeight: "210mm", pad: "10mm", css: "A5" },
} as const;

export type SheetSize = keyof typeof SHEET_SIZES;

/**
 * The paper rules the print screen's options switch on: A5's tighter type, the
 * compact table for many columns, the item column's floor, the "Copy" stamp.
 * Emitted with the sheet rather than from app/globals.css so they travel with
 * the one component every document renders — and so a document always gets the
 * rules its options ask for, never a stale copy of the shared stylesheet.
 */
const OPTION_CSS = `
  /* A5: the same documents on half the width. The type steps down and headers
     may wrap, so a full set of columns still fits; when it still does not, the
     PDF route flags it and the print screen says so. Nothing is clipped. */
  .doc-a5 .doc-table { font-size: 8.5pt; }
  .doc-a5 .doc-table thead th { white-space: normal; font-size: 6.5pt; letter-spacing: 0.04em; }
  .doc-a5 .doc-table thead th, .doc-a5 .doc-table tbody td { padding-inline: 1mm; }

  /* Many columns ticked (the product markings beside the money): a tighter
     table, so the item name keeps a readable width instead of wrapping into a
     strip. The item column holds a floor; the rest share what is left. */
  .doc-table-dense { font-size: 8pt; }
  .doc-table-dense .doc-code { font-size: 7.5pt; }
  .doc-table-dense thead th { font-size: 6.5pt; letter-spacing: 0.04em; }
  .doc-table-dense thead th, .doc-table-dense tbody td { padding-inline: 1mm; }
  .doc-table .doc-desc { min-width: 48mm; }
  .doc-a5 .doc-table .doc-desc { min-width: 32mm; }

  /* The "Copy" stamp. Fixed on paper, so Chromium repeats it on every page; on
     screen it sits over the first page. */
  .doc-copy-stamp {
    position: absolute; top: 38%; left: 50%; z-index: 1;
    transform: translate(-50%, -50%) rotate(-18deg);
    border: 2.5pt solid #000; border-radius: 2mm; padding: 1mm 8mm;
    font-size: 30pt; font-weight: 700; letter-spacing: 0.12em;
    opacity: 0.28; pointer-events: none;
  }
  @media print { .doc-copy-stamp { position: fixed; } }
`;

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
  stamp,
  children,
}: {
  size?: SheetSize;
  flow?: boolean;
  /**
   * The print screen's "Copy" stamp, already in the document's language. Fixed
   * on paper, so Chromium repeats it on every page of a long document.
   */
  stamp?: string | null;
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
        ${OPTION_CSS}
      `}</style>
      <article
        className={`doc-sheet${flow ? " doc-sheet-flow" : ""}${size === "A5" ? " doc-a5" : ""} relative mx-auto flex flex-col bg-white text-[10pt] leading-relaxed text-black`}
        style={{ padding: paper.pad }}
      >
        {stamp && (
          <div className="doc-copy-stamp" aria-hidden="true">
            {stamp}
          </div>
        )}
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
  if (lines.length === 0) return null;
  return (
    <div className="doc-muted">
      {lines.map((line, index) => (
        <p key={index}>
          <bdi>{line}</bdi>
        </p>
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
  extra,
}: {
  label: string;
  name: string;
  code?: string | null;
  party: Partial<DocumentParty> | null;
  locale?: Locale;
  /**
   * Lines belonging to this document rather than to the party on file — the
   * name and number a counter took down for a walk-in, which are not an
   * address and are not stored against any account.
   */
  extra?: React.ReactNode;
}) {
  return (
    <div className="min-w-0">
      <p className="doc-label mb-1">{label}</p>
      <p className="doc-lead">
        <bdi>{name}</bdi>
      </p>
      {code && <p className="doc-code text-neutral-600">{code}</p>}
      {extra && (
        <div className="flex flex-col text-[9pt] text-neutral-600">
          {extra}
        </div>
      )}
      <AddressLines party={party} locale={locale} />
    </div>
  );
}

/**
 * The small block of dates and references that sits opposite the party — the
 * `<table>` five documents were each spelling out identically.
 */
export function DocumentMetaTable({ children }: { children: React.ReactNode }) {
  return (
    <table className="h-fit shrink-0 text-[9pt]">
      <tbody>{children}</tbody>
    </table>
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
      <td className="py-0.5 pe-4 whitespace-nowrap text-neutral-500">{label}</td>
      <td className={`py-0.5 text-end${mono ? " doc-code" : ""}`}>
        <bdi>{value}</bdi>
      </td>
    </tr>
  );
}

/**
 * A free-text block under a document's table — "Notes", and on an invoice the
 * terms. Five documents were each spelling out the same label + `pre-wrap`
 * paragraph; the only thing they disagreed on was the font size, which is
 * exactly the kind of disagreement this file exists to end.
 *
 * `<bdi>` because a note is the freest text on the sheet: it is where somebody
 * writes an Arabic sentence containing a Latin chassis number.
 */
export function DocumentNote({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section className="mt-5 break-inside-avoid">
      <p className="doc-label mb-0.5">{label}</p>
      <p className="whitespace-pre-wrap text-[9pt]">
        <bdi>{children}</bdi>
      </p>
    </section>
  );
}

/**
 * The company's terms (Settings → Preferences), printed once at the end of the
 * documents that carry them. The document decides whether it offers terms; the
 * print screen decides whether this print shows them.
 */
export function DocumentTerms({ label, text }: { label: string; text: string | null | undefined }) {
  if (!text?.trim()) return null;
  return <DocumentNote label={label}>{text.trim()}</DocumentNote>;
}
