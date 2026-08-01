"use client";

import { createContext, useCallback, useContext, useState } from "react";
import { SIDEBAR_COOKIE, type SidebarState } from "@/lib/nav/config";

type NavState = {
  /** Desktop: the contextual sidebar is hidden to give the page full width. */
  collapsed: boolean;
  toggleCollapsed: () => void;
  /** Small screens: the sidebar is a drawer over the content. */
  mobileOpen: boolean;
  setMobileOpen: (open: boolean) => void;
};

const NavContext = createContext<NavState | null>(null);

/**
 * Shared open/collapsed state for the shell, because the control lives in the
 * topbar and the thing it controls is the sidebar — two siblings that would
 * otherwise have no way to talk.
 */
export function NavProvider({
  initialState,
  children,
}: {
  initialState: SidebarState;
  children: React.ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(initialState === "collapsed");
  const [mobileOpen, setMobileOpen] = useState(false);

  const toggleCollapsed = useCallback(() => {
    setCollapsed((prev) => {
      const next = prev ? "expanded" : "collapsed";
      // Written straight to the cookie rather than through a server action: the
      // sidebar must move on the same frame as the click, and nothing on the
      // server needs to re-render for it. The cookie only seeds the next SSR.
      document.cookie = `${SIDEBAR_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
      return !prev;
    });
  }, []);

  return (
    <NavContext.Provider
      value={{ collapsed, toggleCollapsed, mobileOpen, setMobileOpen }}
    >
      {children}
    </NavContext.Provider>
  );
}

export function useNav(): NavState {
  const value = useContext(NavContext);
  if (!value) throw new Error("useNav must be used within <NavProvider>");
  return value;
}
