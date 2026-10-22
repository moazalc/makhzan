import {
  DocumentMeta as Meta,
  DocumentMetaTable,
  DocumentNote,
  DocumentSheet,
  DocumentTerms,
  PartyBlock,
  type DocumentOrg,
} from "@/components/document/document-sheet";
import { defaultPrint, type DocumentPrint } from "@/lib/print/config";
import { brandOf } from "./print-columns";
import { SignatureBlock } from "@/components/document/signature-block";
import { DocumentFooter } from "@/components/document/document-footer";
import { DocumentHeader } from "@/components/document/document-header";
import { formatDate } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
import type { Calendar } from "@/lib/calendar/config";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import type { PrintableStockDoc } from "../service";

// The printable stock document, shared by the delivery note (goods out) and the
// goods receipt note (goods in). Same paper conventions as InvoiceDocument: a
// server component wearing the paper stylesheet from `app/globals.css`, forced
// onto white/black so the app's dark theme can never bleed onto the page.
//
// Deliberately carries NO money. This is the paper a driver or a storeman signs;
// unit costs and totals are our commercial figures and belong on the invoice.
// The one thing it adds over the invoice is the warehouse column and a signature
// block — the two facts the physical hand-over turns on.

export function StockDocument({
  doc,
  org,
  locale,
  calendar,
  dict,
  print,
}: {
  doc: PrintableStockDoc;
  org: DocumentOrg | null;
  locale: Locale;
  calendar: Calendar;
  dict: Dictionary;
  print?: DocumentPrint;
}) {
  const t = dict.invoices.stockDoc;
  const isReceipt = doc.kind === "RECEIPT";
  const { view, terms, stamp } = print ?? defaultPrint(isReceipt ? "receipt" : "delivery");
  const showIdx = view.col("idx");
  const showCode = view.col("code");
  const showAlt = view.col("alternativeNumber") && doc.lines.some((l) => l.alternativeNumber);
  const showOem = view.col("oemNumber") && doc.lines.some((l) => l.oemNumber);
  const showBrand = view.col("manufacturer") && doc.lines.some((l) => l.manufacturer);
  const showWarehouse = view.col("warehouse");
  const showQty = view.col("qty");
  // The total row spans everything before the quantity column.
  const leadCols =
    1 +
    [showIdx, showCode, showAlt, showOem, showBrand, showWarehouse].filter(Boolean).length;
  const date = (d: Date | null) =>
    d
      ? formatDate(d, { locale, calendar })
      : "—";
  const totalQty = doc.lines.reduce((s, l) => s + Number(l.quantity), 0);

  return (
    <DocumentSheet flow size={view.paper} stamp={stamp}>
      <DocumentHeader
        org={org}
        title={isReceipt ? t.titleReceipt : t.titleDelivery}
        reference={doc.ref}
        taxIdLabel={t.taxId}
        locale={locale}
      />

      {/* ── Party + meta ───────────────────────────────────────────── */}
      <section className="flex justify-between gap-8 py-4">
        <PartyBlock
          label={isReceipt ? t.receivedFrom : t.deliverTo}
          name={doc.party.name}
          code={doc.party.code}
          party={doc.party}
          locale={locale}
        />

        <DocumentMetaTable>
          <Meta label={t.date} value={date(doc.date)} />
          {/* The reference whoever is holding this paper will be matching it
              against: their invoice on a delivery, our PO on a receipt. */}
          <Meta label={isReceipt ? t.orderRef : t.invoiceRef} value={doc.sourceRef} mono />
        </DocumentMetaTable>
      </section>

      {/* ── Lines ──────────────────────────────────────────────────── */}
      <table className={`doc-table${leadCols + Number(showQty) > 7 ? " doc-table-dense" : ""}`}>
        <thead>
          <tr>
            {showIdx && <th className="num w-[8mm]">{dict.printing.cols.idx}</th>}
            {showCode && <th>{t.cols.code}</th>}
            <th className="doc-desc">{t.cols.description}</th>
            {showAlt && <th>{dict.printing.cols.alternativeNumber}</th>}
            {showOem && <th>{dict.printing.cols.oemNumber}</th>}
            {showBrand && <th>{dict.printing.cols.manufacturer}</th>}
            {showWarehouse && <th className="w-[34mm]">{t.cols.warehouse}</th>}
            {showQty && <th className="num w-[20mm]">{t.cols.qty}</th>}
          </tr>
        </thead>
        <tbody>
          {doc.lines.map((l, index) => (
            <tr key={l.id}>
              {showIdx && <td className="num text-neutral-500">{index + 1}</td>}
              {showCode && <td className="doc-code">{l.productRef}</td>}
              <td className="doc-desc">
                <bdi>{l.description}</bdi>
              </td>
              {showAlt && <td className="doc-code whitespace-nowrap"><bdi dir="ltr">{l.alternativeNumber ?? "—"}</bdi></td>}
              {showOem && <td className="doc-code whitespace-nowrap"><bdi dir="ltr">{l.oemNumber ?? "—"}</bdi></td>}
              {showBrand && (
                <td className="text-neutral-600">
                  <bdi>{brandOf(l, locale) ?? "—"}</bdi>
                </td>
              )}
              {showWarehouse && (
                <td>
                  <bdi>{l.warehouse}</bdi>
                </td>
              )}
              {showQty && <td className="num">{Number(l.quantity)}</td>}
            </tr>
          ))}
          {/* The total is the last row of the BODY, not a `<tfoot>`: a browser
              repeats a tfoot on every page, and "total quantity" printed at the
              foot of page 1 of a 3-page delivery note states something untrue.
              Same rule the statement follows. */}
          {showQty && (
            <tr className="doc-total-row">
              <td colSpan={leadCols}>{t.totalQty}</td>
              <td className="num">{totalQty}</td>
            </tr>
          )}
        </tbody>
      </table>

      {view.notes && doc.note && <DocumentNote label={t.notes}>{doc.note}</DocumentNote>}
      {/* Terms are offered on the delivery note only; a receipt reads them as on. */}
      {!isReceipt && view.terms && <DocumentTerms label={dict.printing.terms} text={terms} />}

      {/* ── Signature ──────────────────────────────────────────────── */}
      {view.signature && (
        <SignatureBlock
          org={org}
          compact={view.paper === "A5"}
          labels={[t.receivedBy, t.signature, t.date]}
          stampLabel={t.stamp}
        />
      )}

      <DocumentFooter org={org} />
    </DocumentSheet>
  );
}
