import "server-only";
import {
  listThirdParties,
  getThirdParty,
  getThirdPartyStats,
  getRecentThirdParties,
  type ListThirdPartiesParams,
} from "./service";
import {
  getPartyStatement,
  getStatementForPrint,
  type PartyStatementParams,
} from "./statement";

// Read functions for Server Components. Thin wrappers over the service so pages
// never touch the data layer directly (architecture §3).

export function getThirdParties(params: ListThirdPartiesParams) {
  return listThirdParties(params);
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

export function getPrintableStatement(params: PartyStatementParams) {
  return getStatementForPrint(params);
}
