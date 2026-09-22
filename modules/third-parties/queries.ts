import "server-only";
import {
  listThirdParties,
  getThirdParty,
  getThirdPartyStats,
  getRecentThirdParties,
  countThirdPartyViews,
  listPartyFigures,
  type ListThirdPartiesParams,
} from "./service";
import {
  getPartyStatement,
  getPartyPositions,
  getStatementForPrint,
  type PartyStatementParams,
} from "./statement";
import { getPartyDiscounts, type PartyDiscountsParams } from "./discounts";

// Read functions for Server Components. Thin wrappers over the service so pages
// never touch the data layer directly (architecture §3).

export function getThirdParties(params: ListThirdPartiesParams) {
  return listThirdParties(params);
}

/** Counts beside the address book's chips. */
export function getThirdPartyViewCounts(params: Pick<ListThirdPartiesParams, "type" | "status">) {
  return countThirdPartyViews(params);
}

/** Balances, late invoices and last invoice for the rows on screen. */
export function getPartyFigures(ids: string[], access: { balances: boolean; invoices: boolean }) {
  return listPartyFigures(ids, access);
}

export function getThirdPartyById(id: string) {
  return getThirdParty(id);
}

export function getThirdPartySummary() {
  return getThirdPartyStats();
}

export function getRecentThirdPartyRecords(take?: number) {
  return getRecentThirdParties(take);
}

export function getStatement(params: PartyStatementParams) {
  return getPartyStatement(params);
}

export function getPartyBalanceSummary(partyId: string) {
  return getPartyPositions(partyId);
}

export function getDiscounts(params: PartyDiscountsParams) {
  return getPartyDiscounts(params);
}

export function getPrintableStatement(params: PartyStatementParams) {
  return getStatementForPrint(params);
}
