"use server";

import { isPrintDocType, sanitizeOptions, defaultOptions } from "./config";
import { storeOptions } from "./preferences";

/**
 * Remembers the print screen's choices when somebody prints or downloads.
 * Everything arriving here is re-sanitised: it came from the browser.
 */
export async function savePrintOptions(type: string, raw: unknown): Promise<void> {
  if (!isPrintDocType(type)) return;
  const base = defaultOptions(type, { lang: "ar" });
  await storeOptions(type, sanitizeOptions(type, raw, base));
}
