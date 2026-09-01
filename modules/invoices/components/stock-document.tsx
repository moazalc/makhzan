import {
  DocumentMeta as Meta,
  DocumentMetaTable,
  DocumentNote,
  DocumentSheet,
  PartyBlock,
  type DocumentOrg,
} from "@/components/document/document-sheet";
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
}: {
  doc: PrintableStockDoc;
  org: DocumentOrg | null;
  locale: Locale;
  calendar: Calendar;
  dict: Dictionary;
}) {
  const t = dict.invoices.stockDoc;
  const isReceipt = doc.kind === "RECEIPT";
  const date = (d: Date | null) =>
    d
      ? formatDate(d, { locale, calendar })
      : "—";
  const totalQty = doc.lines.reduce((s, l) => s + Number(l.quantity), 0);

  return (
    <DocumentSheet>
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
      <table className="doc-table">
        <thead>
          <tr>
            <th className="w-[26mm]">{t.cols.code}</th>
            <th>{t.cols.description}</th>
            <th className="w-[34mm]">{t.cols.warehouse}</th>
            <th className="num w-[20mm]">{t.cols.qty}</th>
          </tr>
        </thead>
        <tbody>
          {doc.lines.map((l) => (
            <tr key={l.id}>
              <td className="doc-code">{l.productRef}</td>
              <td>
                <bdi>{l.description}</bdi>
              </td>
              <td>
                <bdi>{l.warehouse}</bdi>
              </td>
              <td className="num">{Number(l.quantity)}</td>
            </tr>
          ))}
          {/* The total is the last row of the BODY, not a `<tfoot>`: a browser
              repeats a tfoot on every page, and "total quantity" printed at the
              foot of page 1 of a 3-page delivery note states something untrue.
              Same rule the statement follows. */}
          <tr className="doc-total-row">
            <td colSpan={3}>{t.totalQty}</td>
            <td className="num">{totalQty}</td>
          </tr>
        </tbody>
      </table>

      {doc.note && <DocumentNote label={t.notes}>{doc.note}</DocumentNote>}

      {/* ── Signature ──────────────────────────────────────────────── */}
      <SignatureBlock
        org={org}
        labels={[t.receivedBy, t.signature, t.date]}
        stampLabel={t.stamp}
      />

      <DocumentFooter org={org} />
    </DocumentSheet>
  );
}
