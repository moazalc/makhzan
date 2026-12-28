"use client";

import { useCurrencies, useI18n } from "@/components/providers/i18n-provider";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { getCurrency } from "@/lib/currencies";

type Props = React.ComponentProps<typeof Select> & {
  allowEmpty?: boolean;
  /** Codes alone, for a narrow box. */
  short?: boolean;
};

/** The company's currencies, and the record's own when it has since been turned off. */
function useChoices(current: Props["value"]) {
  const codes: string[] = useCurrencies();
  return current && !codes.includes(String(current)) ? [...codes, String(current)] : codes;
}

// Currency dropdown over the currencies the company uses. Native <select> so it
// submits with FormData like our other enum selects. `allowEmpty` renders a
// blank first option (for optional fields like a third party's currency).
export function CurrencySelect({ allowEmpty = false, short = false, ...props }: Props) {
  const { locale } = useI18n();
  const choices = useChoices(props.value ?? props.defaultValue).map(getCurrency);
  return (
    <Select {...props}>
      {allowEmpty && <option value="">—</option>}
      {choices.map((c) => (
        <option key={c.code} value={c.code}>
          {short ? c.code : `${c.code} — ${locale === "ar" ? c.nameAr : c.nameEn}`}
        </option>
      ))}
    </Select>
  );
}

/**
 * A labelled currency box, or nothing to look at when the company has only one
 * currency: there is no choice to make, and the form still posts it.
 */
export function CurrencyField({
  label,
  hint,
  error,
  className,
  ...select
}: Props & { label: string; hint?: string; error?: string }) {
  const current = select.value ?? select.defaultValue ?? "";
  if (useChoices(current).length < 2) {
    return select.name ? <input type="hidden" name={select.name} value={String(current)} /> : null;
  }
  return (
    <Field id={select.id} label={label} hint={hint} error={error} className={className}>
      <CurrencySelect {...select} />
    </Field>
  );
}
