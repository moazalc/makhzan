import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getCustomerOptions, getAllPaymentAccounts } from "@/modules/invoices/queries";
import { BulkPaymentForm } from "@/modules/invoices/components/bulk-payment-form";
import { guardPage } from "@/lib/rbac/guard";

// Receive one payment from a customer and spread it over their open invoices.
export default async function NewCustomerPaymentPage() {
  await guardPage("invoices:read", "invoices:update");
  const [parties, accounts] = await Promise.all([getCustomerOptions(), getAllPaymentAccounts()]);

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.invoices.bulkPayment;

  return (
    <div className="space-y-6">
      <Link
        href="/invoices"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4 rtl:rotate-180" />
        {dict.invoices.actions.back}
      </Link>

      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.titleSale}</h1>
        <p className="text-sm text-muted-foreground">{t.subtitleSale}</p>
      </div>

      <BulkPaymentForm direction="SALE" parties={parties} accounts={accounts} />
    </div>
  );
}
