import { notFound, redirect } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { decimalToString } from "@/lib/format";
import {
  getInvoiceLandedCosts,
  getOrderById,
  getReceivables,
  getWarehouseStockForProducts,
} from "@/modules/invoices/queries";
import {
  ReceiptBuilder,
  type ReceiptProduct,
} from "@/modules/invoices/components/receipt-builder";
import { guardPage } from "@/lib/rbac/guard";

export default async function ReceivePurchaseOrderPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("invoices:read", "invoices:update");
  const { id } = await params;
  const order = await getOrderById(id);
  if (!order || order.direction !== "PURCHASE") notFound();
  if (order.status !== "CONFIRMED") redirect(`/invoices/purchases/orders/${id}`);

  // A validated vendor invoice is required to receive — it fixes the FX rate the
  // goods are costed at, and it's the only document landed costs can be raised
  // against, so receiving without one would shut the landed-cost window before
  // it opened. `receivePurchaseOrder` enforces this too; bouncing here just means
  // the user meets the rule as a missing button rather than a failed submit.
  const invoice = order.invoice;
  if (!invoice || invoice.status === "DRAFT" || invoice.status === "CANCELLED")
    redirect(`/invoices/purchases/orders/${id}`);

  // Only products with something still outstanding are receivable; once every
  // line is settled there's nothing to show, so bounce back to the PO.
  const receivables = (await getReceivables(id)).filter((r) => Number(r.remaining) > 0);
  const productIds = receivables.map((r) => r.productId);
  if (productIds.length === 0) redirect(`/invoices/purchases/orders/${id}`);

  const { warehouses, levels } = await getWarehouseStockForProducts(productIds);

  const products: ReceiptProduct[] = receivables.map((r) => ({
    productId: r.productId,
    label: r.label,
    ordered: r.ordered,
    received: r.received,
    remaining: r.remaining,
  }));

  // onHand[productId][warehouseId] = current qty string (informational)
  const onHand: Record<string, Record<string, string>> = {};
  for (const l of levels) {
    (onHand[l.productId] ??= {})[l.warehouseId] = decimalToString(l.quantity);
  }

  const locale = await getLocale();
  const t = (await getDictionary(locale)).purchases.receive;

  // Receiving is the point of no return for landed costs — they're editable only
  // until the goods land, because after that the uplift is already baked into
  // Product.costPrice and every movement written. Warn while it still matters,
  // and only when there's genuinely nothing recorded yet.
  //
  // The warning is raised at the moment of the click rather than as a banner on
  // arrival: a banner at the top of a long allocation form is read once, before
  // any of the work, and forgotten by the time it would have changed anything.
  const invoiceId = invoice.id;
  const landed = await getInvoiceLandedCosts(invoiceId);
  const warnLanded = !!landed && landed.rows.length === 0 && !landed.locked;

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          {t.title} · {order.ref}
        </h1>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </div>

      <ReceiptBuilder
        orderId={order.id}
        products={products}
        warehouses={warehouses}
        onHand={onHand}
        warnLanded={warnLanded}
        landedCostsHref={`/invoices/purchases/${invoiceId}/landed-costs/new`}
      />
    </div>
  );
}
