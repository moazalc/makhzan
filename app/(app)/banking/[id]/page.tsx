import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import { formatMoney } from "@/lib/format";
import {
  getAccountById,
  getTransactions,
  getAccountCreditSettlements,
  getCounterpartyOptions,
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

  const tab = raw.tab === "credit" ? "credit" : "transactions";

  const listParams = parseListParams(raw, {
    sortable: TXN_SORTABLE,
    defaultSort: { field: "valueDate", dir: "desc" },
  });

  const user = await getCurrentUser();
  const canEdit = can(user, "banking:update");
  const canArchive = can(user, "banking:archive");
  const canManualEntry = can(user, "banking:manual-entry");
  const canAdjust = can(user, "banking:adjust");
  // Only fetched when a control that needs it will actually render.
  const counterparties =
    canManualEntry || canAdjust ? await getCounterpartyOptions() : [];

  const locale = await getLocale();
  const dict = await getDictionary(locale);
  const t = dict.banking;

  const { rows, total } =
    tab === "credit"
      ? await getAccountCreditSettlements({ ...listParams, accountId: id })
      : await getTransactions({ ...listParams, accountId: id });

  // Low-balance alert: balance dropped below the soft threshold (الحد الادنى المحدد).
  const lowBalance =
    record.minThreshold != null && record.balance.lessThan(record.minThreshold);
  const archived = record.status === "ARCHIVED";

  return (
    <Page>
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
          <PageRef>
            {record.ref} · {t.accountType[record.type]}
          </PageRef>
        }
        actions={
          <>
            {(canManualEntry || canAdjust) && (
              <ManualTxnDialog
                accountId={record.id}
                counterparties={counterparties}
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
              >
                <Button variant="outline" size="sm">
                  {t.actions.archive}
                </Button>
              </ConfirmAction>
            )}
            {canArchive && archived && (
              <form action={restoreAccountAction.bind(null, record.id)}>
                <Button type="submit" size="sm">
                  {t.actions.restore}
                </Button>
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
          value={formatMoney(record.balance, record.currency, locale)}
          tone={lowBalance ? "danger" : "default"}
        />
        {record.minThreshold != null && (
          <SummaryItem
            label={t.fields.minThreshold}
            value={formatMoney(record.minThreshold, record.currency, locale)}
            tone="muted"
          />
        )}
        <SummaryItem
          label={t.columns.currency}
          value={record.currency}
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
      </PageTabs>

        {tab === "credit" ? (
          <DataTable
            columns={accountCreditColumns}
            rows={rows as CreditEntryRow[]}
            export={{ resource: "credit-entries", params: { accountId: record.id } }}
            total={total}
            page={listParams.page}
            pageSize={listParams.pageSize}
            sort={listParams.sort}
            searchValue={listParams.q}
            getRowId={(row) => row.id}
          />
        ) : (
          <DataTable
            columns={transactionColumns({
              showAccount: false,
              canReverse: canManualEntry || canAdjust,
            })}
            rows={rows as LedgerRow[]}
            export={{ resource: "account-transactions", params: { accountId: record.id } }}
            total={total}
            page={listParams.page}
            pageSize={listParams.pageSize}
            sort={listParams.sort}
            searchValue={listParams.q}
            getRowId={(row) => row.id}
          />
        )}
    </Page>
  );
}
