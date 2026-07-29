import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Pencil } from "lucide-react";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import { formatMoney } from "@/lib/format";
import {
  getAccountById,
  getTransactions,
  getAccountCreditSettlements,
} from "@/modules/banking/queries";
import { archiveAccountAction, restoreAccountAction } from "@/modules/banking/actions";
import {
  TXN_SORTABLE,
  type TransactionRow,
  type CreditEntryRow,
} from "@/modules/banking/service";
import { transactionColumns } from "@/modules/banking/transaction-columns";
import { accountCreditColumns } from "@/modules/banking/account-credit-columns";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { DataTable } from "@/components/data-table/data-table";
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
    defaultSort: { field: "createdAt", dir: "desc" },
  });

  const user = await getCurrentUser();
  const canEdit = can(user, "banking:update");
  const canArchive = can(user, "banking:archive");

  const locale = await getLocale();
  const t = (await getDictionary(locale)).banking;

  const { rows, total } =
    tab === "credit"
      ? await getAccountCreditSettlements({ ...listParams, accountId: id })
      : await getTransactions({ ...listParams, accountId: id });

  // Low-balance alert: balance dropped below the soft threshold (الحد الادنى المحدد).
  const lowBalance =
    record.minThreshold != null && record.balance.lessThan(record.minThreshold);

  return (
    <div className="space-y-6">
      <Link
        href="/banking"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4 rtl:rotate-180" />
        {t.actions.back}
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">{record.name}</h1>
            {record.isDefault && <Badge variant="secondary">{t.default}</Badge>}
            <Badge variant={record.status === "ACTIVE" ? "secondary" : "outline"}>
              {record.status === "ACTIVE" ? t.status.active : t.status.archived}
            </Badge>
            {lowBalance && <Badge variant="destructive">{t.lowBalance}</Badge>}
          </div>
          <p className="font-mono text-xs text-muted-foreground">
            {record.ref} · {t.accountType[record.type]}
          </p>
          <div className="pt-2">
            <p className="text-xs text-muted-foreground">{t.columns.balance}</p>
            <p className="text-2xl font-semibold tabular-nums">
              {formatMoney(record.balance, record.currency, locale)}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {canEdit && (
            <Link
              href={`/banking/${record.id}/edit`}
              className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
            >
              <Pencil />
              {t.actions.edit}
            </Link>
          )}
          {canArchive && record.status === "ACTIVE" && (
            <form action={archiveAccountAction.bind(null, record.id)}>
              <Button type="submit" variant="destructive" size="sm">
                {t.actions.archive}
              </Button>
            </form>
          )}
          {canArchive && record.status === "ARCHIVED" && (
            <form action={restoreAccountAction.bind(null, record.id)}>
              <Button type="submit" variant="outline" size="sm">
                {t.actions.restore}
              </Button>
            </form>
          )}
        </div>
      </div>

      <div>
        <div className="mb-3 flex gap-4 border-b border-foreground/10 text-sm">
          <TabLink id={record.id} tab="transactions" active={tab === "transactions"}>
            {t.tabs.transactions}
          </TabLink>
          <TabLink id={record.id} tab="credit" active={tab === "credit"}>
            {t.tabs.credit}
          </TabLink>
        </div>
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
            columns={transactionColumns({ showAccount: false })}
            rows={rows as TransactionRow[]}
            export={{ resource: "account-transactions", params: { accountId: record.id } }}
            total={total}
            page={listParams.page}
            pageSize={listParams.pageSize}
            sort={listParams.sort}
            searchValue={listParams.q}
            getRowId={(row) => row.id}
          />
        )}
      </div>
    </div>
  );
}

function TabLink({
  id,
  tab,
  active,
  children,
}: {
  id: string;
  tab: string;
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={`/banking/${id}?tab=${tab}`}
      className={cn(
        "-mb-px border-b-2 pb-2 font-medium",
        active
          ? "border-primary text-foreground"
          : "border-transparent text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </Link>
  );
}
