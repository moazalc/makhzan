import "server-only";
import type { Currency, JournalKind } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { CURRENCIES } from "@/lib/currencies";
import type { ListParams } from "@/lib/list-params";
import { dateBounds, parseFilters, selectedValues } from "@/components/data-table/parse-filters";
import type { FilterDef } from "@/components/data-table/filter-types";
import { getSettings } from "@/modules/settings/service";
import { journalFilters, ledgerFilters } from "./filters";
import { getLedger, ledgerParties, ledgerViewRows, listAccountBalances, type AccountSummary, type Ledger, type LedgerViewRow } from "./ledger";
import { parseMonthRange, type MonthRange } from "./period";
import { getTrialBalance, type TrialBalance } from "./trial-balance";
import { journalFacets, listEntries, type EntryRow } from "./queries";

// ---------------------------------------------------------------------------
// URL → query for each books list. The page and its export both call these, so
// "export what I'm looking at" holds by construction (export layer rule).
// ---------------------------------------------------------------------------

type Raw = Record<string, string | string[] | undefined>;

export async function monthRangeOf(raw: Raw): Promise<MonthRange> {
  const { timezone, fiscalYearStartMonth } = await getSettings();
  return parseMonthRange(raw, new Date(), timezone, fiscalYearStartMonth);
}

export async function loadJournal(raw: Raw, params: ListParams): Promise<{ filters: FilterDef[]; rows: EntryRow[]; total: number }> {
  const filters = journalFilters(await journalFacets());
  const f = parseFilters(raw, filters);
  const { from, to } = dateBounds(f.date);
  const { rows, total } = await listEntries({
    ...params,
    dateFrom: from,
    dateTo: to,
    kinds: selectedValues<JournalKind>(f.kind),
    sources: selectedValues(f.source),
    accountId: f.account.values[0],
    partyId: f.party.values[0],
  });
  return { filters, rows, total };
}

export type LoadedLedger = {
  filters: FilterDef[];
  range: MonthRange;
  ledger: Ledger;
  rows: LedgerViewRow[];
  /** Lines only: the opening row rides on page one on top of a full page, so pages and export chunks stay aligned. */
  total: number;
  heldCurrency: Currency | null;
  partyId?: string;
  currency?: Currency;
};

export async function loadLedger(accountId: string, raw: Raw, page: { page: number; pageSize: number }): Promise<LoadedLedger | null> {
  const filters = ledgerFilters({ parties: await ledgerParties(accountId) });
  const f = parseFilters(raw, filters);
  const range = await monthRangeOf(raw);
  const partyId = f.party.values[0];
  const currency = f.currency.values[0] as Currency | undefined;
  const ledger = await getLedger({ accountId, range, partyId, currency }, page, (await monthRangeOf({})).from);
  if (!ledger) return null;
  const heldCurrency = currency ?? ledger.account.currency;
  return {
    filters,
    range,
    ledger,
    rows: ledgerViewRows(ledger, page.page, heldCurrency),
    total: ledger.total,
    heldCurrency,
    partyId,
    currency,
  };
}

export async function loadTrialBalance(raw: Raw): Promise<TrialBalance> {
  return getTrialBalance(await monthRangeOf(raw));
}

/** The currency the ledger's held running balance is shown in: the currency filter, else the account's own. */
export async function ledgerHeldCurrency(raw: Raw): Promise<Currency | null> {
  const picked = typeof raw.currency === "string" ? raw.currency : undefined;
  if (picked && CURRENCIES.some((c) => c.code === picked)) return picked as Currency;
  const accountId = typeof raw.accountId === "string" ? raw.accountId : undefined;
  if (!accountId) return null;
  const acc = await prisma.ledgerAccount.findUnique({ where: { id: accountId }, select: { currency: true } });
  return acc?.currency ?? null;
}

/** The chart of accounts with balances; income and expense accounts for the current fiscal year. */
export async function loadAccountBalances(): Promise<AccountSummary[]> {
  return listAccountBalances((await monthRangeOf({})).from);
}
