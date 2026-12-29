import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import {
  getVendorOptions,
  getOrderById,
  getProductsByIds,
  getPurchasableProductPage,
} from "@/modules/invoices/queries";
import { SELLABLE_PAGE_SIZE } from "@/modules/invoices/service";
import { PurchaseOrderBuilder } from "@/modules/invoices/components/purchase-order-builder";
import { Page } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";
import { getMainCurrency } from "@/lib/fx";
import { perMainOf } from "@/modules/invoices/money-view";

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

  const mainCurrency = await getMainCurrency();
  const [vendors, firstPage, onDraft] = await Promise.all([
    getVendorOptions(),
    getPurchasableProductPage({ page: 1 }),
    getProductsByIds(
      lines.map((l) => l.productId as string),
      "PURCHASE",
    ),
  ]);

  // A draft from before purchases were kept in the main currency opens in its own
  // and is converted when it is saved.
  const inMain = order.currency === mainCurrency;
  const shownIn = inMain
    ? { currency: order.shownCurrency ?? mainCurrency, perMain: order.shownRate?.toString() ?? "" }
    : { currency: order.currency, perMain: perMainOf(order) };

  const locale = await getLocale();
  const t = (await getDictionary(locale)).purchases.form;

  return (
    <Page>
      <PurchaseOrderBuilder
        heading={{ title: t.editOrderTitle, subtitle: t.editOrderSubtitle }}
        vendors={vendors.map((v) => ({
          id: v.id,
          code: v.code,
          name: v.name,
        }))}
        initialProducts={firstPage.rows}
        initialTotal={firstPage.total}
        extraProducts={onDraft.rows}
        pageSize={SELLABLE_PAGE_SIZE}
        locale={locale}
        mainCurrency={mainCurrency}
        edit={{
          id: order.id,
          kind: "order",
          customerId: order.customerId ?? "",
          note: order.note ?? "",
          date: order.date.toISOString().slice(0, 10),
          discountPct: order.discountPct.toString(),
          ...shownIn,
          backHref: `/invoices/purchases/orders/${order.id}`,
          lines: lines.map((l) => ({
            productId: l.productId as string,
            description: l.description,
            quantity: l.quantity.toString(),
            unitPrice: l.unitPrice.toString(),
            // Saved in the main currency, whatever it is looked at in.
            mainPrice: inMain && shownIn.currency !== mainCurrency ? l.unitPrice.toString() : undefined,
            discountPct: l.discountPct.toString(),
            taxRate: l.taxRate.toString(),
          })),
        }}
      />
    </Page>
  );
}
