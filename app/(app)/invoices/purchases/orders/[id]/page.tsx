import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { formatMoney } from "@/lib/format";
import { getOrderById, getReceivables } from "@/modules/invoices/queries";
import { PurchaseOrderActions } from "@/modules/invoices/components/purchase-order-actions";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { StatusBadge } from "@/components/ui/status-badge";
import { orderTone } from "@/modules/invoices/status-tone";
import { guardPage } from "@/lib/rbac/guard";

const n = (d: { toString(): string }) => Number(d.toString());
// `docDisc` is the whole-order discount, which multiplies every line on top of
// the line's own discount — the same shape as `lineAmounts` in the service.
const lineTotal = (q: number, price: number, disc: number, tax: number, docDisc: number) =>
  q * price * (1 - disc / 100) * (1 - docDisc / 100) * (1 + tax / 100);

export default async function PurchaseOrderDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("invoices:read");
  const { id } = await params;
  const order = await getOrderById(id);
  if (!order || order.direction !== "PURCHASE") notFound();

  const user = await getCurrentUser();
  const canUpdate = can(user, "invoices:update");

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.purchases.orderDetail;

  const docDiscountPct = n(order.discountPct);
  // Pre-discount, so the header discount can be shown as the money it takes off.
  const gross = order.lines.reduce(
    (s, l) => s + lineTotal(n(l.quantity), n(l.unitPrice), n(l.discountPct), n(l.taxRate), 0),
    0,
  );
  const grand = order.lines.reduce(
    (s, l) => s + lineTotal(n(l.quantity), n(l.unitPrice), n(l.discountPct), n(l.taxRate), docDiscountPct),
    0,
  );

  // Receiving progress is derived, never stored: NONE / PARTIAL / FULL comes from
  // comparing ordered against what the validated receipts have brought in.
  const receivables = await getReceivables(order.id);
  const outstanding = receivables.some((r) => Number(r.remaining) > 0);
  const anyReceived = receivables.some((r) => Number(r.received) > 0);
  const progress = !anyReceived ? "none" : outstanding ? "partial" : "full";

  return (
    <div className="space-y-6">
      <Link
        href="/invoices/purchases/orders"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4 rtl:rotate-180" />
        {dict.purchases.actions.back}
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">
              {t.title} · {order.customer.name}
            </h1>
            <StatusBadge
              {...orderTone(order.status)}
              label={dict.purchases.orders.status[order.status]}
            />
          </div>
          <p className="font-mono text-xs text-muted-foreground">{order.ref}</p>
        </div>

        {canUpdate && (
          <PurchaseOrderActions
            orderId={order.id}
            status={order.status}
            invoiceId={order.invoice?.id ?? null}
            canReceive={outstanding && receivables.length > 0}
          />
        )}
      </div>

      <div className="flex flex-wrap gap-x-10 gap-y-3 rounded-lg ring-1 ring-foreground/10 p-4">
        <Stat label={t.vendor} value={order.customer.name} />
        <Stat
          label={t.date}
          value={new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", { dateStyle: "medium" }).format(order.date)}
        />
        {docDiscountPct > 0 && (
          <>
            <Stat label={t.linesTotal} value={formatMoney(gross, order.currency, locale)} />
            <Stat
              label={`${t.discount} (${docDiscountPct}%)`}
              value={`−${formatMoney(gross - grand, order.currency, locale)}`}
            />
          </>
        )}
        <Stat label={t.total} value={formatMoney(grand, order.currency, locale)} />
        <Stat label={t.received} value={t.progress[progress]} />
      </div>

      {/* Instalments so far — a short-shipped PO accumulates several. */}
      {order.receipts.length > 0 && (
        <div className="space-y-2 rounded-lg ring-1 ring-foreground/10 p-4">
          <h2 className="text-sm font-semibold">{t.receiptsTitle}</h2>
          <ul className="space-y-1 text-sm">
            {order.receipts.map((r) => (
              <li key={r.id} className="flex flex-wrap gap-x-3 text-muted-foreground">
                <Link
                  href={`/invoices/purchases/receipts/${r.id}`}
                  className="font-mono text-foreground hover:underline"
                >
                  {r.ref}
                </Link>
                <span>
                  {r.receivedAt
                    ? new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", {
                        dateStyle: "medium",
                      }).format(r.receivedAt)
                    : "—"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Per-product outstanding, so a partly-received PO shows what's still owed. */}
      {anyReceived && (
        <div className="overflow-x-auto rounded-lg ring-1 ring-foreground/10">
          <table className="w-full text-sm">
            <thead className="bg-muted/60 text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-start font-medium">{t.cols.product}</th>
                <th className="px-3 py-2 text-end font-medium">{t.cols.ordered}</th>
                <th className="px-3 py-2 text-end font-medium">{t.cols.receivedQty}</th>
                <th className="px-3 py-2 text-end font-medium">{t.cols.outstanding}</th>
              </tr>
            </thead>
            <tbody>
              {receivables.map((r) => (
                <tr key={r.productId} className="border-t border-foreground/5">
                  <td className="px-3 py-2">{r.label}</td>
                  <td className="px-3 py-2 text-end tabular-nums">{Number(r.ordered)}</td>
                  <td className="px-3 py-2 text-end tabular-nums">{Number(r.received)}</td>
                  <td className="px-3 py-2 text-end tabular-nums">{Number(r.remaining)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="overflow-x-auto rounded-lg ring-1 ring-foreground/10">
        <table className="w-full text-sm">
          <thead className="bg-muted/60 text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-start font-medium">{t.cols.product}</th>
              <th className="px-3 py-2 text-end font-medium">{t.cols.qty}</th>
              <th className="px-3 py-2 text-end font-medium">{t.cols.price}</th>
              <th className="px-3 py-2 text-end font-medium">{t.cols.discount}</th>
              <th className="px-3 py-2 text-end font-medium">{t.cols.tax}</th>
              <th className="px-3 py-2 text-end font-medium">{t.cols.total}</th>
            </tr>
          </thead>
          <tbody>
            {order.lines.map((l) => (
              <tr key={l.id} className="border-t border-foreground/5">
                <td className="px-3 py-2">{l.description}</td>
                <td className="px-3 py-2 text-end tabular-nums">{n(l.quantity)}</td>
                <td className="px-3 py-2 text-end tabular-nums">
                  {formatMoney(l.unitPrice, order.currency, locale)}
                </td>
                <td className="px-3 py-2 text-end tabular-nums">{n(l.discountPct)}%</td>
                <td className="px-3 py-2 text-end tabular-nums">{n(l.taxRate)}%</td>
                <td className="px-3 py-2 text-end tabular-nums">
                  {formatMoney(
                    lineTotal(n(l.quantity), n(l.unitPrice), n(l.discountPct), n(l.taxRate), docDiscountPct),
                    order.currency,
                    locale,
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {order.note && <p className="text-sm text-muted-foreground">{order.note}</p>}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold tabular-nums">{value}</p>
    </div>
  );
}
