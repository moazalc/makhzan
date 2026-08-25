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
import { postManualTransactionAction, type ManualFormState } from "../actions";

type Kind = "OPENING" | "RECEIVE" | "PAY" | "ADJUSTMENT";
export type CounterpartyOption = { id: string; code: string; name: string };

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
  const dict = useDict();
  const t = dict.banking.manual;
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Kind>(canManualEntry ? "OPENING" : "ADJUSTMENT");
  const [state, formAction, pending] = useActionState<ManualFormState, FormData>(
    postManualTransactionAction,
    {},
  );
  const handled = useRef(false);

  useEffect(() => {
    if (state.ok && !handled.current) {
      handled.current = true;
      setOpen(false);
      toast.success(t.success);
    }
    if (!state.ok) handled.current = false;
  }, [state.ok, t.success]);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (dict.banking.errors as Record<string, string>)[code] ?? code;
  };

  const kinds: Kind[] = [
    ...(canManualEntry ? (["OPENING", "RECEIVE", "PAY"] as Kind[]) : []),
    ...(canAdjust ? (["ADJUSTMENT"] as Kind[]) : []),
  ];
  const signed = kind === "OPENING" || kind === "ADJUSTMENT";
  const needsParty = kind === "RECEIVE" || kind === "PAY";

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" variant="outline" />}>
        <Plus />
        {t.trigger}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
        </DialogHeader>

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
              <Input id="man-date" name="date" type="date" />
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
              <Select id="man-party" name="counterpartyId" defaultValue="">
                <option value="" disabled>
                  —
                </option>
                {counterparties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} · {p.name}
                  </option>
                ))}
              </Select>
              {err("counterpartyId") && (
                <p className="text-sm text-destructive">{err("counterpartyId")}</p>
              )}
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
      </DialogContent>
    </Dialog>
  );
}
