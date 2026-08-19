import type { Locale } from "@/lib/i18n/config";

/**
 * The company's name in each locale. `name` is the required one; `nameAr` is
 * the optional Arabic form (prisma/schema/organization.prisma).
 */
export type OrgNames = { name?: string | null; nameAr?: string | null };

/**
 * The one place the bilingual name is resolved — the shell, the letterhead and
 * every future caller share it, so "which name does an Arabic invoice show"
 * has exactly one answer.
 *
 * Falling back to `name` rather than to a dash is deliberate: a company that
 * trades under one name in both scripts leaves `nameAr` empty, and printing
 * their Latin name on an Arabic invoice is correct, not a gap.
 */
export function orgName(org: OrgNames | null | undefined, locale: Locale): string | null {
  if (!org) return null;
  const arabic = locale === "ar" ? org.nameAr?.trim() : null;
  return arabic || org.name?.trim() || null;
}
