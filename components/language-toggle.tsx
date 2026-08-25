"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Languages } from "lucide-react";
import { Button } from "@/components/ui/button";
import { setLocale } from "@/lib/i18n/actions";
import { localeLabels, localeShortLabels } from "@/lib/i18n/config";
import { useI18n } from "@/components/providers/i18n-provider";

/**
 * Toggles between the two supported locales (en <-> ar).
 *
 * The button shows the language you are READING, not the one you would switch
 * to — the previous version showed the target, which reads as a label of the
 * current state and had people switching away from the language they wanted.
 * The action it performs is carried by the tooltip and the accessible name
 * instead, so nothing is lost for a screen reader.
 */
export function LanguageToggle() {
  const { locale, dict } = useI18n();
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const next = locale === "en" ? "ar" : "en";
  const action = dict.common.switchLanguage.replace(
    "{language}",
    localeLabels[next],
  );

  function switchLocale() {
    startTransition(async () => {
      await setLocale(next);
      router.refresh();
    });
  }

  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={pending}
      onClick={switchLocale}
      title={action}
    >
      <Languages className="size-4" />
      {localeShortLabels[locale]}
      {/* Appended rather than set as an `aria-label`: an aria-label would
          REPLACE the visible "EN" in the accessible name, and a name that
          doesn't contain the visible label breaks voice control (WCAG 2.5.3).
          This way the button announces "EN, switch to العربية". */}
      <span className="sr-only">{action}</span>
    </Button>
  );
}
