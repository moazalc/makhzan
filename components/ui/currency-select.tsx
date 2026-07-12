"use client";

import { useI18n } from "@/components/providers/i18n-provider";
import { Select } from "@/components/ui/select";
import { CURRENCIES } from "@/lib/currencies";

// Currency dropdown backed by the shared CURRENCIES list. Native <select> so it
// submits with FormData like our other enum selects. `allowEmpty` renders a
// blank first option (for optional fields like a third party's currency).
export function CurrencySelect({
  allowEmpty = false,
  ...props
}: React.ComponentProps<typeof Select> & { allowEmpty?: boolean }) {
  const { locale } = useI18n();
  return (
    <Select {...props}>
      {allowEmpty && <option value="">—</option>}
      {CURRENCIES.map((c) => (
        <option key={c.code} value={c.code}>
          {c.code} — {locale === "ar" ? c.nameAr : c.nameEn}
        </option>
      ))}
    </Select>
  );
}
