import { getTheme } from "@/lib/theme/theme";
import {
  getBrandingPaths,
  getOrganizationName,
} from "@/modules/organization/service";
import { getSettings } from "@/modules/settings/service";
import { LoginHero } from "./hero";
import { LoginForm } from "./login-form";

// The sign-in page. A server component so the brand and the theme are decided
// before anything paints: the hero is company-coloured on the first frame
// rather than after a client fetch, and the theme toggle starts from the same
// cookie the <html> class was written from.
//
// Everything read here is read WITHOUT a session, which is the whole point of
// the page — see app/api/public/branding/logo/route.ts for why that is safe
// and what it deliberately exposes.
export default async function LoginPage() {
  const [theme, branding, org, settings] = await Promise.all([
    getTheme(),
    getBrandingPaths(),
    getOrganizationName(),
    getSettings(),
  ]);

  // The same switch the authenticated shell applies (app/(app)/layout.tsx):
  // off means this page wears Makhzan's own identity even though a logo has
  // been uploaded. Both names ride along so the panel changes script with the
  // language toggle.
  const brand = settings.useCompanyBranding
    ? { logoPath: branding.logo, name: org.name, nameAr: org.nameAr }
    : null;

  const year = new Date().getFullYear();

  return (
    <div className="flex min-h-0 flex-1">
      <LoginHero brand={brand} year={year} />
      <LoginForm theme={theme} brand={brand} year={year} />
    </div>
  );
}
