import { perMainOf } from "@/modules/invoices/money-view";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import {
  getInvoiceById,
  getCreditables,
  getPaymentAccounts,
  getReturnContextFor,
  getWarehouseStockForProducts,
} from "@/modules/invoices/queries";
import { ReturnBuilder } from "@/modules/invoices/components/return-builder";
import { Page } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";

// Record a credit note the VENDOR issued us — goods sent back, or an overcharge
// they've agreed to knock off. Same builder, mirrored direction.
export default async function CreditVendorInvoicePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  // It posts on confirm, so it takes both rights — see createReturn.
  await guardPage("invoices:read", "invoices:create", "invoices:validate");
  const { id } = await params;
  const invoice = await getInvoiceById(id);
  if (!invoice || invoice.direction !== "PURCHASE") notFound();
  if (invoice.type !== "INVOICE" || invoice.status === "DRAFT" || invoice.status === "CANCELLED") {
    redirect(`/invoices/purchases/${id}`);
  }

  const lines = await getCreditables(id);
  if (lines.every((l) => Number(l.remaining) <= 0)) redirect(`/invoices/purchases/${id}`);

  const { warehouses } = await getWarehouseStockForProducts(
    lines.map((l) => l.productId).filter((p): p is string => !!p),
  );

  const [context, accounts] = await Promise.all([
    getReturnContextFor(id),
    getPaymentAccounts(invoice.currency),
  ]);

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.invoices.creditNote;

  return (
    <Page width="full">

      <ReturnBuilder
        heading={{
          title: t.titlePurchase,
          // Same shape as the sale side: the phrase leads into the vendor's
          // own reference, then the vendor is named after a separator.
          subtitle: `${t.subtitlePurchase} ${invoice.vendorRef ?? invoice.ref} · ${invoice.customer.name}`,
        }}
        invoiceId={invoice.id}
        invoiceDate={invoice.date.toISOString().slice(0, 10)}
        direction="PURCHASE"
        currency={invoice.currency}
        perMain={Number(perMainOf(invoice)) || null}
        docDiscountPct={invoice.discountPct.toString()}
        lines={lines}
        warehouses={warehouses}
        accounts={accounts}
        context={context}
      />
    </Page>
  );
}
