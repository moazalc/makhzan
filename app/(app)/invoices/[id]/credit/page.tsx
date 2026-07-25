import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import {
  getInvoiceById,
  getCreditables,
  getWarehouseStockForProducts,
} from "@/modules/invoices/queries";
import { CreditNoteBuilder } from "@/modules/invoices/components/credit-note-builder";
import { guardPage } from "@/lib/rbac/guard";

// Raise a credit note against a customer invoice.
export default async function CreditCustomerInvoicePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await guardPage("invoices:read", "invoices:create");
  const { id } = await params;
  const invoice = await getInvoiceById(id);
  if (!invoice || invoice.direction !== "SALE") notFound();
  // Only a posted, non-void ordinary invoice has anything to reverse.
  if (invoice.type !== "INVOICE" || invoice.status === "DRAFT" || invoice.status === "CANCELLED") {
    redirect(`/invoices/${id}`);
  }

  const lines = await getCreditables(id);
  if (lines.every((l) => Number(l.remaining) <= 0)) redirect(`/invoices/${id}`);

  const { warehouses } = await getWarehouseStockForProducts(
    lines.map((l) => l.productId).filter((p): p is string => !!p),
  );

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.invoices.creditNote;

  return (
    <div className="space-y-6">
      <Link
        href={`/invoices/${id}`}
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4 rtl:rotate-180" />
        {dict.invoices.actions.back}
      </Link>

      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1>
        <p className="text-sm text-muted-foreground">
          {t.subtitle} · {invoice.number ?? invoice.ref} · {invoice.customer.name}
        </p>
      </div>

      <CreditNoteBuilder
        invoiceId={invoice.id}
        direction="SALE"
        currency={invoice.currency}
        lines={lines}
        warehouses={warehouses}
      />
    </div>
  );
}
