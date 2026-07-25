import "server-only";
import {
  listAuditLogs,
  getEntityAudit,
  getAuditActors,
  getAuditActions,
  getAuditEntityTypes,
  type ListAuditParams,
} from "./service";

// Read wrappers for Server Components (architecture §3).

export function getAuditLogs(params: ListAuditParams) {
  return listAuditLogs(params);
}

export function getActivityFor(entityType: string, entityId: string, take?: number) {
  return getEntityAudit(entityType, entityId, take);
}

export function getAuditFilterOptions() {
  return Promise.all([getAuditActions(), getAuditActors(), getAuditEntityTypes()]).then(
    ([actions, actors, entityTypes]) => ({ actions, actors, entityTypes }),
  );
}
