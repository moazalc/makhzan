import {
  DocumentMeta as Meta,
  DocumentSheet,
  PartyBlock,
} from "@/components/document/document-sheet";
import { DocumentFooter } from "@/components/document/document-footer";
import { DocumentHeader } from "@/components/document/document-header";
import type { Locale } from "@/lib/i18n/config";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import type { PrintableStockDoc } from "../service";

// The printable stock document, shared by the delivery note (goods out) and the
// goods receipt note (goods in). Same paper conventions as InvoiceDocument: a
// server component, styled for a mono office laser, forced onto white/black so
// the app's dark theme can never bleed onto the page.
//
// Deliberately carries NO money. This is the paper a driver or a storeman signs;
// unit costs and totals are our commercial figures and belong on the invoice.
// The one thing it adds over the invoice is the warehouse column and a signature
// block — the two facts the physical hand-over turns on.

type Org = {
  name: string;
  legalName: string | null;
  taxId: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string | null;
} | null;

export function StockDocument({
  doc,
  org,
  locale,
  dict,
}: {
  doc: PrintableStockDoc;
  org: Org;
  locale: Locale;
  dict: Dictionary;
}) {
  const t = dict.invoices.stockDoc;
  const isReceipt = doc.kind === "RECEIPT";
  const date = (d: Date | null) =>
    d
      ? new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", { dateStyle: "medium" }).format(d)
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
      <section className="flex justify-between gap-8 py-5">
        <PartyBlock
          label={isReceipt ? t.receivedFrom : t.deliverTo}
          name={doc.party.name}
          code={doc.party.code}
          party={doc.party}
          locale={locale}
        />

        <table className="h-fit shrink-0 text-[9pt]">
          <tbody>
            <Meta label={t.date} value={date(doc.date)} />
            {/* The reference whoever is holding this paper will be matching it
                against: their invoice on a delivery, our PO on a receipt. */}
            <Meta label={isReceipt ? t.orderRef : t.invoiceRef} value={doc.sourceRef} mono />
          </tbody>
        </table>
      </section>

      {/* ── Lines ──────────────────────────────────────────────────── */}
      <table className="w-full border-collapse text-[9.5pt]">
        <thead>
          <tr className="border-y border-black text-[8pt] uppercase tracking-wider">
            <th className="w-[24mm] py-1.5 text-start font-semibold">{t.cols.code}</th>
            <th className="py-1.5 text-start font-semibold">{t.cols.description}</th>
            <th className="w-[34mm] py-1.5 text-start font-semibold">{t.cols.warehouse}</th>
            <th className="w-[18mm] py-1.5 text-end font-semibold">{t.cols.qty}</th>
          </tr>
        </thead>
        <tbody>
          {doc.lines.map((l) => (
            <tr key={l.id} className="border-b border-neutral-300 break-inside-avoid">
              <td className="py-1.5 pe-2 align-top font-mono text-[8.5pt]">{l.productRef}</td>
              <td className="py-1.5 pe-2 align-top">{l.description}</td>
              <td className="py-1.5 pe-2 align-top">{l.warehouse}</td>
              <td className="py-1.5 text-end align-top tabular-nums">{Number(l.quantity)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-black font-bold">
            <td className="py-1.5" colSpan={3}>
              {t.totalQty}
            </td>
            <td className="py-1.5 text-end tabular-nums">{totalQty}</td>
          </tr>
        </tfoot>
      </table>

      {doc.note && (
        <section className="mt-6 break-inside-avoid">
          <p className="text-[8pt] font-semibold uppercase tracking-wider text-neutral-500">
            {t.notes}
          </p>
          <p className="whitespace-pre-wrap text-[9pt]">{doc.note}</p>
        </section>
      )}

      {/* ── Signature ──────────────────────────────────────────────── */}
      <section className="mt-16 flex gap-12 break-inside-avoid">
        <SignatureLine label={t.receivedBy} />
        <SignatureLine label={t.signature} />
        <SignatureLine label={t.date} />
      </section>

      <DocumentFooter org={org} />
    </DocumentSheet>
  );
}

function SignatureLine({ label }: { label: string }) {
  return (
    <div className="flex-1">
      <div className="h-8 border-b border-black" />
      <p className="pt-1 text-[8pt] uppercase tracking-wider text-neutral-500">{label}</p>
    </div>
  );
}

