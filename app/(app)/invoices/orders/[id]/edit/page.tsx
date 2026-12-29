import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import {
  getCustomerOptions,
  getOrderById,
  getProductsByIds,
  getSellableProductPage,
} from "@/modules/invoices/queries";
import { SELLABLE_PAGE_SIZE } from "@/modules/invoices/service";
import { DocumentBuilder } from "@/modules/invoices/components/document-builder";
import { Page } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";
import { getMainCurrency } from "@/lib/fx";
import { editTargetOf } from "@/modules/invoices/edit-target";

export default async function EditOrderPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("invoices:read", "invoices:update");
  const { id } = await params;
  const order = await getOrderById(id);
  // A confirmed order is a live reservation and an invoiced one has a copy
  // downstream — neither is editable, and the detail page only links here from a
  // draft, so anything else reaching this URL is treated as no page at all.
  if (!order || order.status !== "DRAFT" || order.direction !== "SALE") notFound();

  // Free-text lines can't be represented by the builder (it keys rows by
  // product), but nothing in the app creates them today — the pickers only emit
  // catalog products. Dropping the filter would silently key a row on "".
  const lines = order.lines.filter((l) => l.productId);

  const mainCurrency = await getMainCurrency();
  const [customers, firstPage, onDraft] = await Promise.all([
    getCustomerOptions(),
    getSellableProductPage({ page: 1 }),
    getProductsByIds(
      lines.map((l) => l.productId as string),
      "SALE",
    ),
  ]);

  const locale = await getLocale();
  const t = (await getDictionary(locale)).invoices.form;

  return (
    <Page>
      <DocumentBuilder
        kind="sale"
        heading={{ title: t.editOrderTitle, subtitle: t.editOrderSubtitle }}
        parties={customers}
        initialProducts={firstPage.rows}
        initialTotal={firstPage.total}
        extraProducts={onDraft.rows}
        pageSize={SELLABLE_PAGE_SIZE}
        locale={locale}
        edit={editTargetOf(order, "order", mainCurrency, `/invoices/orders/${order.id}`)}
      />
    </Page>
  );
}
