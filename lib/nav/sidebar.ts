import { cookies } from "next/headers";
import {
  defaultSidebarState,
  isSidebarState,
  SIDEBAR_COOKIE,
  type SidebarState,
} from "./config";

/**
 * Resolve the sidebar's collapsed state for the current request. Server-only.
 *
 * Read on the server so the shell renders at the right width on the first
 * paint — a localStorage read in an effect would flash the wrong layout on
 * every navigation. Unlike the theme this has no DB-backed preference behind
 * it: it is a per-device viewport choice, not an account setting.
 */
export async function getSidebarState(): Promise<SidebarState> {
  const store = await cookies();
  const value = store.get(SIDEBAR_COOKIE)?.value;
  return isSidebarState(value) ? value : defaultSidebarState;
}
