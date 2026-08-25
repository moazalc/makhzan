"use client";

import { useI18n } from "@/components/providers/i18n-provider";
import { orgName } from "@/lib/org-name";
import { BrandMark, type LoginBrand } from "./brand-mark";

/**
 * The panel beside the sign-in form. Desktop only — below `lg` the form takes
 * the whole screen and a compact version of this brand block sits above it.
 *
 * Built entirely from theme tokens rather than an image: it has to hold up in
 * light and dark, in both scripts, and on an instance whose only uploaded asset
 * is a logo. A stock photograph would satisfy none of those.
 *
 * `year` is passed in from the server rather than read from `new Date()` here,
 * so the copyright cannot differ between the server render and the client one.
 */
export function LoginHero({ brand, year }: { brand: LoginBrand; year: number }) {
  const { locale, dict } = useI18n();
  const t = dict.login;
  const name = orgName(brand, locale) ?? dict.common.appName;

  return (
    <aside className="relative hidden w-[44%] max-w-xl shrink-0 flex-col justify-between overflow-hidden bg-primary p-12 text-primary-foreground lg:flex">
      {/* Two washes, both drawn in `currentColor` — the panel's own foreground.
          That is what makes them survive the theme flip: in light mode
          `--primary` is a deep teal under near-white text and these read as
          highlights, in dark mode the pair inverts and they read as shade.
          Hardcoded white/black here looked right in one theme and muddied the
          copyright's contrast in the other. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-[0.12]"
        style={{
          backgroundImage:
            "linear-gradient(to right, currentColor 1px, transparent 1px), linear-gradient(to bottom, currentColor 1px, transparent 1px)",
          backgroundSize: "34px 34px",
        }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-[0.10] bg-[radial-gradient(120%_90%_at_15%_0%,currentColor,transparent_62%)]"
      />

      <div className="relative">
        <BrandMark brand={brand} size="lg" onPrimary />
      </div>

      <div className="relative space-y-3">
        <h1 className="text-4xl font-semibold tracking-tight">{name}</h1>
        <p className="max-w-sm text-lg text-primary-foreground/75">{t.tagline}</p>
      </div>

      <div className="relative space-y-1 text-sm text-primary-foreground/70">
        {/* Only when the company's own mark is showing — otherwise the panel is
            already Makhzan's and the line would be talking about itself. */}
        {brand?.logoPath && <p>{t.poweredBy}</p>}
        <p>{t.copyright.replace("{year}", String(year))}</p>
      </div>
    </aside>
  );
}
