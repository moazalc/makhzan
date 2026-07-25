import { notFound, redirect } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { decimalToString } from "@/lib/format";
import { getInvoiceById, getWarehouseStockForProducts } from "@/modules/invoices/queries";
import {
  DeliveryBuilder,
  type DeliveryProduct,
} from "@/modules/invoices/components/delivery-builder";
import { Prisma } from "@/lib/generated/prisma/client";
import { guardPage } from "@/lib/rbac/guard";

export default async function DeliverInvoicePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("invoices:read", "invoices:update");
  const { id } = await params;
  const invoice = await getInvoiceById(id);
  if (!invoice) notFound();
  // Only validated, not-yet-delivered invoices can be delivered.
  if (invoice.status === "DRAFT" || invoice.delivery) redirect(`/invoices/${id}`);

  // Required quantity per distinct product (aggregate over product lines).
  const requiredByProduct = new Map<string, { label: string; qty: Prisma.Decimal }>();
  for (const l of invoice.lines) {
    if (!l.productId) continue;
    const cur = requiredByProduct.get(l.productId);
    requiredByProduct.set(l.productId, {
      label: cur?.label ?? l.description,
      qty: (cur?.qty ?? new Prisma.Decimal(0)).plus(l.quantity),
    });
  }
  const productIds = [...requiredByProduct.keys()];
  if (productIds.length === 0) redirect(`/invoices/${id}`);

  const { warehouses, levels } = await getWarehouseStockForProducts(productIds);

  const products: DeliveryProduct[] = [...requiredByProduct.entries()].map(([productId, v]) => ({
    productId,
    label: v.label,
    required: decimalToString(v.qty),
  }));

  // stock[productId][warehouseId] = available qty string
  const stock: Record<string, Record<string, string>> = {};
  for (const l of levels) {
    (stock[l.productId] ??= {})[l.warehouseId] = decimalToString(l.quantity);
  }

  const locale = await getLocale();
  const t = (await getDictionary(locale)).invoices.delivery;

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          {t.title} · {invoice.number ?? invoice.ref}
        </h1>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </div>
      <DeliveryBuilder
        invoiceId={invoice.id}
        products={products}
        warehouses={warehouses}
        stock={stock}
      />
    </div>
  );
}
