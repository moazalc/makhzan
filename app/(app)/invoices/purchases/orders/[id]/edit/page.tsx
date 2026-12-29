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
import { DocumentBuilder } from "@/modules/invoices/components/document-builder";
import { Page } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";
import { getMainCurrency } from "@/lib/fx";
import { editTargetOf } from "@/modules/invoices/edit-target";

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

  const locale = await getLocale();
  const t = (await getDictionary(locale)).purchases.form;

  return (
    <Page>
      <DocumentBuilder
        kind="purchase"
        heading={{ title: t.editOrderTitle, subtitle: t.editOrderSubtitle }}
        parties={vendors}
        initialProducts={firstPage.rows}
        initialTotal={firstPage.total}
        extraProducts={onDraft.rows}
        pageSize={SELLABLE_PAGE_SIZE}
        locale={locale}
        edit={editTargetOf(order, "order", mainCurrency, `/invoices/purchases/orders/${order.id}`)}
      />
    </Page>
  );
}
