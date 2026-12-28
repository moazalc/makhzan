"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { useDict, useMainCurrency } from "@/components/providers/i18n-provider";
import { CurrencyField } from "@/components/ui/currency-select";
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
import type { Currency } from "@/lib/generated/prisma/enums";
import { Textarea } from "@/components/ui/textarea";
import {
  DeferredAttachmentField,
  uploadDeferred,
  useDeferredAttachment,
} from "@/modules/attachments/components/deferred-attachment";
import { PARTY_ADJUSTMENT_MOVES, type PartyAdjustmentMove } from "../schema";
import {
  getSettleableAction,
  postManualTransactionAction,
  postPartyAdjustmentAction,
  postPartyOpeningAction,
  type DialogFormState,
  type ManualFormState,
} from "../actions";

// ---------------------------------------------------------------------------
// Everything a human can write by hand onto ONE party's ledger.
//
// The four kinds are split across two screens by what each one is a fact ABOUT.
// `OPENING` and `ADJUSTMENT` on a bank account are facts about a drawer — "this
// account started at 5,000", "this drawer is 20 short" — and stay on
// `manual-txn-dialog.tsx`. Everything here is a fact about a PERSON.
//
// `RECEIVE` / `PAY` used to live on the account screen, where `accountId` was
// fixed by the page and the counterparty needed a search box. That was backwards
// on the ergonomics (five accounts, hundreds of parties) and backwards on the
// meaning: the account is merely WHERE the cash landed, while the party is what
// the entry is about. It is also why the client could not find the feature and
// asked us to build it — he looked on the party page, which is where it belongs.
//
// Three kinds, three server actions, three <form>s. They are NOT merged behind
// one action: an opening balance, an adjustment and a receipt have genuinely
// different inputs and genuinely different permissions, and a single form would
// have to carry every field and disable most of them.
// ---------------------------------------------------------------------------

type Kind = "RECEIVE" | "PAY" | "OPENING" | "ADJUSTMENT";

// Listed from the shared map so the options and the decoder can never disagree
// about which four moves exist. Ordered "in our favour" first, matching how the
// rest of the app reads a party (receivable before payable).
const PARTY_ADJUSTMENT_MOVE_KEYS = Object.keys(
  PARTY_ADJUSTMENT_MOVES,
) as PartyAdjustmentMove[];

export type AccountOption = {
  id: string;
  ref: string;
  name: string;
  nameEn: string | null;
  currency: string;
};

export function PartyLedgerDialog({
  partyId,
  partyName,
  accounts,
  canManualEntry,
  canAdjust,
}: {
  partyId: string;
  partyName: string;
  accounts: AccountOption[];
  canManualEntry: boolean;
  canAdjust: boolean;
}) {
  const t = useDict().banking.manual;
  const [open, setOpen] = useState(false);
  // Remounts the form on every open. `useActionState` holds its state for as
  // long as its component is mounted and this wrapper never unmounts, so without
  // the key the previous attempt leaks into the next: a stale error banner on
  // reopen, and two consecutive successes leaving `state.ok` at `true` so the
  // second neither toasts nor closes.
  const [runId, setRunId] = useState(0);

  // Ordered so the kind the dialog opens on sits at the top of the list.
  // ADJUSTMENT leads: it is the one kind that touches nothing but this party's
  // balance, so it is the safe thing to land on when the dialog opens. A
  // receipt moves real cash and should be a deliberate second choice; an
  // opening balance is posted once per party and never again.
  const kinds: Kind[] = [
    ...(canAdjust ? (["ADJUSTMENT"] as Kind[]) : []),
    ...(canManualEntry ? (["RECEIVE", "PAY", "OPENING"] as Kind[]) : []),
  ];
  const [kind, setKind] = useState<Kind>(kinds[0] ?? "ADJUSTMENT");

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
          <DialogTitle>{t.kinds[kind]}</DialogTitle>
        </DialogHeader>

        {/* The discriminator sits ABOVE the form and outside it: switching kind
            swaps which <form> (and which server action) is mounted, so it cannot
            be a field of any one of them. */}
        <div className="space-y-2">
          <Label htmlFor="pl-kind">{t.kind}</Label>
          <Select
            id="pl-kind"
            value={kind}
            onChange={(e) => setKind(e.target.value as Kind)}
          >
            {kinds.map((k) => (
              <option key={k} value={k}>
                {t.kinds[k]}
              </option>
            ))}
          </Select>
        </div>

        {(kind === "RECEIVE" || kind === "PAY") && (
          <PartyCashForm
            key={`${runId}-${kind}`}
            kind={kind}
            partyId={partyId}
            partyName={partyName}
            accounts={accounts}
            onDone={() => setOpen(false)}
          />
        )}
        {kind === "OPENING" && (
          <PartyOpeningForm key={`${runId}-o`} partyId={partyId} onDone={() => setOpen(false)} />
        )}
        {kind === "ADJUSTMENT" && (
          <PartyAdjustmentForm
            key={`${runId}-a`}
            partyId={partyId}
            onDone={() => setOpen(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Shared: map a server error code to a localized string. */
function useErr(state: { errors?: Record<string, string[]> }) {
  const dict = useDict();
  return (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (dict.banking.errors as Record<string, string>)[code] ?? code;
  };
}

/**
 * Shared: close + toast exactly once when the action reports success, sending
 * the optional document afterwards.
 *
 * The upload is a SECOND request and it can only happen here, once the action
 * has come back with the id of the row it wrote — a file has nowhere to hang
 * until then. All three forms below route through this, so the ordering and the
 * failure wording are decided in one place rather than three.
 *
 * Returns whether that second request is in flight, which the footer disables
 * on: the entry is committed by then, but a dialog that looks idle while a
 * photo is still uploading gets closed out from under it.
 */
function useDoneOnce({
  state,
  message,
  onDone,
  file,
  revalidate,
}: {
  state: DialogFormState;
  message: string;
  onDone: () => void;
  file: File | null;
  revalidate: string;
}) {
  const dict = useDict();
  const handled = useRef(false);
  // A transition rather than a `useState` flag: React owns the pending bit, so
  // the effect below never sets state synchronously.
  const [uploading, startUpload] = useTransition();

  useEffect(() => {
    if (!state.ok || handled.current) return;
    handled.current = true;

    if (!file || !state.posted) {
      onDone();
      toast.success(message);
      return;
    }

    // The ledger row is already written and committed. If the bytes do not make
    // it, say precisely that — "the entry was saved, but its document didn't
    // upload" — because the alternative wording sends someone back to re-enter
    // a transaction that already exists.
    const posted = state.posted;
    startUpload(async () => {
      const stored = await uploadDeferred({ posted, file, revalidate });
      onDone();
      if (stored) toast.success(message);
      else toast.error(dict.attachments.uploadFailed);
    });
  }, [state.ok, state.posted, file, message, revalidate, dict.attachments.uploadFailed, onDone]);

  return uploading;
}

/** The invoices holding a party's debt, linked so the message is actionable. */
function BlockedBy({ invoices }: { invoices: { id: string; label: string }[] }) {
  return (
    <span className="mt-1 block">
      {invoices.map((invoice, i) => (
        <span key={invoice.id}>
          {i > 0 && "، "}
          <Link href={`/invoices/${invoice.id}`} className="font-mono underline">
            {invoice.label}
          </Link>
        </span>
      ))}
    </span>
  );
}

// --- سند قبض / سند صرف -------------------------------------------------------

type Settleable = Awaited<ReturnType<typeof getSettleableAction>>;

function PartyCashForm({
  kind,
  partyId,
  partyName,
  accounts,
  onDone,
}: {
  kind: "RECEIVE" | "PAY";
  partyId: string;
  partyName: string;
  accounts: AccountOption[];
  onDone: () => void;
}) {
  const dict = useDict();
  const t = dict.banking.manual;
  const today = new Date().toISOString().slice(0, 10);
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState("");
  const main = useMainCurrency();
  const accountCurrency = accounts.find((a) => a.id === accountId)?.currency ?? main;
  // The currency of the debt being settled. Unpicked, the server answers with
  // the one this party actually owes in, the main currency first.
  const [picked, setPicked] = useState("");
  const [fetched, setFetched] = useState<{ key: string; data: Settleable } | null>(null);
  const [state, formAction, pending] = useActionState<ManualFormState, FormData>(
    postManualTransactionAction,
    {},
  );
  const err = useErr(state);
  const { file, setFile } = useDeferredAttachment();
  const uploading = useDoneOnce({
    state,
    message: t.success,
    onDone,
    file,
    revalidate: `/third-parties/${partyId}`,
  });

  // How much of this party's debt can be settled by hand, fetched BEFORE the
  // amount is typed. Cached WITH the inputs it was fetched for, so a stale
  // answer is discarded by comparison rather than by clearing state in an
  // effect.
  const asked = picked === main || picked === accountCurrency ? picked : "";
  const key = accountId ? `${accountId}|${partyId}|${kind}|${asked}` : null;
  useEffect(() => {
    if (!key || !accountId) return;
    let stale = false;
    void getSettleableAction({
      accountId,
      counterpartyId: partyId,
      kind,
      ...(asked && { currency: asked as Currency }),
    }).then((data) => {
      if (!stale) setFetched({ key, data });
    });
    return () => {
      stale = true;
    };
  }, [key, accountId, partyId, kind, asked]);

  const settleable = fetched && fetched.key === key ? fetched.data : null;
  const debtCurrency = asked || settleable?.currency || accountCurrency;

  // Whether the typed amount goes past what can be settled by hand. The excess
  // is kept as credit on the party's account — allowed, but only once
  // acknowledged. Beside open invoices it says so: they stay unpaid (#9).
  const typed = Number(amount);
  const wouldCredit =
    settleable != null && Number.isFinite(typed) && typed > Number(settleable.settleable);
  const besideInvoices = settleable != null && Number(settleable.invoiceBacked) > 0;
  const excess = wouldCredit ? typed - Number(settleable.settleable) : 0;

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="counterpartyId" value={partyId} />
      {err("_form") && (
        <ErrorBanner>
          {err("_form")}
          {state.blockedBy && state.blockedBy.length > 0 && (
            <BlockedBy invoices={state.blockedBy} />
          )}
        </ErrorBanner>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="pl-amount">{`${t.amount} (${debtCurrency})`}</Label>
          <Input
            id="pl-amount"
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
          <Label htmlFor="pl-date">{t.date}</Label>
          {/* A receipt records money that ALREADY arrived, so the picker never
              offers a future date. The service refuses one too. */}
          <Input id="pl-date" name="date" type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} />
          {err("date") && <p className="text-sm text-destructive">{err("date")}</p>}
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="pl-account">{t.account}</Label>
        {/* The account's currency decides WHICH obligation is settled, so it is
            named on every option rather than left to be inferred. */}
        <Select
          id="pl-account"
          name="accountId"
          value={accountId}
          onChange={(e) => setAccountId(e.target.value)}
        >
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} · {a.currency}
            </option>
          ))}
        </Select>
        {err("accountId") && <p className="text-sm text-destructive">{err("accountId")}</p>}
        {settleable && <SettleableHint data={settleable} />}
      </div>

      {accountCurrency !== main && (
        <div className="space-y-2">
          <Label htmlFor="pl-debt">{t.debtCurrency}</Label>
          <Select id="pl-debt" value={debtCurrency} onChange={(e) => setPicked(e.target.value)}>
            <option value={main}>{main}</option>
            <option value={accountCurrency}>{accountCurrency}</option>
          </Select>
        </div>
      )}
      <input type="hidden" name="debtCurrency" value={debtCurrency} />
      <DealRateField
        id="pl-rate"
        currency={debtCurrency}
        accountCurrency={accountCurrency}
        amount={amount}
        date={date}
        error={err("rate")}
      />

      {/* Shown only when the amount would leave the party in credit. The
          acknowledgement is deliberate: nobody should discover a credit position
          later by finding it on a statement. */}
      {wouldCredit && (
        <div className="space-y-2 rounded-md border border-dashed p-3">
          <p className="text-sm text-muted-foreground">
            {(besideInvoices ? t.creditBesideInvoices : t.creditWarning)
              .replace("{party}", partyName)
              .replace("{amount}", `${excess} ${settleable.currency}`)}
          </p>
          <Label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="acceptCredit" value="on" className="size-4" />
            {t.creditConfirm}
          </Label>
        </div>
      )}

      <div className="space-y-2">
        <Label htmlFor="pl-external-ref">{t.externalRef}</Label>
        <Input
          id="pl-external-ref"
          name="externalRef"
          type="text"
          className="font-mono"
          autoComplete="off"
        />
        <p className="text-sm text-muted-foreground">{t.externalRefHint}</p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="pl-note">{t.note}</Label>
        <Textarea id="pl-note" name="note" rows={2} />
      </div>

      {/* The receipt, the signed reconciliation, the note authorising a
          تسوية. Optional on every kind — see `deferred-attachment.tsx`. */}
      <DeferredAttachmentField file={file} onPick={setFile} disabled={pending || uploading} />

      <Footer pending={pending || uploading} />
    </form>
  );
}

/**
 * What this party's debt allows, stated before the amount is typed.
 *
 * Three distinct things it can say, and the distinction is the point: nothing
 * outstanding at all, partly locked behind open invoices, or fully available.
 */
function SettleableHint({ data }: { data: NonNullable<Settleable> }) {
  const t = useDict().banking.manual;
  const outstanding = Number(data.outstanding);
  const settleable = Number(data.settleable);

  if (Number(data.invoiceBacked) > 0 && settleable < outstanding) {
    return (
      <p className="text-sm text-muted-foreground">
        {t.settleableBlocked
          .replace("{outstanding}", `${data.outstanding} ${data.currency}`)
          .replace("{amount}", `${data.settleable} ${data.currency}`)}{" "}
        <BlockedBy invoices={data.invoices} />
      </p>
    );
  }

  if (outstanding <= 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {t.settleableNone.replace("{currency}", data.currency)}
      </p>
    );
  }

  return (
    <p className="text-sm text-muted-foreground">
      {t.settleableHint.replace("{amount}", `${data.settleable} ${data.currency}`)}
    </p>
  );
}

// --- رصيد أول المدة ----------------------------------------------------------

function PartyOpeningForm({ partyId, onDone }: { partyId: string; onDone: () => void }) {
  const dict = useDict();
  const t = dict.banking.manual;
  const today = new Date().toISOString().slice(0, 10);
  const [state, formAction, pending] = useActionState<DialogFormState, FormData>(
    postPartyOpeningAction,
    {},
  );
  const err = useErr(state);
  const { file, setFile } = useDeferredAttachment();
  const uploading = useDoneOnce({
    state,
    message: t.partySuccess,
    onDone,
    file,
    revalidate: `/third-parties/${partyId}`,
  });

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="counterpartyId" value={partyId} />
      {err("_form") && <ErrorBanner>{err("_form")}</ErrorBanner>}

      <AmountAndDate prefix="po" max={today} err={err} t={t} />
      <CurrencyAndDirection prefix="po" err={err} t={t} />

      {/* The rule, stated before it is broken: one opening per party per
          currency per direction. Without this the OPENING_EXISTS error reads
          like a malfunction rather than a rule. */}
      <p className="text-sm text-muted-foreground">{t.partyOnce}</p>

      <div className="space-y-2">
        <Label htmlFor="po-note">{t.note}</Label>
        <Textarea id="po-note" name="note" rows={2} />
      </div>

      {/* The receipt, the signed reconciliation, the note authorising a
          تسوية. Optional on every kind — see `deferred-attachment.tsx`. */}
      <DeferredAttachmentField file={file} onPick={setFile} disabled={pending || uploading} />

      <Footer pending={pending || uploading} />
    </form>
  );
}

// --- تسوية -------------------------------------------------------------------

function PartyAdjustmentForm({ partyId, onDone }: { partyId: string; onDone: () => void }) {
  const dict = useDict();
  const t = dict.banking.manual;
  const today = new Date().toISOString().slice(0, 10);
  const [state, formAction, pending] = useActionState<ManualFormState, FormData>(
    postPartyAdjustmentAction,
    {},
  );
  const err = useErr(state);
  const { file, setFile } = useDeferredAttachment();
  const uploading = useDoneOnce({
    state,
    message: t.adjustSuccess,
    onDone,
    file,
    revalidate: `/third-parties/${partyId}`,
  });

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="counterpartyId" value={partyId} />
      {err("_form") && (
        <ErrorBanner>
          {err("_form")}
          {state.blockedBy && state.blockedBy.length > 0 && (
            <BlockedBy invoices={state.blockedBy} />
          )}
        </ErrorBanner>
      )}

      <p className="text-sm text-muted-foreground">{t.adjustBody}</p>

      <AmountAndDate prefix="pa" max={today} err={err} t={t} />

      <div className="grid gap-4 sm:grid-cols-2">
        <CurrencyField
          id="pa-currency"
          name="currency"
          label={t.currency}
          error={err("currency")}
          defaultValue={useMainCurrency()}
          short
        />
        <div className="space-y-2">
          {/* ONE question, not two. A party has two balances and this moves one
              of them either way — four outcomes, which used to be a direction
              dropdown times a sign dropdown, in accounting words. Said as four
              sentences instead, nobody has to multiply them out. Decoded back
              into direction + sign by `partyAdjustmentFormToRaw`.

              Named for the BALANCE, never for cash: no money moves here, so
              "money in / money out" would be a lie about what happened. */}
          <Label htmlFor="pa-move">{t.move}</Label>
          <Select id="pa-move" name="move" defaultValue="OWES_US_MORE">
            {PARTY_ADJUSTMENT_MOVE_KEYS.map((key) => (
              <option key={key} value={key}>
                {t.moves[key]}
              </option>
            ))}
          </Select>
          {(err("direction") || err("sign")) && (
            <p className="text-sm text-destructive">{err("direction") ?? err("sign")}</p>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="pa-reason">{t.reason}</Label>
        <Textarea id="pa-reason" name="reason" rows={2} />
        <p className="text-sm text-muted-foreground">{t.reasonHint}</p>
        {err("reason") && <p className="text-sm text-destructive">{err("reason")}</p>}
      </div>

      {/* The limit, said plainly rather than discovered later: this moves a
          balance and nothing else, so it cannot stand in for a sale. */}
      <p className="text-sm text-muted-foreground">{t.adjustLimit}</p>

      {/* The receipt, the signed reconciliation, the note authorising a
          تسوية. Optional on every kind — see `deferred-attachment.tsx`. */}
      <DeferredAttachmentField file={file} onPick={setFile} disabled={pending || uploading} />

      <Footer pending={pending || uploading} />
    </form>
  );
}

// --- shared field groups -----------------------------------------------------

type T = ReturnType<typeof useDict>["banking"]["manual"];

function AmountAndDate({
  prefix,
  max,
  err,
  t,
}: {
  prefix: string;
  max: string;
  err: (field: string) => string | undefined;
  t: T;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-2">
        <Label htmlFor={`${prefix}-amount`}>{t.amount}</Label>
        <Input
          id={`${prefix}-amount`}
          name="amount"
          type="text"
          inputMode="decimal"
          className="text-end tabular-nums"
          autoComplete="off"
        />
        {err("amount") && <p className="text-sm text-destructive">{err("amount")}</p>}
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${prefix}-date`}>{t.date}</Label>
        <Input id={`${prefix}-date`} name="date" type="date" max={max} />
        {err("date") && <p className="text-sm text-destructive">{err("date")}</p>}
      </div>
    </div>
  );
}

/**
 * Opening balances keep a direction picker of their own: an opening states a
 * position that exists BEFORE anything in this system, so which side it sits on
 * is the whole content of the entry and there is no "decrease" to pair it with.
 */
function CurrencyAndDirection({
  prefix,
  err,
  t,
}: {
  prefix: string;
  err: (field: string) => string | undefined;
  t: T;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <CurrencyField
        id={`${prefix}-currency`}
        name="currency"
        label={t.currency}
        error={err("currency")}
        defaultValue={useMainCurrency()}
        short
      />
      <div className="space-y-2">
        {/* An obligation is a POSITION: the amount is a magnitude and this is
            which way it is owed. Never a sign on the amount. */}
        <Label htmlFor={`${prefix}-direction`}>{t.direction}</Label>
        <Select id={`${prefix}-direction`} name="direction" defaultValue="RECEIVABLE">
          <option value="RECEIVABLE">{t.directions.RECEIVABLE}</option>
          <option value="PAYABLE">{t.directions.PAYABLE}</option>
        </Select>
        {err("direction") && <p className="text-sm text-destructive">{err("direction")}</p>}
      </div>
    </div>
  );
}

function Footer({ pending }: { pending: boolean }) {
  const dict = useDict();
  return (
    <DialogFooter>
      <DialogClose render={<Button type="button" variant="outline" />}>
        {dict.common.cancel}
      </DialogClose>
      <Button type="submit" disabled={pending}>
        {dict.banking.manual.submit}
      </Button>
    </DialogFooter>
  );
}
