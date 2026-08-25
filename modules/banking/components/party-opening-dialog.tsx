"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { CURRENCIES } from "@/lib/currencies";
import { toast } from "@/components/ui/toast";
import { ErrorBanner } from "@/components/ui/error-banner";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { postPartyOpeningAction, type DialogFormState } from "../actions";

/**
 * A party's starting position (رصيد أول المدة).
 *
 * Its own entry point on the third-party page rather than a fifth kind in the
 * account dialog: no cash moves, so it has no business on a bank account screen.
 * One per (party, currency, direction) — enforced by the service against the
 * ledger, not here.
 */
export function PartyOpeningDialog({ partyId }: { partyId: string }) {
  const dict = useDict();
  const t = dict.banking.manual;
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState<DialogFormState, FormData>(
    postPartyOpeningAction,
    {},
  );
  const handled = useRef(false);

  useEffect(() => {
    if (state.ok && !handled.current) {
      handled.current = true;
      setOpen(false);
      toast.success(t.partySuccess);
    }
    if (!state.ok) handled.current = false;
  }, [state.ok, t.partySuccess]);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (dict.banking.errors as Record<string, string>)[code] ?? code;
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" variant="outline" />}>
        <Plus />
        {t.partyTrigger}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.partyTitle}</DialogTitle>
        </DialogHeader>

        <form action={formAction} className="space-y-4">
          <input type="hidden" name="counterpartyId" value={partyId} />
          {err("_form") && <ErrorBanner>{err("_form")}</ErrorBanner>}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="po-amount">{t.amount}</Label>
              <Input
                id="po-amount"
                name="amount"
                type="text"
                inputMode="decimal"
                className="text-end tabular-nums"
                autoComplete="off"
              />
              {err("amount") && <p className="text-sm text-destructive">{err("amount")}</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="po-date">{t.date}</Label>
              <Input id="po-date" name="date" type="date" />
              {err("date") && <p className="text-sm text-destructive">{err("date")}</p>}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="po-currency">{t.currency}</Label>
              <Select id="po-currency" name="currency" defaultValue="LYD">
                {CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code}
                  </option>
                ))}
              </Select>
              {err("currency") && <p className="text-sm text-destructive">{err("currency")}</p>}
            </div>
            <div className="space-y-2">
              {/* An obligation is a POSITION: the amount is a magnitude and this
                  is which way it is owed. Never a sign on the amount. */}
              <Label htmlFor="po-direction">{t.direction}</Label>
              <Select id="po-direction" name="direction" defaultValue="RECEIVABLE">
                <option value="RECEIVABLE">{t.directions.RECEIVABLE}</option>
                <option value="PAYABLE">{t.directions.PAYABLE}</option>
              </Select>
              {err("direction") && <p className="text-sm text-destructive">{err("direction")}</p>}
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="po-note">{t.note}</Label>
            <Textarea id="po-note" name="note" rows={2} />
          </div>

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {dict.common.cancel}
            </DialogClose>
            <Button type="submit" disabled={pending}>
              {t.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
