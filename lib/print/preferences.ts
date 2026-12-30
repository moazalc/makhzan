import "server-only";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/lib/generated/prisma/client";
import { getCurrentUser } from "@/lib/rbac/session";
import type { Locale } from "@/lib/i18n/config";
import { getSettings } from "@/modules/settings/service";
import {
  defaultOptions,
  sanitizeOptions,
  type PrintDocType,
  type PrintOptions,
} from "./config";

/**
 * The options a document starts from before anything is chosen on this print:
 * the company's defaults (paper size, the tax column switch) and the reader's
 * own language. The settings read is the cache()d one, so it costs nothing on a
 * page that already asked.
 */
export async function baseOptions(type: PrintDocType, uiLocale: Locale): Promise<PrintOptions> {
  const settings = await getSettings();
  return defaultOptions(type, {
    lang: uiLocale,
    paper: settings.documentPaperSize,
    hidden: settings.showTaxColumn ? [] : ["tax"],
  });
}

/**
 * What the print screen opens with: this user's last choices for this kind of
 * document, laid over the defaults. The "Copy" stamp is never remembered — a
 * reprint stamped by yesterday's choice would be a quiet lie on an original.
 */
export async function rememberedOptions(type: PrintDocType, uiLocale: Locale): Promise<PrintOptions> {
  const base = await baseOptions(type, uiLocale);
  const user = await getCurrentUser();
  if (!user) return base;
  const pref = await prisma.userPreference.findUnique({
    where: { userId: user.id },
    select: { printOptions: true },
  });
  const stored = (pref?.printOptions as Record<string, unknown> | null)?.[type];
  return { ...sanitizeOptions(type, stored, base), copy: false, currency: null };
}

/** Stores this user's choices for one document type, leaving the others alone. */
export async function storeOptions(type: PrintDocType, opts: PrintOptions): Promise<void> {
  const user = await getCurrentUser();
  if (!user) return;
  const pref = await prisma.userPreference.findUnique({
    where: { userId: user.id },
    select: { printOptions: true },
  });
  const all = { ...((pref?.printOptions as Record<string, unknown> | null) ?? {}) };
  const kept: Partial<PrintOptions> = { ...opts };
  delete kept.copy;
  delete kept.currency;
  all[type] = kept;
  const json = all as Prisma.InputJsonValue;
  await prisma.userPreference.upsert({
    where: { userId: user.id },
    update: { printOptions: json },
    create: { userId: user.id, printOptions: json },
  });
}
