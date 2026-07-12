"use server";

import { cookies } from "next/headers";
import { isTheme, THEME_COOKIE, type Theme } from "./config";

/** Persist the chosen theme in a cookie. Callers should refresh afterwards. */
export async function setTheme(theme: Theme) {
  if (!isTheme(theme)) return;

  const store = await cookies();
  store.set(THEME_COOKIE, theme, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365, // 1 year
    sameSite: "lax",
  });
}
