import { formatMoney } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
import type { Dictionary } from "@/lib/i18n/dictionaries";

// The printable document, shared by customer invoices and vendor bills. A plain
// server component: no interactivity, no Decimal ever crosses to the client, and
// the whole thing is styled for paper first (the screen preview is the same
// markup on a shadowed A4 sheet). Colours are kept to greys + one rule line so a
// mono office laser prints it faithfully.
//
// SALE  → "Invoice", numbered by us, addressed TO the customer.
// PURCHASE → "Vendor bill", carrying the vendor's OWN reference (we record it,
//            we don't issue it), addressed FROM the vendor.

type Party = {
  code: string;
  name: string;
  email: string | null;
  phone: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string | null;
};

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

type Line = {
  id: string;
  description: string;
  quantity: unknown;
  unitPrice: unknown;
  discountPct: unknown;
  taxRate: unknown;
  lineSubtotal: unknown;
  lineTotal: unknown;
};

type Invoice = {
  ref: string;
  number: string | null;
  vendorRef: string | null;
  direction: "SALE" | "PURCHASE";
  type: "INVOICE" | "CREDIT_NOTE";
  status: string;
  currency: string;
  date: Date;
  dueDate: Date | null;
  discountPct: unknown;
  subtotal: unknown;
  taxTotal: unknown;
  total: unknown;
  paidAmount: unknown;
  note: string | null;
  lines: Line[];
  delivery: { ref: string; deliveredAt: Date | null } | null;
};

const n = (d: unknown) => Number(String(d));

export function InvoiceDocument({
  invoice,
  org,
  customer,
  locale,
  dict,
}: {
  invoice: Invoice;
  org: Org;
  customer: Party;
  locale: Locale;
  dict: Dictionary;
}) {
  const t = dict.invoices.print;
  const money = (v: unknown) => formatMoney(n(v), invoice.currency, locale);
  const date = (d: Date | null) =>
    d ? new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", { dateStyle: "medium" }).format(d) : "—";

  const isPurchase = invoice.direction === "PURCHASE";
  // A credit note prints as itself, not as the invoice it reverses — the heading
  // is the one thing a reader uses to tell a charge from a refund.
  const isCreditNote = invoice.type === "CREDIT_NOTE";
  // The headline reference: our own number on a sale, the vendor's on a purchase.
  // Falls back to the internal ref while a document is still a draft.
  const docNumber = isPurchase ? invoice.vendorRef ?? invoice.ref : invoice.number ?? invoice.ref;
  const balance = n(invoice.total) - n(invoice.paidAmount);
  // A tax column is noise on the many invoices that carry no tax at all.
  const anyTax = invoice.lines.some((l) => n(l.taxRate) > 0);
  const anyDiscount = invoice.lines.some((l) => n(l.discountPct) > 0);
  // The whole-document discount, and what the lines summed to before it. Mirrors
  // `grossBeforeDocDiscount` in the service (rounding each line the same way).
  const docDiscountPct = n(invoice.discountPct);
  const grossBeforeDiscount = invoice.lines.reduce(
    (s, l) =>
      s + Math.round(n(l.quantity) * n(l.unitPrice) * (1 - n(l.discountPct) / 100) * 100) / 100,
    0,
  );

  return (
    <article className="doc-sheet mx-auto flex min-h-[297mm] w-[210mm] flex-col bg-white p-[14mm] text-[10pt] leading-relaxed text-black">
      {/* ── Letterhead ─────────────────────────────────────────────── */}
      <header className="flex items-start justify-between gap-8 border-b-2 border-black pb-4">
        <div>
          <h1 className="text-[16pt] font-bold leading-tight">{org?.name ?? "—"}</h1>
          {org?.legalName && <p className="text-[9pt]">{org.legalName}</p>}
          <AddressBlock party={org} />
          {org?.taxId && (
            <p className="text-[9pt]">
              {t.taxId}: {org.taxId}
            </p>
          )}
        </div>
        <div className="shrink-0 text-end">
          <h2 className="text-[18pt] font-bold uppercase tracking-wide">
            {isCreditNote
              ? isPurchase
                ? dict.invoices.creditNote.titlePurchase
                : dict.invoices.creditNote.title
              : isPurchase
                ? t.titleVendor
                : t.titleSale}
          </h2>
          <p className="font-mono text-[11pt]">{docNumber}</p>
          {/* An unvalidated document must never read as a real one. */}
          {invoice.status === "DRAFT" && (
            <p className="mt-1 inline-block border border-black px-2 py-0.5 text-[9pt] font-semibold uppercase">
              {t.draft}
            </p>
          )}
        </div>
      </header>

      {/* ── Parties + meta ─────────────────────────────────────────── */}
      <section className="flex justify-between gap-8 py-5">
        <div>
          <p className="mb-1 text-[8pt] font-semibold uppercase tracking-wider text-neutral-500">
            {isPurchase ? t.from : t.billTo}
          </p>
          <p className="font-semibold">{customer.name}</p>
          <p className="font-mono text-[9pt] text-neutral-600">{customer.code}</p>
          <AddressBlock party={customer} />
        </div>

        <table className="h-fit shrink-0 text-[9pt]">
          <tbody>
            <Meta label={t.date} value={date(invoice.date)} />
            {invoice.dueDate && <Meta label={t.dueDate} value={date(invoice.dueDate)} />}
            {/* Our internal handle stays visible on a purchase, where the headline
                number belongs to the vendor and won't match anything in Makhzan. */}
            {isPurchase && <Meta label={t.ourRef} value={invoice.ref} mono />}
            {invoice.delivery && <Meta label={t.deliveryNote} value={invoice.delivery.ref} mono />}
            <Meta label={t.currency} value={invoice.currency} />
          </tbody>
        </table>
      </section>

      {/* ── Lines ──────────────────────────────────────────────────── */}
      <table className="w-full border-collapse text-[9.5pt]">
        <thead>
          <tr className="border-y border-black text-[8pt] uppercase tracking-wider">
            <th className="py-1.5 text-start font-semibold">{t.cols.description}</th>
            <th className="w-[14mm] py-1.5 text-end font-semibold">{t.cols.qty}</th>
            <th className="w-[24mm] py-1.5 text-end font-semibold">{t.cols.unitPrice}</th>
            {anyDiscount && <th className="w-[14mm] py-1.5 text-end font-semibold">{t.cols.discount}</th>}
            {anyTax && <th className="w-[14mm] py-1.5 text-end font-semibold">{t.cols.tax}</th>}
            <th className="w-[26mm] py-1.5 text-end font-semibold">{t.cols.amount}</th>
          </tr>
        </thead>
        <tbody>
          {invoice.lines.map((l) => (
            <tr key={l.id} className="border-b border-neutral-300 break-inside-avoid">
              <td className="py-1.5 pe-2 align-top">{l.description}</td>
              <td className="py-1.5 text-end align-top tabular-nums">{n(l.quantity)}</td>
              <td className="py-1.5 text-end align-top tabular-nums">{money(l.unitPrice)}</td>
              {anyDiscount && (
                <td className="py-1.5 text-end align-top tabular-nums">
                  {n(l.discountPct) ? `${n(l.discountPct)}%` : "—"}
                </td>
              )}
              {anyTax && (
                <td className="py-1.5 text-end align-top tabular-nums">
                  {n(l.taxRate) ? `${n(l.taxRate)}%` : "—"}
                </td>
              )}
              <td className="py-1.5 text-end align-top tabular-nums">{money(l.lineTotal)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* ── Totals ─────────────────────────────────────────────────── */}
      <section className="mt-4 flex justify-end break-inside-avoid">
        <table className="w-[75mm] text-[9.5pt]">
          <tbody>
            {/* A whole-document discount is folded into every line net, so the
                line amounts printed above are already discounted. The customer
                still needs to SEE the concession, so the pre-discount gross and
                the money taken off are derived here from the same lines rather
                than stored — the footer can't drift from the subtotal. */}
            {docDiscountPct > 0 && (
              <>
                <Total label={t.linesTotal} value={money(grossBeforeDiscount)} />
                <Total
                  label={`${t.discount} (${docDiscountPct}%)`}
                  value={`−${money(grossBeforeDiscount - n(invoice.subtotal))}`}
                />
              </>
            )}
            <Total label={t.subtotal} value={money(invoice.subtotal)} />
            {n(invoice.taxTotal) > 0 && <Total label={t.tax} value={money(invoice.taxTotal)} />}
            <Total label={t.total} value={money(invoice.total)} strong />
            {n(invoice.paidAmount) > 0 && (
              <>
                <Total label={t.paid} value={money(invoice.paidAmount)} />
                <Total label={t.balanceDue} value={money(balance)} strong />
              </>
            )}
          </tbody>
        </table>
      </section>

      {invoice.note && (
        <section className="mt-6 break-inside-avoid">
          <p className="text-[8pt] font-semibold uppercase tracking-wider text-neutral-500">
            {t.notes}
          </p>
          <p className="whitespace-pre-wrap text-[9pt]">{invoice.note}</p>
        </section>
      )}

      {/* mt-auto pins the footer to the bottom of the sheet, not the content. */}
      <footer className="mt-auto pt-8 text-center text-[8pt] text-neutral-500">
        <p>{[org?.email, org?.phone, org?.website].filter(Boolean).join("  ·  ")}</p>
      </footer>
    </article>
  );
}

function AddressBlock({ party }: { party: Org | Party | null }) {
  if (!party) return null;
  const cityLine = [party.city, party.state, party.postalCode].filter(Boolean).join(", ");
  const lines = [party.addressLine1, party.addressLine2, cityLine, party.country].filter(Boolean);
  return (
    <div className="text-[9pt] text-neutral-700">
      {lines.map((l, i) => (
        <p key={i}>{l}</p>
      ))}
    </div>
  );
}

function Meta({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <tr>
      <td className="pe-4 py-0.5 text-neutral-500">{label}</td>
      <td className={`py-0.5 text-end${mono ? " font-mono" : ""}`}>{value}</td>
    </tr>
  );
}

function Total({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <tr className={strong ? "border-t border-black font-bold" : undefined}>
      <td className="py-1 text-neutral-600">{label}</td>
      <td className="py-1 text-end tabular-nums">{value}</td>
    </tr>
  );
}
