import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight } from "lucide-react";
import type { InvoiceStatus, Prisma } from "@/lib/generated/prisma/client";
import type { Dictionary } from "@/lib/i18n/dictionaries/en";
import { MoneyPair, type MoneyContext } from "@/components/ui/money-pair";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/status-badge";
import { returnStatus } from "@/modules/invoices/credit-note-status";
import { paymentDocTone, returnTone } from "@/modules/invoices/status-tone";

type RecentInvoice = {
  id: string;
  ref: string;
  number: string | null;
  direction: "SALE" | "PURCHASE";
  type: "INVOICE" | "CREDIT_NOTE";
  status: InvoiceStatus;
  creditOpened: Prisma.Decimal;
  refundedAmount: Prisma.Decimal;
  currency: string;
  total: Prisma.Decimal;
  totalMain: Prisma.Decimal | null;
  customer: { name: string; displayName: string | null };
};

/**
 * The last few invoices, both directions. Direction is stated — an arrow and a
 * word — because a sale and a purchase of the same size are opposite events,
 * and the old feed printed them identically.
 */
export function RecentCard({
  invoices,
  ctx,
  d,
  statusLabels,
  returnLabels,
}: {
  invoices: RecentInvoice[];
  ctx: MoneyContext;
  d: Dictionary["dashboard"]["recent"];
  statusLabels: Record<string, string>;
  returnLabels: Record<string, string>;
}) {
  return (
    <Card className="h-full">
      <CardHeader className="flex-row items-center justify-between">
        <CardTitle>{d.title}</CardTitle>
        <Link href="/invoices" className="text-sm text-muted-foreground hover:text-foreground">
          {d.viewAll}
        </Link>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {invoices.map((inv) => {
            const sale = inv.direction === "SALE";
            // A return is never "unpaid": its label says what became of its money.
            const returned = inv.type === "CREDIT_NOTE" ? returnStatus(inv) : null;
            // The app's own convention (the old Receivable/Payable cards): ↙ is
            // money coming in, ↗ is money going out.
            const Icon = sale ? ArrowDownLeft : ArrowUpRight;
            return (
              <li key={inv.id} className="flex items-center gap-3 py-2 first:pt-0 last:pb-0">
                <Icon
                  className={
                    sale
                      ? "size-4 shrink-0 text-success"
                      : "size-4 shrink-0 text-muted-foreground"
                  }
                  aria-label={sale ? d.sale : d.purchase}
                />
                <div className="min-w-0 flex-1">
                  <Link
                    href={sale ? `/invoices/${inv.id}` : `/invoices/purchases/${inv.id}`}
                    className="font-mono text-sm hover:underline"
                  >
                    {inv.number ?? inv.ref}
                  </Link>
                  <div className="truncate text-xs text-muted-foreground">
                    {sale ? d.sale : d.purchase} ·{" "}
                    <bdi>{inv.customer.displayName ?? inv.customer.name}</bdi>
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <MoneyPair
                    amount={inv.total}
                    currency={inv.currency}
                    main={inv.totalMain}
                    ctx={ctx}
                    className="items-end text-sm font-medium"
                  />
                  <StatusBadge
                    {...(returned ? returnTone(returned) : paymentDocTone(inv.status))}
                    label={returned ? returnLabels[returned] : (statusLabels[inv.status] ?? inv.status)}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
