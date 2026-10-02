import "server-only";
import type { Locale } from "./config";
import type { Dictionary } from "./dictionaries/en";
import { applyCatalogProfile } from "@/lib/catalog-profile";
import { catalogProfile } from "@/lib/preferences";

// Dictionaries are lazily imported so only the active locale's strings are
// loaded on the server for a given request.
const dictionaries: Record<Locale, () => Promise<Dictionary>> = {
  en: () => import("./dictionaries/en").then((m) => m.default),
  ar: () => import("./dictionaries/ar").then((m) => m.default),
};

/**
 * The strings for `locale`, as this install reads them: a GENERAL catalogue
 * profile relabels the car-parts product fields (lib/catalog-profile.ts).
 */
export async function getDictionary(locale: Locale): Promise<Dictionary> {
  const [dict, profile] = await Promise.all([dictionaries[locale](), catalogProfile()]);
  return applyCatalogProfile(dict, locale, profile);
}

export type { Dictionary };
