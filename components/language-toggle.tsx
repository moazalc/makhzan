"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { setLocale } from "@/lib/i18n/actions";
import { localeLabels } from "@/lib/i18n/config";
import { useI18n } from "@/components/providers/i18n-provider";

/** Toggles between the two supported locales (en <-> ar). */
export function LanguageToggle() {
  const { locale } = useI18n();
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const next = locale === "en" ? "ar" : "en";

  function switchLocale() {
    startTransition(async () => {
      await setLocale(next);
      router.refresh();
    });
  }

  return (
    <Button
      variant="outline"
      size="sm"
      disabled={pending}
      onClick={switchLocale}
    >
      {localeLabels[next]}
    </Button>
  );
}
