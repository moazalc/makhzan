import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Pencil, Printer, Undo2 } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { formatMoney } from "@/lib/format";
import { getInvoiceById, getPaymentAccounts } from "@/modules/invoices/queries";
import { VendorInvoiceValidateDialog } from "@/modules/invoices/components/vendor-invoice-validate-dialog";
import { PayVendorDialog } from "@/modules/invoices/components/pay-vendor-dialog";
import { CreditNoteValidateDialog } from "@/modules/invoices/components/credit-note-validate-dialog";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const STATUS_VARIANT = {
  DRAFT: "outline",
  VALIDATED: "default",
  PARTIALLY_PAID: "secondary",
  PAID: "secondary",
  CANCELLED: "destructive",
} as const;

const n = (d: { toString(): string }) => Number(d.toString());

export default async function VendorInvoiceDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const invoice = await getInvoiceById(id);
  if (!invoice || invoice.direction !== "PURCHASE") notFound();

  const user = await getCurrentUser();
  const canValidate = can(user, "invoices:validate");
  const canUpdate = can(user, "invoices:update");

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.purchases.invoiceDetail;

  // Credit notes are Invoice rows too, so this page renders both.
  const isCreditNote = invoice.type === "CREDIT_NOTE";
  const validCredits = invoice.creditNotes.filter((c) => c.status === "VALIDATED");
  const credited = validCredits.reduce((s, c) => s + Number(c.total), 0);

  const remaining = validCredits.reduce(
    (s, c) => s.minus(c.total),
    invoice.total.minus(invoice.paidAmount),
  );
  const isDraft = invoice.status === "DRAFT";
  const payable =
    !isCreditNote &&
    (invoice.status === "VALIDATED" || invoice.status === "PARTIALLY_PAID") &&
    remaining.greaterThan(0);
  const canCredit =
    !isCreditNote &&
    !isDraft &&
    invoice.status !== "CANCELLED" &&
    credited < Number(invoice.total);

  const payAccounts = canUpdate && payable ? await getPaymentAccounts(invoice.currency) : [];

  const dateFmt = (d: Date) =>
    new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", { dateStyle: "medium" }).format(d);

  return (
    <div className="space-y-6">
      <Link
        href="/invoices/purchases"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4 rtl:rotate-180" />
        {dict.purchases.actions.back}
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">
              {t.title} · {invoice.customer.name}
            </h1>
            <Badge variant={STATUS_VARIANT[invoice.status]}>
              {dict.purchases.list.status[invoice.status]}
            </Badge>
            {isCreditNote && (
              <Badge variant="destructive">{dict.invoices.creditNote.badge}</Badge>
            )}
          </div>
          <p className="font-mono text-xs text-muted-foreground">
            {invoice.ref}
            {invoice.vendorRef && (
              <>
                {" · "}
                {t.vendorRefLabel}: {invoice.vendorRef}
              </>
            )}
            {invoice.credits && (
              <>
                {" · "}
                {dict.invoices.creditNote.credits}:{" "}
                <Link
                  href={`/invoices/purchases/${invoice.credits.id}`}
                  className="hover:underline"
                >
                  {invoice.credits.vendorRef ?? invoice.credits.ref}
                </Link>
              </>
            )}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {canUpdate && isDraft && !isCreditNote && (
            <Link
              href={`/invoices/purchases/${invoice.id}/edit`}
              className={cn(buttonVariants({ size: "sm", variant: "outline" }))}
            >
              <Pencil />
              {dict.purchases.form.edit}
            </Link>
          )}
          {isDraft &&
            canValidate &&
            (isCreditNote ? (
              <CreditNoteValidateDialog
                creditNoteId={invoice.id}
                returnToStock={invoice.returnToStock}
              />
            ) : (
              <VendorInvoiceValidateDialog invoiceId={invoice.id} />
            ))}
          {canUpdate && canCredit && (
            <Link
              href={`/invoices/purchases/${invoice.id}/credit`}
              className={cn(buttonVariants({ size: "sm", variant: "outline" }))}
            >
              <Undo2 />
              {dict.invoices.creditNote.create}
            </Link>
          )}
          {canUpdate && payable && (
            <PayVendorDialog
              invoiceId={invoice.id}
              vendorId={invoice.customerId}
              remaining={remaining.toString()}
              accounts={payAccounts}
            />
          )}
          <Link
            href={`/invoices/purchases/${invoice.id}/print`}
            target="_blank"
            className={cn(buttonVariants({ size: "sm", variant: "outline" }))}
          >
            <Printer />
            {dict.invoices.print.print}
          </Link>
          {invoice.orderId && (
            <Link
              href={`/invoices/purchases/orders/${invoice.orderId}`}
              className={cn(buttonVariants({ size: "sm", variant: "ghost" }))}
            >
              {t.viewOrder}
            </Link>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-x-10 gap-y-3 rounded-lg ring-1 ring-foreground/10 p-4">
        <Stat label={t.vendor} value={invoice.customer.name} />
        <Stat label={t.date} value={dateFmt(invoice.date)} />
        <Stat label={t.subtotal} value={formatMoney(invoice.subtotal, invoice.currency, locale)} />
        <Stat label={t.tax} value={formatMoney(invoice.taxTotal, invoice.currency, locale)} />
        <Stat label={t.total} value={formatMoney(invoice.total, invoice.currency, locale)} />
        {!isCreditNote && (
          <>
            <Stat label={t.paid} value={formatMoney(invoice.paidAmount, invoice.currency, locale)} />
            {credited > 0 && (
              <Stat
                label={dict.invoices.creditNote.credited}
                value={formatMoney(credited, invoice.currency, locale)}
              />
            )}
            <Stat label={t.remaining} value={formatMoney(remaining, invoice.currency, locale)} />
          </>
        )}
      </div>

      {invoice.creditNotes.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">{dict.invoices.creditNote.listTitle}</h2>
          <ul className="divide-y divide-foreground/5 rounded-lg ring-1 ring-foreground/10">
            {invoice.creditNotes.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <Link
                  href={`/invoices/purchases/${c.id}`}
                  className="font-mono text-xs hover:underline"
                >
                  {c.ref}
                </Link>
                <span className="flex items-center gap-3">
                  <Badge variant={c.status === "VALIDATED" ? "secondary" : "outline"}>
                    {dict.purchases.list.status[c.status]}
                  </Badge>
                  <span className="tabular-nums text-emerald-600 dark:text-emerald-500">
                    -{formatMoney(c.total, invoice.currency, locale)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="overflow-x-auto rounded-lg ring-1 ring-foreground/10">
        <table className="w-full text-sm">
          <thead className="bg-muted/60 text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-start font-medium">{t.cols.product}</th>
              <th className="px-3 py-2 text-end font-medium">{t.cols.qty}</th>
              <th className="px-3 py-2 text-end font-medium">{t.cols.price}</th>
              <th className="px-3 py-2 text-end font-medium">{t.cols.discount}</th>
              <th className="px-3 py-2 text-end font-medium">{t.cols.tax}</th>
              <th className="px-3 py-2 text-end font-medium">{t.cols.total}</th>
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map((l) => (
              <tr key={l.id} className="border-t border-foreground/5">
                <td className="px-3 py-2">{l.description}</td>
                <td className="px-3 py-2 text-end tabular-nums">{n(l.quantity)}</td>
                <td className="px-3 py-2 text-end tabular-nums">
                  {formatMoney(l.unitPrice, invoice.currency, locale)}
                </td>
                <td className="px-3 py-2 text-end tabular-nums">{n(l.discountPct)}%</td>
                <td className="px-3 py-2 text-end tabular-nums">{n(l.taxRate)}%</td>
                <td className="px-3 py-2 text-end tabular-nums">
                  {formatMoney(l.lineTotal, invoice.currency, locale)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {invoice.allocations.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">{t.payments}</h2>
          <ul className="divide-y divide-foreground/5 rounded-lg ring-1 ring-foreground/10">
            {invoice.allocations.map((a) => (
              <li key={a.id} className="flex items-center justify-between px-3 py-2 text-sm">
                <span className="text-muted-foreground">{dateFmt(a.createdAt)}</span>
                <span className="tabular-nums text-red-600 dark:text-red-500">
                  −{formatMoney(a.amount, invoice.currency, locale)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {invoice.note && <p className="text-sm text-muted-foreground">{invoice.note}</p>}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold tabular-nums">{value}</p>
    </div>
  );
}
