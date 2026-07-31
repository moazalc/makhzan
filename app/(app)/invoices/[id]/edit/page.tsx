import { notFound } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import {
  getDailyRates,
  getCustomerOptions,
  getInvoiceById,
  getProductsByIds,
  getSellableProductPage,
} from "@/modules/invoices/queries";
import { SELLABLE_PAGE_SIZE } from "@/modules/invoices/service";
import { OrderBuilder } from "@/modules/invoices/components/order-builder";
import { guardPage } from "@/lib/rbac/guard";
import { getBaseCurrency } from "@/lib/fx";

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
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.editInvoiceTitle}</h1>
        <p className="text-sm text-muted-foreground">{t.editInvoiceSubtitle}</p>
      </div>
      <OrderBuilder
        customers={customers.map((c) => ({
          id: c.id,
          code: c.code,
          name: c.name,
          currency: c.currency ?? "LYD",
        }))}
        initialProducts={firstPage.rows}
        initialTotal={firstPage.total}
        extraProducts={onDraft.rows}
        pageSize={SELLABLE_PAGE_SIZE}
        locale={locale}
        baseCurrency={await getBaseCurrency()}
        dailyRates={await getDailyRates()}
        edit={{
          id: invoice.id,
          kind: "invoice",
          customerId: invoice.customerId ?? "",
          note: invoice.note ?? "",
          discountPct: invoice.discountPct.toString(),
          currency: invoice.currency,
          exchangeRate: invoice.exchangeRate.toString(),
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
    </div>
  );
}
