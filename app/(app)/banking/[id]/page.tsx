import type { Prisma } from "@/lib/generated/prisma/client";
import { worthInMain } from "@/lib/main-money";
import { getCellContext } from "@/components/data-table/context";
import { SubmitButton } from "@/components/ui/submit-button";
import { MoneyPair } from "@/components/ui/money-pair";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeftRight, Pencil } from "lucide-react";
import { getCalendar } from "@/lib/calendar/calendar";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import { parseFilters } from "@/components/data-table/parse-filters";
import {
  accountTransactionFilterParams,
  accountTransactionFilters,
} from "@/modules/banking/filters";
import { formatDate, formatMoney } from "@/lib/format";
import { fill } from "@/components/dashboard/format";
import { CopyChip } from "@/modules/products/components/copy-chip";
import { ViewChips } from "@/components/data-table/view-chips";
import {
  getAccountFlows,
  getAccountById,
  getTransactions,
  getAccountCounterparties,
  getAccountCreditSettlements,
} from "@/modules/banking/queries";
import { archiveAccountAction, restoreAccountAction } from "@/modules/banking/actions";
import {
  TXN_SORTABLE,
  type LedgerRow,
  type CreditEntryRow,
} from "@/modules/banking/service";
import { AccountSwatch } from "@/modules/banking/components/account-swatch";
import { ManualTxnDialog } from "@/modules/banking/components/manual-txn-dialog";
import { transactionColumns } from "@/modules/banking/transaction-columns";
import { accountCreditColumns } from "@/modules/banking/account-credit-columns";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { DataTable } from "@/components/data-table/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { ConfirmAction } from "@/components/ui/confirm-action";
import {
  Page,
  PageHeader,
  PageRef,
  PageTab,
  PageTabs,
} from "@/components/layout/page";
import { SummaryItem, SummaryStrip } from "@/components/layout/detail";
import { cn } from "@/lib/utils";
import { guardPage } from "@/lib/rbac/guard";
import { AttachmentsCard } from "@/modules/attachments/components/attachments-card";
import { AttachmentRollup } from "@/modules/attachments/components/attachment-rollup";
import { getAttachmentsTab } from "@/modules/attachments/tab";
import { getAccountDocuments } from "@/modules/banking/document-rollup";

export default async function AccountDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("banking:read");
  const { id } = await params;
  const raw = await searchParams;
  const record = await getAccountById(id);
  if (!record) notFound();

  // The account's OWN paperwork — the bank's mandate, its monthly PDF
  // statement. Counted before the tab is resolved, because whether the tab
  // exists decides whether `?tab=documents` is honoured.
  const docs = await getAttachmentsTab("BankAccount", record.id);
  const tab =
    raw.tab === "credit"
      ? "credit"
      : raw.tab === "documents" && docs.show
        ? "documents"
        : "transactions";

  // Money in / money out on the ledger. The running balance is still worked
  // out over every row (see running-balance.ts), so it stays true.
  const dir = raw.dir === "in" || raw.dir === "out" ? raw.dir : undefined;

  const listParams = parseListParams(raw, {
    sortable: TXN_SORTABLE,
    defaultSort: { field: "valueDate", dir: "desc" },
  });

  const user = await getCurrentUser();
  const canEdit = can(user, "banking:update");
  const canArchive = can(user, "banking:archive");
  const canManualEntry = can(user, "banking:manual-entry");
  const canAdjust = can(user, "banking:adjust");
  const canTransfer = can(user, "banking:transfer");
  const ctx = await getCellContext();
  const { locale } = ctx;
  const calendar = await getCalendar();
  const dict = await getDictionary(locale);
  const t = dict.banking;

  // Only the tab being rendered pays for its own query — the documents tab has
  // no ledger on it, and running the transaction list to throw it away would be
  // the page's most expensive query spent on nothing.
  // Date / type / third-party filters on the movements. The party options are
  // only the parties that appear on this account.
  const txnFilterDefs =
    tab === "transactions" ? accountTransactionFilters(await getAccountCounterparties(id)) : [];
  const txnFilters = accountTransactionFilterParams(parseFilters(raw, txnFilterDefs));
  const ledger =
    tab === "credit"
      ? await getAccountCreditSettlements({ ...listParams, accountId: id })
      : tab === "transactions"
        ? await getTransactions({ ...listParams, ...txnFilters, accountId: id, direction: dir })
        : null;
  const txnTotals = ledger && "totals" in ledger ? ledger.totals : null;
  const flow = (await getAccountFlows([record.id])).get(record.id);
  const o = t.overview;
  const documents = tab === "documents" ? await getAccountDocuments(record.id, locale, calendar) : null;

  // Low-balance alert: balance dropped below the soft threshold (الحد الادنى المحدد).
  const lowBalance =
    record.minThreshold != null && record.balance.lessThan(record.minThreshold);
  const archived = record.status === "ARCHIVED";

  const foreign = record.currency !== ctx.mainCurrency;
  const worthNow = worthInMain(record.balance, ctx.perMain[record.currency]);
  const ifExchanged = record.bookWorthMain && worthNow ? worthNow.minus(record.bookWorthMain) : null;

  // The account's own money first, with what it was worth when it moved.
  const own = (v: Prisma.Decimal | string | number, main: Prisma.Decimal | string | null, sign?: string) => (
    <MoneyPair amount={v} currency={record.currency} main={main} ctx={ctx} lead="own" sign={sign} />
  );

  return (
    <Page>
      <ErrorBanner>
        {typeof raw.error === "string" &&
          ((t.errors as Record<string, string>)[raw.error] ?? raw.error)}
      </ErrorBanner>

      <PageHeader
        title={
          <span className="inline-flex items-center gap-2">
            <AccountSwatch color={record.color} locale={locale} className="size-3" />
            {record.name}
          </span>
        }
        breadcrumbs={[{ label: record.name }]}
        badge={
          <>
            {record.isDefault && <Badge variant="secondary">{t.default}</Badge>}
            <StatusBadge
              tone={archived ? "neutral" : "success"}
              label={archived ? t.status.archived : t.status.active}
              strike={archived}
            />
            {lowBalance && <StatusBadge tone="danger" label={t.lowBalance} />}
          </>
        }
        meta={
          <div className="space-y-2">
            <PageRef>
              {record.ref} · {t.accountType[record.type]}
              {record.bankName && <> · {record.bankName}</>}
            </PageRef>
            {/* What gets read out over the phone or pasted into a transfer —
                they used to be visible only inside the edit form. */}
            {(record.accountNumber || record.iban) && (
              <div className="flex flex-wrap gap-2">
                {record.accountNumber && (
                  <CopyChip
                    label={o.accountNumber}
                    value={record.accountNumber}
                    copyLabel={o.copy}
                    copiedLabel={o.copied}
                  />
                )}
                {record.iban && (
                  <CopyChip label={o.iban} value={record.iban} copyLabel={o.copy} copiedLabel={o.copied} />
                )}
              </div>
            )}
          </div>
        }
        actions={
          <>
            {canTransfer && !archived && (
              <Link
                href={`/banking/transfers/new?from=${record.id}`}
                className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
              >
                <ArrowLeftRight />
                {o.transfer}
              </Link>
            )}
            {(canManualEntry || canAdjust) && (
              <ManualTxnDialog
                accountId={record.id}
                currency={record.currency}
                canManualEntry={canManualEntry}
                canAdjust={canAdjust}
              />
            )}
            {canEdit && (
              <Link
                href={`/banking/${record.id}/edit`}
                className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
              >
                <Pencil />
                {t.actions.edit}
              </Link>
            )}
            {canArchive && !archived && (
              <ConfirmAction
                action={archiveAccountAction.bind(null, record.id)}
                tone="destructive"
                title={dict.common.archiveTitle}
                body={dict.common.archiveBody}
                confirmLabel={t.actions.archive}
                trigger={{ label: t.actions.archive, variant: "outline", size: "sm" }}
              />
            )}
            {canArchive && archived && (
              <form action={restoreAccountAction.bind(null, record.id)}>
                <SubmitButton size="sm">
                  {t.actions.restore}
                </SubmitButton>
              </form>
            )}
          </>
        }
      />

      {/* An account is single-currency, so its balance and threshold share one
          denomination and can sit side by side without being totalled. */}
      <SummaryStrip>
        <SummaryItem
          label={t.columns.balance}
          value={
            <MoneyPair
              amount={record.balance}
              currency={record.currency}
              main={worthNow}
              ctx={ctx}
              lead="own"
            />
          }
          tone={lowBalance ? "danger" : "default"}
          hint={
            record.minThreshold != null
              ? fill(o.alertBelow, { amount: formatMoney(record.minThreshold, record.currency, locale) })
              : undefined
          }
        />
        {/* What the money cost when it came in, and what exchanging it now would gain or lose. */}
        {foreign && record.bookWorthMain && (
          <SummaryItem
            label={o.cost}
            value={formatMoney(record.bookWorthMain, ctx.mainCurrency, locale)}
            hint={
              ifExchanged && !ifExchanged.isZero()
                ? fill(ifExchanged.isPositive() ? o.gainNow : o.lossNow, {
                    amount: formatMoney(ifExchanged.abs(), ctx.mainCurrency, locale),
                  })
                : undefined
            }
          />
        )}
        {/* This account's own flow, so transfers count: money leaving the
            safe for the till did leave the safe. */}
        <SummaryItem
          label={o.inThisMonth}
          value={own(flow?.inflow ?? 0, flow ? flow.inflowMain : "0")}
          tone="success"
        />
        <SummaryItem label={o.outThisMonth} value={own(flow?.outflow ?? 0, flow ? flow.outflowMain : "0")} />
        <SummaryItem
          label={o.lastMovement}
          value={flow?.lastAt ? formatDate(flow.lastAt, { locale, calendar }) : o.never}
          tone="muted"
        />
      </SummaryStrip>

      <PageTabs>
        <PageTab
          href={`/banking/${record.id}?tab=transactions`}
          active={tab === "transactions"}
        >
          {t.tabs.transactions}
        </PageTab>
        <PageTab
          href={`/banking/${record.id}?tab=credit`}
          active={tab === "credit"}
        >
          {t.tabs.credit}
        </PageTab>
        {/* Mirrors the third-party page: offered only when there is something
            behind it, which `getAttachmentsTab` decides. */}
        {docs.show && (
          <PageTab
            href={`/banking/${record.id}?tab=documents`}
            active={tab === "documents"}
            count={docs.count}
          >
            {dict.common.tabs.documents}
          </PageTab>
        )}
      </PageTabs>

        {tab === "documents" ? (
          <div className="space-y-6">
            {/* The account's own paperwork — editable here, because here is
                where it lives. */}
            <AttachmentsCard
              entityType="BankAccount"
              entityId={record.id}
              revalidate={`/banking/${record.id}`}
              title={t.documents.account}
              chrome="bare"
            />
            {/* The paper behind its movements — read-only; each file is managed
                on the transaction it documents. */}
            <AttachmentRollup
              groups={documents ?? []}
              title={t.documents.transactions}
              emptyLabel={t.documents.noTransactionDocs}
            />
          </div>
        ) : tab === "credit" ? (
          <DataTable
            columns={accountCreditColumns}
            rows={(ledger?.rows ?? []) as CreditEntryRow[]}
            export={{ resource: "credit-entries", params: { accountId: record.id } }}
            total={ledger?.total ?? 0}
            page={listParams.page}
            pageSize={listParams.pageSize}
            sort={listParams.sort}
            searchValue={listParams.q}
            getRowId={(row) => row.id}
          />
        ) : (
          <div className="space-y-3">
          <ViewChips
            chips={(["all", "in", "out"] as const).map((key) => ({
              key,
              label: o.dir[key],
              href: `/banking/${record.id}${key === "all" ? "" : `?dir=${key}`}`,
              active: (dir ?? "all") === key,
            }))}
          />
          <DataTable
            columns={transactionColumns({
              showAccount: false,
              showGain: foreign,
              canReverse: canManualEntry || canAdjust,
            })}
            rows={(ledger?.rows ?? []) as LedgerRow[]}
            export={{
              resource: "account-transactions",
              params: { accountId: record.id, ...(dir && { dir }) },
            }}
            filters={txnFilterDefs}
            totals={
              txnTotals
                ? {
                    amount: (
                      <span className="flex flex-col items-end gap-0.5 tabular-nums">
                        <span className="text-success">{own(txnTotals.in, txnTotals.inMain, "+")}</span>
                        <span className="text-destructive">{own(txnTotals.out, txnTotals.outMain, "−")}</span>
                      </span>
                    ),
                  }
                : undefined
            }
            total={ledger?.total ?? 0}
            page={listParams.page}
            pageSize={listParams.pageSize}
            sort={listParams.sort}
            searchValue={listParams.q}
            getRowId={(row) => row.id}
          />
          </div>
        )}
    </Page>
  );
}
