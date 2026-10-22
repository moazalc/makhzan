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
import { brandOf } from "@/modules/invoices/components/print-columns";
import { defaultPrint, type DocumentPrint } from "@/lib/print/config";
import { formatDate } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
import type { Calendar } from "@/lib/calendar/config";
import type { Dictionary } from "@/lib/i18n/dictionaries";
import type { PrintableTransfer, PrintableTransferWarehouse } from "../service";

// The stock transfer note (إذن تحويل مخزني, #17). Same paper conventions as the
// delivery note: no money, the two warehouses where a delivery has its party,
// and two signatures — the one who hands the goods over and the one who takes
// them in. Between our own warehouses, so no terms.

export function TransferDocument({
  doc,
  org,
  locale,
  calendar,
  dict,
  print,
}: {
  doc: PrintableTransfer;
  org: DocumentOrg | null;
  locale: Locale;
  calendar: Calendar;
  dict: Dictionary;
  print?: DocumentPrint;
}) {
  const t = dict.warehouses.transferDoc;
  const cols = dict.printing.cols;
  const { view, stamp } = print ?? defaultPrint("transfer");
  const showIdx = view.col("idx");
  const showCode = view.col("code");
  const showAlt = view.col("alternativeNumber") && doc.lines.some((l) => l.alternativeNumber);
  const showOem = view.col("oemNumber") && doc.lines.some((l) => l.oemNumber);
  const showBrand = view.col("manufacturer") && doc.lines.some((l) => l.manufacturer);
  const showQty = view.col("qty");
  // The total row spans everything before the quantity column.
  const leadCols = 1 + [showIdx, showCode, showAlt, showOem, showBrand].filter(Boolean).length;
  const totalQty = doc.lines.reduce((s, l) => s + Number(l.quantity), 0);
  const warehouseName = (w: PrintableTransferWarehouse) =>
    locale === "en" ? (w.nameEn ?? w.name) : w.name;
  const warehouseBlock = (label: string, w: PrintableTransferWarehouse) => (
    <PartyBlock
      label={label}
      name={warehouseName(w)}
      code={w.ref}
      party={{ ...w, email: null, phone: null, postalCode: null }}
      locale={locale}
    />
  );

  return (
    <DocumentSheet flow size={view.paper} stamp={stamp}>
      <DocumentHeader org={org} title={t.title} reference={doc.ref} taxIdLabel={t.taxId} locale={locale} />

      {/* ── From / to + meta ───────────────────────────────────────── */}
      <section className="flex justify-between gap-8 py-4">
        <div className="flex min-w-0 gap-10">
          {warehouseBlock(t.from, doc.from)}
          {warehouseBlock(t.to, doc.to)}
        </div>
        <DocumentMetaTable>
          <Meta label={t.date} value={formatDate(doc.date, { locale, calendar })} />
          {doc.by && <Meta label={t.by} value={doc.by} />}
        </DocumentMetaTable>
      </section>

      {/* ── Lines ──────────────────────────────────────────────────── */}
      <table className={`doc-table${leadCols + Number(showQty) > 7 ? " doc-table-dense" : ""}`}>
        <thead>
          <tr>
            {showIdx && <th className="num w-[8mm]">{cols.idx}</th>}
            {showCode && <th>{cols.code}</th>}
            <th className="doc-desc">{cols.description}</th>
            {showAlt && <th>{cols.alternativeNumber}</th>}
            {showOem && <th>{cols.oemNumber}</th>}
            {showBrand && <th>{cols.manufacturer}</th>}
            {showQty && <th className="num w-[20mm]">{cols.qty}</th>}
          </tr>
        </thead>
        <tbody>
          {doc.lines.map((l, index) => (
            <tr key={l.id}>
              {showIdx && <td className="num text-neutral-500">{index + 1}</td>}
              {showCode && <td className="doc-code">{l.ref}</td>}
              <td className="doc-desc">
                <bdi>{l.label}</bdi>
              </td>
              {showAlt && <td className="doc-code whitespace-nowrap"><bdi dir="ltr">{l.alternativeNumber ?? "—"}</bdi></td>}
              {showOem && <td className="doc-code whitespace-nowrap"><bdi dir="ltr">{l.oemNumber ?? "—"}</bdi></td>}
              {showBrand && (
                <td className="text-neutral-600">
                  <bdi>{brandOf(l, locale) ?? "—"}</bdi>
                </td>
              )}
              {showQty && <td className="num">{Number(l.quantity)}</td>}
            </tr>
          ))}
          {/* In the body, not a <tfoot>: a tfoot repeats on every page. */}
          {showQty && (
            <tr className="doc-total-row">
              <td colSpan={leadCols}>{t.totalQty}</td>
              <td className="num">{totalQty}</td>
            </tr>
          )}
        </tbody>
      </table>

      {view.notes && doc.note && <DocumentNote label={t.notes}>{doc.note}</DocumentNote>}

      {view.signature && (
        <SignatureBlock
          org={org}
          compact={view.paper === "A5"}
          labels={[t.issuedBy, t.receivedBy, t.date]}
          stampLabel={t.stamp}
        />
      )}

      <DocumentFooter org={org} />
    </DocumentSheet>
  );
}
