import "server-only";
import { listRoles, getRole } from "./service";
import { listUsers, listAssignableRoles, getUser } from "./users-service";
import type { ListParams } from "@/lib/list-params";

// Read wrappers for Server Components — pages never touch the data layer
// directly (architecture §3).

export function getRoles(params: ListParams) {
  return listRoles(params);
}

export function getRoleById(id: string) {
  return getRole(id);
}

export function getUsers(params: ListParams) {
  return listUsers(params);
}

export function getAssignableRoles() {
  return listAssignableRoles();
}

export function getUserById(id: string) {
  return getUser(id);
}
