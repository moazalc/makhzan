import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import {
  getCustomerOptions,
  getInvoiceById,
  getProductsByIds,
  getSellableProductPage,
} from "@/modules/invoices/queries";
import { SELLABLE_PAGE_SIZE } from "@/modules/invoices/service";
import { OrderBuilder } from "@/modules/invoices/components/order-builder";
import { Page } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";
import { getMainCurrency, perMainRates } from "@/lib/fx";
import { perMainOf } from "@/modules/invoices/money-view";

export default async function EditInvoicePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("invoices:read", "invoices:update");
  const { id } = await params;
  const invoice = await getInvoiceById(id);
  // Validating is what freezes an invoice; before that it's still a draft of a
  // document nobody has been shown. Credit notes have their own builder.
  if (
    !invoice ||
    invoice.status !== "DRAFT" ||
    invoice.direction !== "SALE" ||
    invoice.type !== "INVOICE"
  ) {
    notFound();
  }

  const lines = invoice.lines.filter((l) => l.productId);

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
        heading={{ title: t.editInvoiceTitle, subtitle: t.editInvoiceSubtitle }}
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
          id: invoice.id,
          kind: "invoice",
          customerId: invoice.customerId ?? "",
          note: invoice.note ?? "",
          date: invoice.date.toISOString().slice(0, 10),
          discountPct: invoice.discountPct.toString(),
          currency: invoice.currency,
          perMain: perMainOf(invoice),
          backHref: `/invoices/${invoice.id}`,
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
