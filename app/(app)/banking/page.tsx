import { getCellContext } from "@/components/data-table/context";
import { MainTotal } from "@/components/ui/money-pair";
import Link from "next/link";
import { ArrowLeftRight, Plus } from "lucide-react";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { parseListParams } from "@/lib/list-params";
import {
  parseFilters,
  selectedValues,
} from "@/components/data-table/parse-filters";
import { DataTable } from "@/components/data-table/data-table";
import { Page, PageHeader } from "@/components/layout/page";
import { SummaryItem, SummaryStrip } from "@/components/layout/detail";
import { buttonVariants } from "@/components/ui/button";
import { formatMoney } from "@/lib/format";
import { fill } from "@/components/dashboard/format";
import {
  getAccountFlows,
  getAccounts,
  getCashFlowMonthToDate,
  getCashPositionByCurrency,
} from "@/modules/banking/queries";
import { ACCOUNT_SORTABLE } from "@/modules/banking/service";
import { accountColumns, type AccountListRow } from "@/modules/banking/columns";
import { accountFilters } from "@/modules/banking/filters";
import type { BankAccountColor, Currency } from "@/lib/generated/prisma/client";
import { can } from "@/lib/rbac/access";
import { getCurrentUser } from "@/lib/rbac/session";
import { cn } from "@/lib/utils";
import { guardPage } from "@/lib/rbac/guard";

// ---------------------------------------------------------------------------
// The accounts list (2026-09-22 redesign). It opens on the cash position —
// what is in hand per currency, and what came in and went out this month —
// and each account says what moved through it this month, when it last moved,
// and whether it has fallen under its alert threshold.
// ---------------------------------------------------------------------------

export default async function BankingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("banking:read");
  const raw = await searchParams;
  const filters = parseFilters(raw, accountFilters);
  const status = filters.status.values[0] === "archived" ? "archived" : "active";

  const params = parseListParams(raw, {
    sortable: ACCOUNT_SORTABLE,
    defaultSort: { field: "createdAt", dir: "desc" },
  });

  const [{ rows, total }, cash, flow] = await Promise.all([
    getAccounts({
      ...params,
      status,
      currency: selectedValues<Currency>(filters.currency),
      color: selectedValues<BankAccountColor>(filters.color),
    }),
    getCashPositionByCurrency(),
    getCashFlowMonthToDate(),
  ]);
  const flows = await getAccountFlows(rows.map((r) => r.id));
  const listRows: AccountListRow[] = rows.map((row) => {
    const f = flows.get(row.id);
    return {
      ...row,
      flow: f && {
        inflow: f.inflow.toString(),
        outflow: f.outflow.toString(),
        inflowMain: f.inflowMain?.toString() ?? null,
        outflowMain: f.outflowMain?.toString() ?? null,
        lastAt: f.lastAt,
      },
    };
  });

  const user = await getCurrentUser();
  const canCreate = can(user, "banking:create");
  const canTransfer = can(user, "banking:transfer");

  const ctx = await getCellContext();
  const { locale } = ctx;
  const t = (await getDictionary(locale)).banking;
  const o = t.overview;
  const heading = status === "archived" ? t.archived : t.all;

  return (
    <Page>
      <PageHeader
        title={heading}
        subtitle={t.subtitle}
        actions={
          <>
            {canTransfer && (
              <Link
                href="/banking/transfers/new"
                className={cn(buttonVariants({ size: "sm", variant: "outline" }))}
              >
                <ArrowLeftRight />
                {o.transfer}
              </Link>
            )}
            {canCreate && (
              <Link href="/banking/new" className={cn(buttonVariants({ size: "sm" }))}>
                <Plus />
                {t.new}
              </Link>
            )}
          </>
        }
      />

      {/* What is in hand as one figure at today's rates, the currencies it is
          held in under it, then the month's flow. */}
      {status === "active" && (
        <SummaryStrip>
          <SummaryItem label={o.cashTotal} value={<MainTotal lines={cash} ctx={ctx} />} />
          <SummaryItem
            label={o.inThisMonth}
            value={formatMoney(flow.inflow, flow.currency, locale)}
            tone="success"
            hint={fill(o.flowHint, { currency: flow.currency })}
          />
          <SummaryItem label={o.outThisMonth} value={formatMoney(flow.outflow, flow.currency, locale)} />
        </SummaryStrip>
      )}

      <DataTable
        columns={accountColumns}
        rows={listRows}
        total={total}
        page={params.page}
        pageSize={params.pageSize}
        sort={params.sort}
        searchValue={params.q}
        getRowId={(row) => row.id}
        getRowHref={(row) => `/banking/${row.id}`}
        filters={accountFilters}
      />
    </Page>
  );
}
