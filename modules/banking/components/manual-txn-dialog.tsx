"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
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
import {
  getSettleableAction,
  postManualTransactionAction,
  type ManualFormState,
} from "../actions";
import { PartySelect, type PartyOption } from "./party-select";

type Kind = "OPENING" | "RECEIVE" | "PAY" | "ADJUSTMENT";
export type CounterpartyOption = PartyOption;

type Settleable = Awaited<ReturnType<typeof getSettleableAction>>;

/**
 * What this party's debt allows, stated before the amount is typed.
 *
 * Three distinct things it can say, and the distinction is the point: nothing
 * outstanding at all (the commonest case, and nothing to do with invoices),
 * partly locked behind open invoices, or fully available.
 */
function SettleableHint({ data }: { data: NonNullable<Settleable> }) {
  const t = useDict().banking.manual;
  const outstanding = Number(data.outstanding);
  const settleable = Number(data.settleable);

  if (outstanding <= 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {t.settleableNone.replace("{currency}", data.currency)}
      </p>
    );
  }

  if (settleable < outstanding) {
    return (
      <p className="text-sm text-muted-foreground">
        {t.settleableBlocked
          .replace("{outstanding}", `${data.outstanding} ${data.currency}`)
          .replace("{amount}", `${data.settleable} ${data.currency}`)}{" "}
        {data.invoices.map((invoice, i) => (
          <span key={invoice.id}>
            {i > 0 && "، "}
            <Link href={`/invoices/${invoice.id}`} className="font-mono underline">
              {invoice.label}
            </Link>
          </span>
        ))}
      </p>
    );
  }

  return (
    <p className="text-sm text-muted-foreground">
      {t.settleableHint.replace("{amount}", `${data.settleable} ${data.currency}`)}
    </p>
  );
}

/**
 * One "Add transaction" action on the account page.
 *
 * The first field is a REQUIRED discriminator and the rest of the form follows
 * from it — a manual row must declare what kind of thing it is rather than
 * arriving as a free-form amount. The kinds offered depend on the two
 * permissions, so an operator with banking:manual-entry alone never sees the
 * adjustment option.
 */
export function ManualTxnDialog({
  accountId,
  counterparties,
  canManualEntry,
  canAdjust,
}: {
  accountId: string;
  counterparties: CounterpartyOption[];
  canManualEntry: boolean;
  canAdjust: boolean;
}) {
  const t = useDict().banking.manual;
  const [open, setOpen] = useState(false);
  // Remounts the form on every open. `useActionState` holds its state as long as
  // its component is mounted, and this wrapper never unmounts — so without the
  // key the previous attempt leaks into the next: a stale error banner on
  // reopen, and two consecutive successes leaving `state.ok` at `true` so the
  // second neither toasts nor closes.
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
        {t.trigger}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
        </DialogHeader>
        <ManualTxnForm
          key={runId}
          accountId={accountId}
          counterparties={counterparties}
          canManualEntry={canManualEntry}
          canAdjust={canAdjust}
          onDone={() => setOpen(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

function ManualTxnForm({
  accountId,
  counterparties,
  canManualEntry,
  canAdjust,
  onDone,
}: {
  accountId: string;
  counterparties: CounterpartyOption[];
  canManualEntry: boolean;
  canAdjust: boolean;
  onDone: () => void;
}) {
  const dict = useDict();
  const t = dict.banking.manual;
  const today = new Date().toISOString().slice(0, 10);
  // Adjustment when the viewer may post one, because it is the kind that gets
  // reached for over and over — a starting balance is posted once per account
  // and never again. Falls back to OPENING for someone holding only
  // banking:manual-entry, who is never offered ADJUSTMENT at all; the dialog
  // itself only renders when at least one of the two permissions is held, so
  // this always names a kind that is actually in `kinds` below.
  const [kind, setKind] = useState<Kind>(canAdjust ? "ADJUSTMENT" : "OPENING");
  const [partyId, setPartyId] = useState("");
  // Cached WITH the inputs it was fetched for, so a stale answer is discarded by
  // comparison rather than by clearing state inside an effect.
  const [fetched, setFetched] = useState<{ key: string; data: Settleable } | null>(null);
  const [state, formAction, pending] = useActionState<ManualFormState, FormData>(
    postManualTransactionAction,
    {},
  );
  const handled = useRef(false);

  useEffect(() => {
    if (state.ok && !handled.current) {
      handled.current = true;
      onDone();
      toast.success(t.success);
    }
  }, [state.ok, t.success, onDone]);

  const settleKind = kind === "RECEIVE" || kind === "PAY" ? kind : null;
  const settleKey = settleKind && partyId ? `${accountId}|${partyId}|${settleKind}` : null;

  // How much of this party's debt can actually be settled by hand, shown BEFORE
  // the amount is typed. A manual receipt/payment settles existing debt, so the
  // commonest outcome — a party who owes nothing in this account's currency —
  // is otherwise only discoverable by submitting and being refused.
  useEffect(() => {
    if (!settleKey || !settleKind) return;
    let stale = false;
    void getSettleableAction({ accountId, counterpartyId: partyId, kind: settleKind }).then(
      (data) => {
        if (!stale) setFetched({ key: settleKey, data });
      },
    );
    return () => {
      stale = true;
    };
  }, [settleKey, settleKind, accountId, partyId]);

  // Only the answer that belongs to the current selection is shown.
  const settleable = fetched && fetched.key === settleKey ? fetched.data : null;

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (dict.banking.errors as Record<string, string>)[code] ?? code;
  };

  // Ordered to match the default above: the kind the form opens on is also the
  // one at the top of the list, so the select never reads as though it has
  // scrolled past something.
  const kinds: Kind[] = [
    ...(canAdjust ? (["ADJUSTMENT"] as Kind[]) : []),
    ...(canManualEntry ? (["OPENING", "RECEIVE", "PAY"] as Kind[]) : []),
  ];
  const signed = kind === "OPENING" || kind === "ADJUSTMENT";
  const needsParty = kind === "RECEIVE" || kind === "PAY";

  return (
    <form action={formAction} className="space-y-4">
          <input type="hidden" name="accountId" value={accountId} />
          {err("_form") && (
            <ErrorBanner>
              {err("_form")}
              {/* §4.4: name what is holding the debt, with links, so the user
                  can go and record the payment where it will actually close an
                  invoice. */}
              {state.blockedBy && state.blockedBy.length > 0 && (
                <span className="mt-1 block">
                  {state.blockedBy.map((invoice, i) => (
                    <span key={invoice.id}>
                      {i > 0 && "، "}
                      <Link href={`/invoices/${invoice.id}`} className="font-mono underline">
                        {invoice.label}
                      </Link>
                    </span>
                  ))}
                </span>
              )}
            </ErrorBanner>
          )}

          <div className="space-y-2">
            <Label htmlFor="man-kind">{t.kind}</Label>
            <Select
              id="man-kind"
              name="kind"
              value={kind}
              onChange={(e) => setKind(e.target.value as Kind)}
            >
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {t.kinds[k]}
                </option>
              ))}
            </Select>
            {err("kind") && <p className="text-sm text-destructive">{err("kind")}</p>}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="man-amount">{t.amount}</Label>
              <Input
                id="man-amount"
                name="amount"
                type="text"
                inputMode="decimal"
                className="text-end tabular-nums"
                autoComplete="off"
              />
              {err("amount") && <p className="text-sm text-destructive">{err("amount")}</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="man-date">{t.date}</Label>
              {/* Every kind records something that already happened, so the
                  picker never offers a future date. The service refuses one. */}
              <Input id="man-date" name="date" type="date" max={today} />
              {err("date") && <p className="text-sm text-destructive">{err("date")}</p>}
            </div>
          </div>

          {/* A starting balance and an adjustment can go either way; a receipt
              and a payment already state their direction by being one. */}
          {signed && (
            <div className="space-y-2">
              <Label htmlFor="man-sign">{t.sign}</Label>
              <Select id="man-sign" name="sign" defaultValue="in">
                <option value="in">{t.signIn}</option>
                <option value="out">{t.signOut}</option>
              </Select>
              {err("sign") && <p className="text-sm text-destructive">{err("sign")}</p>}
            </div>
          )}

          {needsParty && (
            <div className="space-y-2">
              <Label htmlFor="man-party">{t.counterparty}</Label>
              {/* The picker is controlled and submits nothing; this carries the
                  id into FormData. */}
              <input type="hidden" name="counterpartyId" value={partyId} />
              <PartySelect
                id="man-party"
                value={partyId}
                onChange={setPartyId}
                options={counterparties}
              />
              {err("counterpartyId") && (
                <p className="text-sm text-destructive">{err("counterpartyId")}</p>
              )}
              {settleable && <SettleableHint data={settleable} />}
            </div>
          )}

          {kind === "ADJUSTMENT" && (
            <div className="space-y-2">
              <Label htmlFor="man-reason">{t.reason}</Label>
              <Textarea id="man-reason" name="reason" rows={2} />
              <p className="text-sm text-muted-foreground">{t.reasonHint}</p>
              {err("reason") && <p className="text-sm text-destructive">{err("reason")}</p>}
            </div>
          )}

          {/* The other side's number for this movement. Sits next to the note
              and not next to the amount because it is transcribed after the
              fact, off a statement or a receipt — and because the field it is
              most often mistaken for, our own voucher number, is not on this
              form at all: `postTransaction` allocates that one. */}
          <div className="space-y-2">
            <Label htmlFor="man-external-ref">{t.externalRef}</Label>
            <Input
              id="man-external-ref"
              name="externalRef"
              type="text"
              className="font-mono"
              autoComplete="off"
            />
            <p className="text-sm text-muted-foreground">{t.externalRefHint}</p>
            {err("externalRef") && (
              <p className="text-sm text-destructive">{err("externalRef")}</p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="man-note">{t.note}</Label>
            <Textarea id="man-note" name="note" rows={2} />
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
