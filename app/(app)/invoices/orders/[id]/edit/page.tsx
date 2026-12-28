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
import { OrderBuilder } from "@/modules/invoices/components/order-builder";
import { Page } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";
import { getMainCurrency, perMainRates } from "@/lib/fx";
import { perMainOf } from "@/modules/invoices/money-view";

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
      <OrderBuilder
        heading={{ title: t.editOrderTitle, subtitle: t.editOrderSubtitle }}
        customers={customers.map((c) => ({
          id: c.id,
          code: c.code,
          name: c.name,
          currency: c.currency ?? mainCurrency,
        }))}
        initialProducts={firstPage.rows}
        initialTotal={firstPage.total}
        extraProducts={onDraft.rows}
        pageSize={SELLABLE_PAGE_SIZE}
        locale={locale}
        mainCurrency={mainCurrency}
        perMain={await perMainRates()}
        edit={{
          id: order.id,
          kind: "order",
          customerId: order.customerId ?? "",
          note: order.note ?? "",
          date: order.date.toISOString().slice(0, 10),
          discountPct: order.discountPct.toString(),
          currency: order.currency,
          perMain: perMainOf(order),
          backHref: `/invoices/orders/${order.id}`,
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
    </Page>
  );
}
