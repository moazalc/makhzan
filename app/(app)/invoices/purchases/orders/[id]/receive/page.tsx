import { notFound, redirect } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { decimalToString } from "@/lib/format";
import { getOrderById, getWarehouseStockForProducts } from "@/modules/invoices/queries";
import {
  ReceiptBuilder,
  type ReceiptProduct,
} from "@/modules/invoices/components/receipt-builder";
import { Prisma } from "@/lib/generated/prisma/client";

export default async function ReceivePurchaseOrderPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const order = await getOrderById(id);
  if (!order || order.direction !== "PURCHASE") notFound();
  // Only a confirmed, not-yet-received PO can be received.
  if (order.status !== "CONFIRMED" || order.receipt) redirect(`/invoices/purchases/orders/${id}`);

  // Ordered quantity per distinct product (aggregate over product lines).
  const orderedByProduct = new Map<string, { label: string; qty: Prisma.Decimal }>();
  for (const l of order.lines) {
    if (!l.productId) continue;
    const cur = orderedByProduct.get(l.productId);
    orderedByProduct.set(l.productId, {
      label: cur?.label ?? l.description,
      qty: (cur?.qty ?? new Prisma.Decimal(0)).plus(l.quantity),
    });
  }
  const productIds = [...orderedByProduct.keys()];
  if (productIds.length === 0) redirect(`/invoices/purchases/orders/${id}`);

  const { warehouses, levels } = await getWarehouseStockForProducts(productIds);

  const products: ReceiptProduct[] = [...orderedByProduct.entries()].map(([productId, v]) => ({
    productId,
    label: v.label,
    required: decimalToString(v.qty),
  }));

  // onHand[productId][warehouseId] = current qty string (informational)
  const onHand: Record<string, Record<string, string>> = {};
  for (const l of levels) {
    (onHand[l.productId] ??= {})[l.warehouseId] = decimalToString(l.quantity);
  }

  const locale = await getLocale();
  const t = (await getDictionary(locale)).purchases.receive;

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
      />
    </div>
  );
}
