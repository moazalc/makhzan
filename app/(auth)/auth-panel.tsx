"use client";

import { useI18n } from "@/components/providers/i18n-provider";
import { LanguageToggle } from "@/components/language-toggle";
import { ThemeToggle } from "@/components/theme-toggle";
import { orgName } from "@/lib/org-name";
import type { Theme } from "@/lib/theme/config";
import { BrandMark, type LoginBrand } from "./brand-mark";

/**
 * The column beside the hero: toggles at the top, one centred card, the
 * copyright on small screens where the hero is hidden.
 *
 * Extracted when password reset arrived (spec §7.1) and this stopped being the
 * sign-in page's private layout — three pages now share it, and the language
 * toggle in particular has to be on every one of them. Somebody who cannot read
 * the reset form cannot reset their password.
 */
export function AuthPanel({
  theme,
  brand,
  year,
  children,
}: {
  theme: Theme;
  brand: LoginBrand;
  year: number;
  children: React.ReactNode;
}) {
  const { locale, dict } = useI18n();

  return (
    <div className="flex flex-1 flex-col px-6 py-6 sm:px-10">
      <div className="flex items-center justify-end gap-2">
        <ThemeToggle theme={theme} />
        <LanguageToggle />
      </div>

      <div className="flex flex-1 items-center justify-center py-8">
        <div className="w-full max-w-sm space-y-8">
          {/* The hero carries the brand from `lg` up; below that it is hidden,
              so it reappears here rather than leaving the phone screen bare. */}
          <div className="flex items-center gap-3 lg:hidden">
            <BrandMark brand={brand} size="sm" />
            <span className="text-xl font-semibold tracking-tight">
              {orgName(brand, locale) ?? dict.common.appName}
            </span>
          </div>

          {children}
        </div>
      </div>

      {/* The hero owns this from `lg` up. */}
      <p className="text-center text-xs text-muted-foreground lg:hidden">
        {dict.login.copyright.replace("{year}", String(year))}
      </p>
    </div>
  );
}

/** The heading pair every auth form opens with. */
export function AuthHeading({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="space-y-1.5">
      <h2 className="text-2xl font-semibold tracking-tight">{title}</h2>
      <p className="text-sm text-muted-foreground">{subtitle}</p>
    </div>
  );
}

/** A failure the user needs to read before trying again. */
export function AuthError({ message }: { message: string }) {
  return (
    <p
      role="alert"
      className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
    >
      {message}
    </p>
  );
}
