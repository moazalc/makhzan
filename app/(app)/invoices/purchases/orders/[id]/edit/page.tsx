import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import {
  getDailyRates,
  getVendorOptions,
  getOrderById,
  getProductsByIds,
  getPurchasableProductPage,
} from "@/modules/invoices/queries";
import { SELLABLE_PAGE_SIZE } from "@/modules/invoices/service";
import { PurchaseOrderBuilder } from "@/modules/invoices/components/purchase-order-builder";
import { guardPage } from "@/lib/rbac/guard";
import { getBaseCurrency } from "@/lib/fx";

export default async function EditPurchaseOrderPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("invoices:read", "invoices:update");
  const { id } = await params;
  const order = await getOrderById(id);
  if (!order || order.status !== "DRAFT" || order.direction !== "PURCHASE") notFound();

  const lines = order.lines.filter((l) => l.productId);

  const [vendors, firstPage, onDraft] = await Promise.all([
    getVendorOptions(),
    getPurchasableProductPage({ page: 1 }),
    getProductsByIds(
      lines.map((l) => l.productId as string),
      "PURCHASE",
    ),
  ]);

  const locale = await getLocale();
  const t = (await getDictionary(locale)).purchases.form;

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.editOrderTitle}</h1>
        <p className="text-sm text-muted-foreground">{t.editOrderSubtitle}</p>
      </div>
      <PurchaseOrderBuilder
        vendors={vendors.map((v) => ({
          id: v.id,
          code: v.code,
          name: v.name,
          currency: v.currency ?? "LYD",
        }))}
        initialProducts={firstPage.rows}
        initialTotal={firstPage.total}
        extraProducts={onDraft.rows}
        pageSize={SELLABLE_PAGE_SIZE}
        locale={locale}
        baseCurrency={await getBaseCurrency()}
        dailyRates={await getDailyRates()}
        edit={{
          id: order.id,
          kind: "order",
          customerId: order.customerId ?? "",
          note: order.note ?? "",
          discountPct: order.discountPct.toString(),
          currency: order.currency,
          exchangeRate: order.exchangeRate.toString(),
          backHref: `/invoices/purchases/orders/${order.id}`,
          lines: lines.map((l) => ({
            productId: l.productId as string,
            description: l.description,
            quantity: l.quantity.toString(),
            unitPrice: l.unitPrice.toString(),
            discountPct: l.discountPct.toString(),
            taxRate: l.taxRate.toString(),
          })),
        }}
      />
    </div>
  );
}
