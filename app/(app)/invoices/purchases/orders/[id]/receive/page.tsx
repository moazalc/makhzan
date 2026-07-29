import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Ship } from "lucide-react";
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
  const invoiceId = order.invoice?.id ?? null;
  const landed = invoiceId ? await getInvoiceLandedCosts(invoiceId) : null;
  const warnLanded = !!invoiceId && !!landed && landed.rows.length === 0 && !landed.locked;

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          {t.title} · {order.ref}
        </h1>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </div>

      {warnLanded && (
        <div className="space-y-2 rounded-lg border border-warning/50 bg-warning/10 p-3">
          <p className="text-sm">{t.landedWarning}</p>
          <Link
            href={`/invoices/purchases/${invoiceId}/landed-costs/new`}
            className="inline-flex items-center gap-1 text-sm font-medium underline-offset-2 hover:underline"
          >
            <Ship className="size-4" />
            {t.landedWarningAction}
          </Link>
        </div>
      )}
      <ReceiptBuilder
        orderId={order.id}
        products={products}
        warehouses={warehouses}
        onHand={onHand}
      />
    </div>
  );
}
