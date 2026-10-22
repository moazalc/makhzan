import Link from "next/link";
import { notFound } from "next/navigation";
import {
  FileText,
  MoreHorizontal,
  PackageCheck,
  Pencil,
  Printer,
  Ship,
  Undo2,
} from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { getCalendar } from "@/lib/calendar/calendar";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import { fill } from "@/components/dashboard/format";
import { getSettings } from "@/modules/settings/service";
import { getPartyBalanceSummary } from "@/modules/third-parties/queries";
import { dueState } from "@/modules/invoices/party-aging";
import { DueDateDialog } from "@/modules/invoices/components/due-date-dialog";
import { SaleProgress } from "@/modules/invoices/components/sale-progress";
import { purchaseSteps } from "@/modules/invoices/purchase-progress";
import { plannedDueDate, receivingStateOf } from "@/modules/invoices/service";
import { getBaseCurrency } from "@/lib/fx";
import { getShipmentPricing } from "@/modules/products/reprice";
import { RepriceTable } from "@/modules/products/components/reprice-table";
import { invoiceMoneyView, wantsBaseView } from "@/modules/invoices/money-view";
import { CurrencyToggle } from "@/components/ui/currency-toggle";
import {
  docDiscountAmountOf,
  getCreditNoteRefunds,
  getPurchaseInvoiceById,
  getPaymentAccounts,
  getDailyRates,
  getInvoiceLandedCosts,
  getAllPaymentAccounts,
  getOrderById,
  getReceivables,
  getRefundableForCreditNote,
  getRefundFloorForCreditNote,
  getWarehouseStockForProducts,
} from "@/modules/invoices/queries";
import { DataTable } from "@/components/data-table/data-table";
import { parseListParams } from "@/lib/list-params";
import { parseFilters } from "@/components/data-table/parse-filters";
import {
  PURCHASE_LINE_SORTABLE,
  filterInvoiceLines,
  invoiceLineFilters,
  invoiceLineTotals,
  sortInvoiceLines,
} from "@/modules/invoices/line-list";
import { purchaseLineColumns } from "@/modules/invoices/purchase-line-columns";
import { PayLandedCostDialog } from "@/modules/invoices/components/pay-landed-cost-dialog";
import { VendorInvoiceValidateDialog } from "@/modules/invoices/components/vendor-invoice-validate-dialog";
import { PayVendorDialog } from "@/modules/invoices/components/pay-vendor-dialog";
import { CreditNoteValidateDialog } from "@/modules/invoices/components/credit-note-validate-dialog";
import { ReturnsCard } from "@/modules/invoices/components/returns-card";
import { RefundCreditNoteDialog } from "@/modules/invoices/components/refund-credit-note-dialog";
import { CreditNoteDiscardButton } from "@/modules/invoices/components/credit-note-discard-button";
import { returnStatus } from "@/modules/invoices/credit-note-status";
import { settlementRows } from "@/modules/invoices/settlements";
import { invoiceRemaining } from "@/lib/invoice-remaining";
import { InvoiceSettlements } from "@/modules/invoices/components/invoice-settlements";
import { SettlementRatesToggle } from "@/modules/invoices/components/settlement-rates-toggle";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/ui/status-badge";
import { Page, PageHeader, PageRef, PageTab, PageTabs } from "@/components/layout/page";
import { Banner } from "@/components/ui/banner";
import { StaticTable } from "@/components/data-table/static-table";
import { invoiceLandedCostColumns } from "@/modules/invoices/landed-cost-columns";
import { SummaryItem, SummaryStrip } from "@/components/layout/detail";
import { VoucherSummary } from "@/modules/invoices/components/voucher-summary";
import { documentVouchers } from "@/modules/invoices/vouchers";
import { paymentDocTone, returnTone } from "@/modules/invoices/status-tone";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { guardPage } from "@/lib/rbac/guard";
import { AttachmentsCard } from "@/modules/attachments/components/attachments-card";
import { getAttachmentsTab } from "@/modules/attachments/tab";

const LINE_PAGE_SIZES = [10, 20, 50] as const;

/**
 * The page's three bodies. Everything that isn't the line list used to stack
 * underneath it, so an invoice with import costs and payments ran to three
 * screens and the figures scrolled out of sight. They're one screen each now,
 * addressed by `?tab=`, so a tab is shareable and survives a reload.
 */
type Tab = "lines" | "landed" | "payments" | "pricing" | "documents";

export default async function VendorInvoiceDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("invoices:read");
  const { id } = await params;
  const invoice = await getPurchaseInvoiceById(id);
  if (!invoice || invoice.direction !== "PURCHASE") notFound();

  const sp = await searchParams;
  // The line table gets the catalog's own search + pagination. Lines are already
  // loaded, so it filters and pages them in memory (no allowlist → never sorts).
  //
  // Ten rows rather than the usual twenty: this page has to be READ, not
  // scrolled — the whole document (figures, import costs, payments) should sit
  // in one screen, and twenty 52px rows on their own overflow it. A pager
  // button is also a far better instrument here than a scrollbar.
  // Search, brand/car filters, sort and totals — the same in-memory list the
  // sales invoice's products tab uses (modules/invoices/line-list.ts).
  const listParams = parseListParams(sp, {
    sortable: PURCHASE_LINE_SORTABLE,
    pageSizeOptions: LINE_PAGE_SIZES,
  });
  const lineFilterDefs = invoiceLineFilters(invoice.lines);
  const lineFilters = parseFilters(sp, lineFilterDefs);
  const filteredLines = sortInvoiceLines(
    filterInvoiceLines(invoice.lines, {
      q: listParams.q,
      brand: lineFilters.brand.values,
      car: lineFilters.car.values,
    }),
    listParams.sort,
  );
  const lineTotals = invoiceLineTotals(filteredLines);
  const lineStart = (listParams.page - 1) * listParams.pageSize;
  const pageLines = filteredLines.slice(lineStart, lineStart + listParams.pageSize);

  const user = await getCurrentUser();
  const canValidate = can(user, "invoices:validate");
  const canUpdate = can(user, "invoices:update");
  const canDelete = can(user, "invoices:delete");

  const locale = await getLocale();
  const calendar = await getCalendar();
  const dateFmt = (d: Date) => formatDate(d, { locale, calendar });

  const dict = await getDictionary(locale);
  const t = dict.purchases.invoiceDetail;

  // Which currency this page states its money in. The default is the vendor's,
  // as invoiced; the toggle restates it in base at the invoice's OWN frozen
  // rate — the same numbers the goods receipt shows, which is what makes the
  // two pages reconcile (see modules/invoices/money-view). `money` converts a
  // document-currency figure; `stated` renders a stored `*Base` twin, which must
  // never go through the converter a second time.
  const view = invoiceMoneyView(invoice, await getBaseCurrency(), wantsBaseView(sp));
  const money = (v: Parameters<typeof view.m>[0]) =>
    formatMoney(view.m(v), view.currency, locale);
  const stated = (v: Parameters<typeof formatMoney>[0]) =>
    formatMoney(v, view.currency, locale);


  // Credit notes are Invoice rows too, so this page renders both.
  const isCreditNote = invoice.type === "CREDIT_NOTE";
  // Derived from the lines, never stored — see `docDiscountAmountOf`.
  const docDiscount = docDiscountAmountOf(invoice);
  // A return's chip says what happened to its money; see returnStatus.
  const statusChip = isCreditNote
    ? { ...returnTone(returnStatus(invoice)), label: dict.invoices.creditNote.status[returnStatus(invoice)] }
    : { ...paymentDocTone(invoice.status), label: dict.purchases.list.status[invoice.status] };
  const validCredits = invoice.creditNotes.filter((c) => c.status === "VALIDATED");
  const credited = validCredits.reduce((s, c) => s + Number(c.total), 0);
  // Cash already handed back on those notes. It is NOT part of `credited` — the
  // header states the notes' face value there — but it is part of the balance:
  // a credit note is a credit the party HOLDS, and refunding it in cash
  // extinguishes it. Without this term, selling 191, collecting 191, taking the
  // goods back and refunding the 191 left the invoice reading "191 in credit"
  // for ever, and the payments tab footing to 382 settled against a 191 total.
  const creditRefunded = validCredits.reduce((s, c) => s + Number(c.refundedAmount), 0);

  // The shared arithmetic — total, less paid, less the credit still open on the
  // notes (their total, less whatever has already been refunded in cash). See
  // lib/invoice-remaining.
  const remaining = invoiceRemaining(invoice);

  // The header figures per view. In base they are the STORED totals: a payment
  // to the vendor carries the rate of the day it went out, so `paidAmountBase`
  // is not `paidAmount × this invoice's rate` — that gap is the exchange gain or
  // loss, and restating would erase it.
  const creditedBase = validCredits.reduce((s, c) => s + Number(c.totalBase), 0);
  const creditRefundedBase = validCredits.reduce(
    (s, c) => s + Number(c.refundedAmountBase),
    0,
  );
  const headline = view.showBase
    ? {
        subtotal: invoice.subtotalBase,
        tax: invoice.taxTotalBase,
        total: invoice.totalBase,
        paid: invoice.paidAmountBase,
        credited: creditedBase,
        creditRefunded: creditRefundedBase,
        remaining:
          Number(invoice.totalBase) -
          Number(invoice.paidAmountBase) -
          creditedBase +
          creditRefundedBase,
        // Credit notes only, and the STORED base figure: a refund left at the
        // rate of its own day, which is not this document's rate.
        refunded: invoice.refundedAmountBase,
      }
    : {
        subtotal: invoice.subtotal,
        tax: invoice.taxTotal,
        total: invoice.total,
        paid: invoice.paidAmount,
        credited,
        creditRefunded,
        remaining,
        refunded: invoice.refundedAmount,
      };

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
  // Not gated on `payable`: a landed cost can still be outstanding on an invoice
  // that is itself fully settled, and its dialog quotes rates too.
  const dailyRates = canUpdate ? await getDailyRates() : {};

  // Landed costs (تكاليف الاستيراد) — only ever on a real vendor invoice, never
  // a credit note. `landed.rate` is the multiplier every product's cost is
  // raised by at receipt; `landed.locked` says the goods have landed and it can
  // no longer change. Payment accounts aren't filtered by currency here: a USD
  // freight bill routinely gets paid out of the dinar account, at a rate typed
  // into the dialog.
  const landed = !isCreditNote ? await getInvoiceLandedCosts(invoice.id) : null;
  const landedRate = landed ? Number(landed.rate) : 1;
  const canAddLanded = canUpdate && !isDraft && invoice.status !== "CANCELLED" && !!landed && !landed.locked;
  const landedAccounts =
    canUpdate && landed && landed.rows.some((r) => Number(r.remaining) > 0)
      ? await getAllPaymentAccounts()
      : [];
  const lc = dict.purchases.landedCosts;

  // Receiving lives here now rather than on the purchase order: the vendor
  // invoice is the document in hand when the shipment turns up. It hangs off the
  // PO underneath (a PO takes many partial receipts), so this needs the PO's
  // outstanding quantities. The PO page keeps the button only while no invoice
  // exists yet, so receiving-before-the-invoice stays possible.
  const receivables = !isCreditNote && invoice.orderId ? await getReceivables(invoice.orderId) : [];
  const canReceive =
    canUpdate &&
    invoice.status !== "CANCELLED" &&
    invoice.order?.status === "CONFIRMED" &&
    receivables.some((r) => Number(r.remaining) > 0);

  // A DRAFT credit note can still change its mind about whether the goods went
  // back, so the validate dialog gets the warehouse list. No product ids: only
  // the warehouse names are wanted, not per-product stock. It also offers to
  // settle the credit in cash on the spot, which needs same-currency accounts.
  const restockLines = isCreditNote ? invoice.lines.filter((l) => l.productId) : [];
  // The dialog shows which warehouse each line leaves from rather than asking
  // again, so it needs the lines themselves, not just a count.
  const creditStockLines = restockLines.map((l) => ({
    id: l.id,
    description: l.description,
    quantity: l.quantity.toString(),
    warehouseId: l.warehouseId,
  }));
  const creditWarehouses =
    isCreditNote && isDraft ? (await getWarehouseStockForProducts([])).warehouses : [];
  const creditAccounts =
    isCreditNote && isDraft && canUpdate ? await getPaymentAccounts(invoice.currency) : [];

  // Refund: returning goods on an already-PAID vendor invoice puts the vendor's
  // payable into credit — they owe the money back. `refundable` is how much can
  // still be taken in. This is the purchase mirror of the sale-side refund, and
  // the reason a paid purchase return used to move stock and the ledger while
  // the bank account sat untouched.
  const canRefund = isCreditNote && invoice.status === "VALIDATED";
  const refundable = canRefund ? await getRefundableForCreditNote(invoice.id) : "0";
  const showRefund = canUpdate && Number(refundable) > 0;
  const refundAccounts = showRefund ? await getPaymentAccounts(invoice.currency) : [];
  // Bounds the dialog's date picker, so the days the service would refuse can't
  // be chosen in the first place.
  const refundFloorDate = showRefund ? await getRefundFloorForCreditNote(invoice.id) : null;

  // A tab only exists when it has something in it, and the bar itself only when
  // there is more than one — an invoice with no import costs and no payments is
  // just its line list, and a lone tab would be a control that does nothing.
  const hasLanded = !!landed && landed.rows.length > 0;
  // Cash the vendor handed back against THIS document, when it is itself a
  // credit note — off the ledger, not off a relation (see listCreditNoteRefunds).
  const refunds = isCreditNote ? await getCreditNoteRefunds(invoice.id) : [];
  const settlementList = settlementRows({
    direction: "PURCHASE",
    allocations: invoice.allocations,
    creditNotes: invoice.creditNotes,
    refunds,
  });
  // Footed off the SAME figures the header states, never re-summed off the rows:
  // a draft or cancelled credit note is listed but does not count against the
  // balance.
  const settledTotal = isCreditNote
    ? Number(headline.refunded)
    : Number(headline.paid) + Number(headline.credited) - Number(headline.creditRefunded);
  const openTotal = isCreditNote
    ? Number(headline.total) - Number(headline.refunded)
    : Number(headline.remaining);
  // The rate/base columns, off by default (`?rates=1`) and only offered on a
  // document that isn't already in base.
  const showRates =
    view.crossCurrency && (Array.isArray(sp.rates) ? sp.rates[0] : sp.rates) === "1";
  const hasSettlements = settlementList.length > 0;
  // Pricing appears once goods have actually landed, because until then no cost
  // has moved and there is nothing to reprice against. Same rule as the other
  // tabs: a tab only exists when it has something in it.
  const pricingRows = await getShipmentPricing(invoice.id);
  const hasPricing = pricingRows.length > 0;
  const docs = await getAttachmentsTab("Invoice", invoice.id);
  const rawTab = Array.isArray(sp.tab) ? sp.tab[0] : sp.tab;
  const tab: Tab =
    rawTab === "landed" && hasLanded
      ? "landed"
      : rawTab === "payments" && hasSettlements
        ? "payments"
        : rawTab === "pricing" && hasPricing
          ? "pricing"
          : rawTab === "documents" && docs.show
            ? "documents"
            : "lines";
  // Carries the currency toggle across a tab switch — without it, a trip to
  // Documents silently drops the reader out of the base-currency view.
  const tabHref = (next: Tab) =>
    `/invoices/purchases/${invoice.id}?tab=${next}${sp.cur === "base" ? "&cur=base" : ""}${
      showRates ? "&rates=1" : ""
    }`;

  // Settled-ness is read off the document-currency figure in both views: it is
  // the same fact either way, and `Decimal.isZero()` beats comparing a float.
  const settled = !isCreditNote && remaining.isZero();

  // --- When it falls due, and how far the purchase has got -----------------
  // The sale page's rules, pointed the other way: "late" here is a bill WE are
  // late paying.
  const settings = await getSettings();
  const due =
    isCreditNote || isDraft || settled
      ? { kind: "none" as const }
      : dueState(invoice.dueDate?.toISOString() ?? null, settings.overdueInvoiceAlertDays, new Date());
  const s = dict.invoices.sale;
  const count = (v: number) => formatNumber(v, locale, { maximumFractionDigits: 0 });
  const dueNote =
    due.kind === "late"
      ? fill(s.daysLate, { n: count(due.days) })
      : due.kind === "due"
        ? due.days === 0
          ? s.dueToday
          : fill(s.dueIn, { n: count(due.days) })
        : null;
  const canMoveDue =
    canUpdate && !isCreditNote && invoice.status !== "PAID" && invoice.status !== "CANCELLED";
  // A draft has no due date until validation stamps one from payment terms —
  // show that date now, so it can be seen and moved before it becomes a debt.
  const plannedDue =
    isDraft && !isCreditNote
      ? await plannedDueDate({ ...invoice, direction: "PURCHASE" })
      : null;

  // Everything else we owe this vendor — the question behind "can this one
  // wait?". Credit-ledger data, so behind its own grant.
  const positions =
    !isCreditNote && can(user, "banking:read") ? await getPartyBalanceSummary(invoice.customerId) : null;
  const owed = positions?.payable.find((p) => p.currency === invoice.currency) ?? null;

  const order = !isCreditNote && invoice.orderId ? await getOrderById(invoice.orderId) : null;
  const validReceipts = order?.receipts.filter((r) => r.status === "VALIDATED") ?? [];
  const steps = isCreditNote
    ? null
    : purchaseSteps({
        order: order ? { id: order.id, ref: order.ref, status: order.status } : null,
        invoice: {
          id: invoice.id,
          label: invoice.vendorRef ?? invoice.ref,
          status: invoice.status,
          date: invoice.date,
          validatedAt: invoice.validatedAt,
          total: invoice.total.toString(),
          paid: invoice.paidAmount.toString(),
          currency: invoice.currency,
          settled,
        },
        receiving: receivables.length
          ? {
              state: receivingStateOf(receivables),
              lastAt: validReceipts.at(-1)?.receivedAt ?? null,
              receiptId: validReceipts.length === 1 ? validReceipts[0].id : null,
            }
          : null,
        locale,
        calendar,
        t: dict.purchases.progress,
      });

  // One status for the whole shipment's costs, so the headline can say whether
  // the freight is still owed without the containers being on screen. Anything
  // short of every container paid is worth seeing from here.
  const landedStatus = !hasLanded
    ? null
    : landed!.rows.every((r) => r.status === "PAID")
      ? "PAID"
      : landed!.rows.every((r) => r.status === "UNPAID")
        ? "UNPAID"
        : "PARTIAL";

  // The arithmetic behind the headline total. It used to occupy four of the
  // strip's big cells, which gave "Tax USD 0.00" the same weight as the amount
  // still owed. It reads as one small line instead, in the order it happens.
  const breakdown = (
    <>
      <span>
        {t.subtotal}{" "}
        <span className="tabular-nums text-foreground">{stated(headline.subtotal)}</span>
      </span>
      {docDiscount.greaterThan(0) && (
        <span>
          {t.discount} ({invoice.discountPct.toString()}%){" "}
          <span className="tabular-nums text-foreground">−{money(docDiscount)}</span>
        </span>
      )}
      <span>
        {t.tax} <span className="tabular-nums text-foreground">{stated(headline.tax)}</span>
      </span>
      {credited > 0 && (
        <span>
          {dict.invoices.creditNote.credited}{" "}
          <span className="tabular-nums text-foreground">{stated(headline.credited)}</span>
        </span>
      )}
      {/* The rate that restated everything above, stated alongside it exactly
          as the goods receipt does, so the figures walk back by hand. */}
      {view.showBase && (
        <span>
          {dict.common.rate} ({invoice.currency} → {view.base}){" "}
          <span className="tabular-nums text-foreground">
            ×{formatNumber(view.rate, locale, { maximumFractionDigits: 6 })}
          </span>
        </span>
      )}
    </>
  );

  // The invoice's own Returns card — see ReturnsCard. Refund room is asked per
  // return because each may only pay back the credit it opened itself.
  const canRefundReturns = canUpdate && !isCreditNote && validCredits.length > 0;
  const returnRows = isCreditNote
    ? []
    : await Promise.all(
        validCredits.map(async (c) => {
          const status = returnStatus(c);
          const owesBack = canRefundReturns && (status === "CREDIT" || status === "PARTLY_REFUNDED");
          return {
            id: c.id,
            label: c.number ?? c.ref,
            href: `/invoices/purchases/${c.id}`,
            date: dateFmt(c.date),
            items: c.lines.map((l) => `${l.description} ×${Number(l.quantity)}`).join(locale === "ar" ? "، " : ", "),
            returnToStock: c.returnToStock,
            total: c.total.toString(),
            status,
            refundable: owesBack ? await getRefundableForCreditNote(c.id) : "0",
            minDate: owesBack ? await getRefundFloorForCreditNote(c.id) : null,
          };
        }),
      );
  const returnAccounts = returnRows.some((r) => Number(r.refundable) > 0)
    ? await getPaymentAccounts(invoice.currency)
    : [];

  return (
    <Page>
      <PageHeader
        // The vendor's own number is the title — it is what is printed on the
        // paper in hand. The vendor moves to the line under it, as a link.
        title={
          invoice.vendorRef ??
          (isCreditNote ? dict.invoices.creditNote.title : `${t.title} ${invoice.ref}`)
        }
        breadcrumbs={[{ label: invoice.vendorRef ?? invoice.ref }]}
        badge={
          <>
            <StatusBadge
              {...statusChip}
            />
            {isCreditNote && (
              <>
                <Badge variant="destructive">{dict.invoices.creditNote.badge}</Badge>
                {/* The restock decision, stated on the document — see the SALE page. */}
                {restockLines.length > 0 && (
                  <Badge variant={invoice.returnToStock ? "secondary" : "outline"}>
                    {invoice.returnToStock
                      ? dict.invoices.creditNote.stockBadge
                      : dict.invoices.creditNote.moneyOnlyBadge}
                  </Badge>
                )}
              </>
            )}
          </>
        }
        meta={
          <div className="space-y-1">
          <p className="flex flex-wrap items-center gap-x-2 text-sm">
            <Link href={`/third-parties/${invoice.customerId}`} className="font-medium hover:underline">
              {invoice.customer.name}
            </Link>
            {owed && (
              <span className="text-muted-foreground">
                · {fill(dict.purchases.owesTotal, { amount: formatMoney(owed.balance, owed.currency, locale) })}
              </span>
            )}
            {!isCreditNote && (
              <span className="flex items-center gap-1 text-muted-foreground">
                ·{" "}
                {plannedDue && !invoice.dueDate
                  ? fill(s.dueOnValidation, { date: dateFmt(plannedDue) })
                  : invoice.dueDate
                    ? fill(s.due, { date: dateFmt(invoice.dueDate) })
                    : s.noDue}
                {dueNote && (
                  <span className={cn(due.kind === "late" ? "font-medium text-destructive" : "")}>
                    ({dueNote})
                  </span>
                )}
                {canMoveDue && (
                  <DueDateDialog
                    invoiceId={invoice.id}
                    current={invoice.dueDate?.toISOString().slice(0, 10) ?? ""}
                    draft={isDraft}
                  />
                )}
              </span>
            )}
          </p>
          <PageRef>
            {invoice.ref} · {dateFmt(invoice.date)}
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
          </PageRef>
          </div>
        }
        actions={
          <>
          {/* Not an action — a view switch. In base the cost table below reads
              exactly as the goods receipt does. Hidden on a base-currency
              invoice, where there is nothing to switch to. */}
          {view.crossCurrency && (
            <CurrencyToggle
              label={dict.common.displayCurrency}
              docCurrency={invoice.currency}
              baseCurrency={view.base}
              showBase={view.showBase}
            />
          )}

          {/* Secondary actions — real but not the expected next step. */}
          {canUpdate && isDraft && !isCreditNote && (
            <Link
              href={`/invoices/purchases/${invoice.id}/edit`}
              className={cn(buttonVariants({ size: "sm", variant: "outline" }))}
            >
              <Pencil />
              {dict.purchases.form.edit}
            </Link>
          )}
          {/* Same rights as the return screen: it posts on confirm. */}
          {canValidate && can(user, "invoices:create") && canCredit && (
            <Link
              href={`/invoices/purchases/${invoice.id}/credit`}
              className={cn(buttonVariants({ size: "sm", variant: "outline" }))}
            >
              <Undo2 />
              {dict.invoices.creditNote.create}
            </Link>
          )}
          {canAddLanded && (
            <Link
              href={`/invoices/purchases/${invoice.id}/landed-costs/new`}
              className={cn(buttonVariants({ size: "sm", variant: "outline" }))}
            >
              <Ship />
              {lc.add}
            </Link>
          )}
          {canReceive && (
            <Link
              href={`/invoices/purchases/orders/${invoice.orderId}/receive`}
              className={cn(buttonVariants({ size: "sm", variant: "outline" }))}
            >
              <PackageCheck />
              {dict.purchases.orderDetail.receive}
            </Link>
          )}

          {/* Primary — exactly one shows: validate a draft, then pay the vendor.
              Teal marks the step the user came here to take. */}
          {isDraft &&
            canValidate &&
            (isCreditNote ? (
              <CreditNoteValidateDialog
                creditNoteId={invoice.id}
                returnToStock={invoice.returnToStock}
                isPurchase
                stockLines={creditStockLines}
                warehouses={creditWarehouses}
                accounts={creditAccounts}
                currency={invoice.currency}
              />
            ) : (
              <VendorInvoiceValidateDialog invoiceId={invoice.id} />
            ))}
          {showRefund && (
            <RefundCreditNoteDialog
              creditNoteId={invoice.id}
              currency={invoice.currency}
              refundable={refundable}
              minDate={refundFloorDate}
              accounts={refundAccounts}
              isPurchase
            />
          )}
          {canUpdate && payable && (
            <PayVendorDialog
              invoiceId={invoice.id}
              vendorId={invoice.customerId}
              remaining={remaining.toString()}
              currency={invoice.currency}
              accounts={payAccounts}
              dailyRates={dailyRates}
            />
          )}

          {/* Rare / navigational actions tuck behind ⋯ so they don't compete
              with the primary. */}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button size="icon-sm" variant="ghost" aria-label={dict.common.more} />}
            >
              <MoreHorizontal />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                render={
                  <Link href={`/invoices/purchases/${invoice.id}/print`} target="_blank" />
                }
              >
                <Printer />
                {dict.invoices.print.print}
              </DropdownMenuItem>
              {invoice.orderId && (
                <DropdownMenuItem
                  render={<Link href={`/invoices/purchases/orders/${invoice.orderId}`} />}
                >
                  <FileText />
                  {t.viewOrder}
                </DropdownMenuItem>
              )}
              {/* A draft credit note is the one document here that can simply
                  be thrown away — and now must be able to be, because it holds
                  the units it claims until it is validated or discarded. */}
              {isCreditNote && isDraft && canDelete && (
                <CreditNoteDiscardButton creditNoteId={invoice.id} />
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          </>
        }
      />

      {steps && (
        <div className="rounded-lg border bg-card px-4 py-3">
          <SaleProgress steps={steps} />
        </div>
      )}

      {/* Vendor and date live in the header now — the vendor was stated twice.
          What remains is money, and only the three figures anyone opens this
          page for: what it came to, what has gone out, what is still owed. The
          arithmetic that produced them reads underneath, small. */}
      <SummaryStrip>
        <SummaryItem label={t.total} value={stated(headline.total)} />
        {!isCreditNote && (
          <>
            <SummaryItem label={t.paid} value={stated(headline.paid)} tone="success" />
            {/* A settled invoice used to state a grey `0.00`, which reads as a
                missing number rather than as good news. */}
            <SummaryItem
              label={t.remaining}
              value={stated(headline.remaining)}
              tone={settled ? "success" : due.kind === "late" ? "danger" : "warning"}
              hint={settled ? t.fullyPaid : (dueNote ?? undefined)}
            />
          </>
        )}
        <VoucherSummary vouchers={documentVouchers({ allocations: invoice.allocations, refunds })} />
        {/* The multiplier earns a place next to the money because it, not the
            landed total, is what actually reaches Product.costPriceBase. The
            total is in BASE currency while the totals above are in the
            invoice's — hence the explicit code on the figure. */}
        {landed && landedStatus && (
          <SummaryItem
            label={lc.rate}
            value={`×${Number(landed.rate).toFixed(4)}`}
            hint={
              <span className="flex flex-wrap items-center gap-2">
                <span className="tabular-nums">
                  {formatMoney(landed.total, landed.baseCurrency, locale)}
                </span>
                <Badge
                  variant={
                    landedStatus === "PAID"
                      ? "secondary"
                      : landedStatus === "PARTIAL"
                        ? "outline"
                        : "destructive"
                  }
                >
                  {lc.status[landedStatus]}
                </Badge>
              </span>
            }
          />
        )}
      </SummaryStrip>

      {/* Snug under the strip: this is a footnote to the figures above, not the
          next section of the page. */}
      <div className="-mt-3 space-y-1">
        <p className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-sm text-muted-foreground">
          {breakdown}
        </p>
        {/* Why "paid" does not equal "total x rate" is the single most asked
            question about the base view, and the answer was set in grey 12px
            under a wall of figures. */}
        {view.showBase && <Banner tone="info">{dict.common.baseViewNote}</Banner>}
        {invoice.note && <p className="text-sm text-muted-foreground">{invoice.note}</p>}
      </div>

      {returnRows.length > 0 && (
        <ReturnsCard
          rows={returnRows}
          currency={invoice.currency}
          accounts={returnAccounts}
          canRefund={canRefundReturns}
          isPurchase={true}
        />
      )}

      {/* The one case the tabs below can't cover: the goods landed and nothing
          was ever recorded, so there are no rows to hang the explanation off and
          the "Add landed costs" button has simply disappeared. */}
      {landed && landed.locked && landed.rows.length === 0 && (
        // A closed window with nothing in it: caution, not information — the
        // costs for this shipment can never be recorded now.
        <Banner tone="caution">{lc.lockedNone}</Banner>
      )}

      {(hasLanded || hasSettlements || hasPricing || docs.show) && (
        <PageTabs>
          <PageTab href={tabHref("lines")} active={tab === "lines"}>
            {t.tabs.lines}
          </PageTab>
          {hasLanded && (
            <PageTab href={tabHref("landed")} active={tab === "landed"}>
              {t.tabs.landed}
            </PageTab>
          )}
          {hasSettlements && (
            <PageTab href={tabHref("payments")} active={tab === "payments"}>
              {t.tabs.payments}
            </PageTab>
          )}
          {hasPricing && (
            <PageTab href={tabHref("pricing")} active={tab === "pricing"}>
              {t.tabs.pricing}
            </PageTab>
          )}
          {docs.show && (
            <PageTab
              href={tabHref("documents")}
              active={tab === "documents"}
              count={docs.count}
            >
              {dict.common.tabs.documents}
            </PageTab>
          )}
        </PageTabs>
      )}

      {tab === "lines" && (
        <DataTable
          columns={purchaseLineColumns(view, landedRate)}
          rows={pageLines}
          total={filteredLines.length}
          page={listParams.page}
          pageSize={listParams.pageSize}
          pageSizeOptions={[...LINE_PAGE_SIZES]}
          sort={listParams.sort}
          searchValue={listParams.q}
          getRowId={(l) => l.id}
          filters={lineFilterDefs}
          export={{ resource: "purchase-invoice-lines", params: { invoiceId: invoice.id } }}
          totals={{
            qty: <span className="tabular-nums">{Number(lineTotals.qty.toString())}</span>,
            totalCost: (
              <span className="tabular-nums">
                {formatMoney(view.m(lineTotals.subtotal), view.currency, locale)}
              </span>
            ),
            totalCostMult: (
              <span className="tabular-nums">
                {formatMoney(view.m(Number(lineTotals.subtotal.toString()) * landedRate), view.currency, locale)}
              </span>
            ),
          }}
        />
      )}

      {/* His "حالة المخزن": what this shipment brought in, what it costs now,
          and what it should sell for. The margins open pre-filled from each
          product's own policy, so a second container is a review rather than a
          re-entry — and nothing on the shelf moves until Apply. */}
      {tab === "pricing" && (
        <section className="space-y-2">
          <div>
            <h2 className="text-sm font-semibold">{dict.products.pricing.shipmentTitle}</h2>
            <p className="text-xs text-muted-foreground">
              {dict.products.pricing.shipmentSubtitle}
            </p>
          </div>
          <RepriceTable
            rows={pricingRows}
            locale={locale}
            baseCurrency={view.base}
            showShipmentCosts
            exportName={`${invoice.ref}-pricing`}
          />
        </section>
      )}

      {tab === "payments" && (
        <InvoiceSettlements
          rows={settlementList}
          direction="PURCHASE"
          currency={view.currency}
          baseCurrency={view.base}
          showBase={view.showBase}
          showRates={showRates}
          settled={settledTotal}
          remaining={openTotal}
          ratesToggle={
            view.crossCurrency && (
              <SettlementRatesToggle
                label={dict.invoices.settlement.showRates}
                checked={showRates}
              />
            )
          }
        />
      )}

      {tab === "landed" && landed && (
        <section className="space-y-2">
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-semibold">{lc.title}</h2>
            {landed.locked && <Badge variant="secondary">{lc.lockedShort}</Badge>}
          </div>
          {/* Once the goods land the costs are inside the stock valuation, so
              say so plainly rather than leaving dead edit buttons around. */}
          {landed.locked && <Banner tone="info">{lc.locked}</Banner>}

          {/* A table, not a stack of divs: total / paid / remaining are three
              figures per shipment that only mean anything COMPARED, and in the
              old layout each sat in a different place on every row. */}
          <StaticTable
            columns={invoiceLandedCostColumns({
              baseCurrency: landed.baseCurrency,
              locale,
              actions: (c) => (
                <>
                  {canUpdate && Number(c.remaining) > 0 && landedAccounts.length > 0 && (
                    <PayLandedCostDialog
                      landedCostId={c.id}
                      invoiceId={invoice.id}
                      baseCurrency={landed!.baseCurrency}
                      lines={c.lines}
                      accounts={landedAccounts}
                      vendorName={invoice.customer.name}
                    />
                  )}
                  {canUpdate && !landed!.locked && (
                    <Link
                      href={`/invoices/purchases/${invoice.id}/landed-costs/${c.id}/edit`}
                      className={cn(buttonVariants({ size: "sm", variant: "ghost" }))}
                    >
                      <Pencil />
                    </Link>
                  )}
                </>
              ),
            })}
            rows={landed.rows}
            getRowId={(c) => c.id}
          />
        </section>
      )}


      {/* The vendor's OWN invoice — the scan that belongs beside the
          `vendorRef` transcribed off it. The most-asked-for attachment in the
          app. Renders itself away without `invoices:read`. */}
      {tab === "documents" && (
        <AttachmentsCard
          entityType="Invoice"
          entityId={invoice.id}
          revalidate={`/invoices/purchases/${invoice.id}`}
          chrome="bare"
        />
      )}
    </Page>
  );
}

