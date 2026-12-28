"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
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
import { DealRateField } from "@/components/ui/deal-rate-field";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  DeferredAttachmentField,
  uploadDeferred,
  useDeferredAttachment,
} from "@/modules/attachments/components/deferred-attachment";
import { postManualTransactionAction, type ManualFormState } from "../actions";

// Only the two kinds that are facts about the ACCOUNT. Receipts and payments
// are facts about a PERSON and live on the third-party page — see
// `party-ledger-dialog.tsx` for why.
type Kind = "OPENING" | "ADJUSTMENT" | "OWNER_IN" | "OWNER_OUT";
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
  currency,
  canManualEntry,
  canAdjust,
}: {
  accountId: string;
  currency: string;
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
          currency={currency}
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
  currency,
  canManualEntry,
  canAdjust,
  onDone,
}: {
  accountId: string;
  currency: string;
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
  const [state, formAction, pending] = useActionState<ManualFormState, FormData>(
    postManualTransactionAction,
    {},
  );
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState("");
  const handled = useRef(false);
  const { file, setFile } = useDeferredAttachment();
  // True while the picked file is being re-encoded and sent, AFTER the entry has
  // been written. A transition rather than a `useState` flag: React owns the
  // pending bit, so the effect below never sets state synchronously — and the
  // dialog stays open through the upload, which is where a failure gets
  // reported.
  const [uploading, startUpload] = useTransition();

  useEffect(() => {
    if (!state.ok || handled.current) return;
    handled.current = true;

    // No document picked: the old path exactly.
    if (!file || !state.posted) {
      onDone();
      toast.success(t.success);
      return;
    }

    // The entry is already committed. The upload is a second request, and its
    // failure is reported as what it is — a missing scan, not a lost entry.
    const posted = state.posted;
    startUpload(async () => {
      const stored = await uploadDeferred({
        posted,
        file,
        revalidate: `/banking/${accountId}`,
      });
      onDone();
      if (stored) toast.success(t.success);
      else toast.error(dict.attachments.uploadFailed);
    });
  }, [state.ok, state.posted, file, accountId, t.success, dict.attachments.uploadFailed, onDone]);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (dict.banking.errors as Record<string, string>)[code] ?? code;
  };

  // Ordered to match the default above: the kind the form opens on is also the
  // one at the top of the list, so the select never reads as though it has
  // scrolled past something.
  // One flag for "the dialog is mid-flight", covering both legs: the entry's
  // own submit and the upload that follows it.
  const busy = pending || uploading;

  const kinds: Kind[] = [
    ...(canAdjust ? (["ADJUSTMENT"] as Kind[]) : []),
    ...(canManualEntry ? (["OPENING", "OWNER_IN", "OWNER_OUT"] as Kind[]) : []),
  ];

  return (
    <form action={formAction} className="space-y-4">
          <input type="hidden" name="accountId" value={accountId} />
          {err("_form") && <ErrorBanner>{err("_form")}</ErrorBanner>}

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
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
              {err("amount") && <p className="text-sm text-destructive">{err("amount")}</p>}
            </div>
            <div className="space-y-2">
              <Label htmlFor="man-date">{t.date}</Label>
              {/* Every kind records something that already happened, so the
                  picker never offers a future date. The service refuses one. */}
              <Input id="man-date" name="date" type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} />
              {err("date") && <p className="text-sm text-destructive">{err("date")}</p>}
            </div>
          </div>

          <DealRateField
            id="man-rate"
            currency={currency}
            accountCurrency={currency}
            amount={amount}
            date={date}
            error={err("rate")}
          />

          {/* A starting balance and an adjustment can go either way; the
              owner kinds carry their direction in the kind itself. */}
          {kind !== "OWNER_IN" && kind !== "OWNER_OUT" && (
            <div className="space-y-2">
              <Label htmlFor="man-sign">{t.sign}</Label>
              <Select id="man-sign" name="sign" defaultValue="in">
                <option value="in">{t.signIn}</option>
                <option value="out">{t.signOut}</option>
              </Select>
              {err("sign") && <p className="text-sm text-destructive">{err("sign")}</p>}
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

          {/* The deposit slip, the transfer confirmation, the photo of the
              cheque. Optional, and held in React state rather than posted with
              this form — see `deferred-attachment.tsx` for why it can only be
              sent once the row exists. */}
          <DeferredAttachmentField file={file} onPick={setFile} disabled={busy} />

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {dict.common.cancel}
            </DialogClose>
            <Button type="submit" disabled={busy}>
              {t.submit}
            </Button>
          </DialogFooter>
    </form>
  );
}
