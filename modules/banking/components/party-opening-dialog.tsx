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
 *
 * The form lives in a child keyed by `runId`, which increments every time the
 * dialog opens. `useActionState` keeps its state for as long as its component is
 * mounted, and this dialog's wrapper never unmounts — so without the remount the
 * previous attempt leaks into the next one: a stale error banner appears the
 * moment you reopen, and worse, two consecutive SUCCESSES leave `state.ok` at
 * `true` throughout, so the effect below never re-fires and the second one
 * neither toasts nor closes.
 */
export function PartyOpeningDialog({ partyId }: { partyId: string }) {
  const t = useDict().banking.manual;
  const [open, setOpen] = useState(false);
  const [runId, setRunId] = useState(0);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setRunId((n) => n + 1);
      }}
    >
      <DialogTrigger render={<Button size="sm" variant="outline" />}>
        <Plus />
        {t.partyTrigger}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.partyTitle}</DialogTitle>
        </DialogHeader>
        <PartyOpeningForm key={runId} partyId={partyId} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function PartyOpeningForm({
  partyId,
  onDone,
}: {
  partyId: string;
  onDone: () => void;
}) {
  const dict = useDict();
  const t = dict.banking.manual;
  const today = new Date().toISOString().slice(0, 10);
  const [state, formAction, pending] = useActionState<DialogFormState, FormData>(
    postPartyOpeningAction,
    {},
  );
  const handled = useRef(false);

  useEffect(() => {
    if (state.ok && !handled.current) {
      handled.current = true;
      onDone();
      toast.success(t.partySuccess);
    }
  }, [state.ok, t.partySuccess, onDone]);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (dict.banking.errors as Record<string, string>)[code] ?? code;
  };

  return (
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
          {/* An opening balance is where things stood BEFORE the records
              begin, so the picker does not offer a future date. The service
              refuses one too. */}
          <Input id="po-date" name="date" type="date" max={today} />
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

      {/* The rule, stated before it is broken: one opening per party per
          currency per direction. Without this the OPENING_EXISTS error reads
          like a malfunction rather than a rule. */}
      <p className="text-sm text-muted-foreground">{t.partyOnce}</p>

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
  );
}
