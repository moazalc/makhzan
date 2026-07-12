// Theme configuration — safe to import from both server and client code.

export const themes = ["light", "dark"] as const;
export type Theme = (typeof themes)[number];

export const defaultTheme: Theme = "light";

/** Cookie that persists the user's chosen theme. */
export const THEME_COOKIE = "makhzan_theme";

export function isTheme(value: string | undefined | null): value is Theme {
  return !!value && (themes as readonly string[]).includes(value);
}
