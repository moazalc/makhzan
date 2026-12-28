"use client";

import { useState } from "react";
import { ArrowLeftRight } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { strongerOf } from "@/lib/currencies";

/**
 * The rate box of the rates page. Posts the number exactly as typed (`rate`) and
 * which way round it was asked (`per`), so 7.3 is stored from 7.3 and not from a
 * shortened 0.136986. Opens the way people quote the pair; the arrows turn it.
 */
export function RateInput({
  label,
  currency,
  mainCurrency,
  known,
  error,
}: {
  label: string;
  currency: string;
  mainCurrency: string;
  /** The rate on file, into the main currency; null when there is none yet. */
  known: string | null;
  error?: string;
}) {
  const t = useDict().money.rates;
  const [perMain, setPerMain] = useState(
    known ? Number(known) < 1 : strongerOf(mainCurrency, currency) === mainCurrency,
  );
  const [unit, quoted] = perMain ? [mainCurrency, currency] : [currency, mainCurrency];

  return (
    <Field
      id="rate"
      label={label}
      hint={t.prompt.replace("{quoted}", quoted).replace("{unit}", unit)}
      error={error}
    >
      <div className="flex items-center gap-2">
        <Input id="rate" name="rate" inputMode="decimal" autoComplete="off" dir="ltr" className="tabular-nums" required />
        <bdi dir="ltr" className="shrink-0 text-sm text-muted-foreground">
          {quoted}
        </bdi>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="shrink-0"
          aria-label={t.switchDirection}
          title={t.switchDirection}
          onClick={() => setPerMain(!perMain)}
        >
          <ArrowLeftRight className="size-4" />
        </Button>
      </div>
      <input type="hidden" name="per" value={perMain ? "main" : "currency"} />
    </Field>
  );
}
