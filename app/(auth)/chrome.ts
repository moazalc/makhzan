import "server-only";
import { getTheme } from "@/lib/theme/theme";
import { getBrandingPaths, getOrganizationName } from "@/modules/organization/service";
import { getSettings } from "@/modules/settings/service";
import type { LoginBrand } from "./brand-mark";
import type { Theme } from "@/lib/theme/config";

/**
 * What every page in this group needs before anything paints: the brand, the
 * theme and — since §7.1 — whether self-service password reset is reachable at
 * all on this install.
 *
 * Everything read here is read WITHOUT a session, which is the whole point of
 * these pages — see app/api/public/branding/logo/route.ts for why that is safe
 * and what it deliberately exposes.
 */
export type AuthChrome = {
  theme: Theme;
  brand: LoginBrand;
  year: number;
  /** Whether mail is switched on, i.e. whether a reset link would actually arrive. */
  mailEnabled: boolean;
};

export async function loadAuthChrome(): Promise<AuthChrome> {
  const [theme, branding, org, settings] = await Promise.all([
    getTheme(),
    getBrandingPaths(),
    getOrganizationName(),
    getSettings(),
  ]);

  // The same switch the authenticated shell applies (app/(app)/layout.tsx):
  // off means these pages wear Makhzan's own identity even though a logo has
  // been uploaded. Both names ride along so the panel changes script with the
  // language toggle.
  const brand = settings.useCompanyBranding
    ? { logoPath: branding.logo, name: org.name, nameAr: org.nameAr }
    : null;

  return { theme, brand, year: new Date().getFullYear(), mailEnabled: settings.mailEnabled };
}
