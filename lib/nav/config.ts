// Sidebar persistence — safe to import from both server and client code.
// Mirrors lib/theme/config.ts.

export const sidebarStates = ["expanded", "collapsed"] as const;
export type SidebarState = (typeof sidebarStates)[number];

export const defaultSidebarState: SidebarState = "expanded";

/** Cookie that persists whether the contextual sidebar is showing. */
export const SIDEBAR_COOKIE = "makhzan_sidebar";

export function isSidebarState(
  value: string | undefined | null,
): value is SidebarState {
  return !!value && (sidebarStates as readonly string[]).includes(value);
}
