"use client";

import { useActionState, useState } from "react";
import { usePathname } from "next/navigation";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { RateField } from "@/components/ui/rate-field";
import { recordDailyRatesAction, type MoneyFormState } from "../actions";

// Asks for today's dollar rates, once per page until they are in. Closing only
// hides it for the page you are on: it comes back on the next navigation, so a
// day can't quietly pass without a rate.
export function DailyRatePrompt({
  missing,
  latest,
  baseCurrency,
}: {
  missing: { cash: boolean; bank: boolean };
  /** The latest rate of each type on file, for RateField's deviation hint. */
  latest: { cash: string | null; bank: string | null };
  baseCurrency: string;
}) {
  const dict = useDict();
  const t = dict.money.daily;
  const errors = dict.money.rates.errors as Record<string, string>;
  const pathname = usePathname();
  // Remember WHERE it was closed rather than resetting in an effect: any other
  // path is, by definition, a page it has not been dismissed on.
  const [dismissedOn, setDismissedOn] = useState<string | null>(null);
  const [cash, setCash] = useState("");
  const [bank, setBank] = useState("");
  const [state, formAction, pending] = useActionState<MoneyFormState, FormData>(
    recordDailyRatesAction,
    {},
  );

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    return code ? (errors[code] ?? code) : undefined;
  };
  const formError = err("_form");

  return (
    <Dialog
      open={dismissedOn !== pathname}
      onOpenChange={(next) => {
        if (!next) setDismissedOn(pathname);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
        </DialogHeader>
        <form action={formAction} className="space-y-4">
          <p className="text-sm text-muted-foreground">{t.intro}</p>
          {formError && <ErrorBanner>{formError}</ErrorBanner>}
          {missing.cash && (
            <div className="space-y-1">
              <p className="text-sm font-medium">{t.cash}</p>
              <RateField
                id="daily-cash"
                name="cash"
                from="USD"
                to={baseCurrency}
                amount="1"
                dailyRate={latest.cash}
                value={cash}
                onValueChange={setCash}
                error={err("cash")}
              />
            </div>
          )}
          {missing.bank && (
            <div className="space-y-1">
              <p className="text-sm font-medium">{t.bank}</p>
              <RateField
                id="daily-bank"
                name="bank"
                from="USD"
                to={baseCurrency}
                amount="1"
                dailyRate={latest.bank}
                value={bank}
                onValueChange={setBank}
                error={err("bank")}
              />
            </div>
          )}
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {t.later}
            </DialogClose>
            <Button type="submit" disabled={pending}>
              {pending ? t.saving : t.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
