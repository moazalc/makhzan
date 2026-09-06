"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { CheckCircle2 } from "lucide-react";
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
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select } from "@/components/ui/select";
import { validateCreditNoteAction, type DialogFormState } from "../actions";
import { accountOptionLabel } from "@/modules/banking/colors";

export type CreditNoteWarehouse = { id: string; name: string };
export type CreditNoteAccount = { id: string; name: string; currency: string; color: string | null };

// Start from what the draft already says. Lines that name nothing start blank
// rather than defaulting to the first warehouse — where returned goods go is not
// something to guess at on the user's behalf.
const seedLineWarehouses = (lines: CreditNoteStockLine[]) =>
  Object.fromEntries(lines.map((l) => [l.id, l.warehouseId ?? ""]));

/** A line on the note that can actually hold stock (free-text lines are excluded). */
export type CreditNoteStockLine = {
  id: string;
  description: string;
  quantity: string;
  /** Where the builder said it goes back to. Null on a money-only draft. */
  warehouseId: string | null;
};

// A dialog rather than a one-click button because validating a credit note is
// the irreversible step: it reduces the balance and, when the goods came back,
// moves stock. It's also where OVER_SETTLEMENT and INSUFFICIENT_STOCK surface,
// and those need somewhere to be read.
//
// The restock decision lives here as well as in the builder. It was previously
// answered once, at creation, and then invisible — but it's the one thing on the
// note that moves stock, and nothing has moved until this button is pressed. So
// it's shown again, pre-set to what the draft says, and can still be changed.
//
// The WAREHOUSE is asked per line, seeded from whatever the draft says. It used
// to be a single dropdown that couldn't express "two from the main store, three
// from the branch" and whose answer the service discarded; then a read-only
// summary with a "change these" link that led back to a page with no warehouse
// editor on it — a credit note has no edit route, so there was nowhere else to
// go. So the pickers stay live here: for a draft raised as a return they read as
// a summary you can also correct, and for a money-only draft being turned into a
// real return they're the only place the question is asked. The answer posts on
// every validation and outranks what the draft stored.
//
// The CASH decision sits next to it for the same reason: validating is the
// moment the credit comes into existence, and it's the only moment anyone knows
// whether the money actually changed hands or is being carried forward. Asking
// later means nobody is asked at all — which is how a paid-for purchase return
// ended up crediting the ledger while the bank account never moved.
export function CreditNoteValidateDialog({
  creditNoteId,
  returnToStock,
  isPurchase,
  stockLines,
  warehouses,
  accounts,
  currency,
}: {
  creditNoteId: string;
  returnToStock: boolean;
  isPurchase: boolean;
  // The note's stock-bearing lines and the warehouse each already names. Empty
  // when every line is free text — nothing can hold stock, so the restock
  // question has no meaning and isn't asked.
  stockLines: CreditNoteStockLine[];
  warehouses: CreditNoteWarehouse[];
  // Accounts in the NOTE's currency only — a refund settles in the credit's own
  // currency, so the service rejects anything else (CURRENCY_MISMATCH).
  accounts: CreditNoteAccount[];
  currency: string;
}) {
  const dict = useDict();
  const t = dict.invoices.creditNote;
  const [open, setOpen] = useState(false);
  const [restock, setRestock] = useState(returnToStock);
  // lineId → warehouseId, seeded from whatever the draft already decided and
  // editable from here right up to the irreversible step.
  const [lineWarehouse, setLineWarehouse] = useState<Record<string, string>>(() =>
    seedLineWarehouses(stockLines),
  );
  // "credit" = leave it on the الآجل ledger. Default, because carrying the
  // credit forward is the common case and posting cash that didn't move is the
  // more expensive mistake of the two.
  const [settle, setSettle] = useState<"credit" | "cash">("credit");
  const [account, setAccount] = useState(accounts[0]?.id ?? "");
  const [state, formAction, pending] = useActionState<DialogFormState, FormData>(
    validateCreditNoteAction,
    {},
  );
  const handled = useRef(false);

  // Reopening after a failed attempt should start from the draft again, not from
  // whatever half-state the last try left behind.
  const handleOpenChange = (next: boolean) => {
    if (next) {
      setRestock(returnToStock);
      setLineWarehouse(seedLineWarehouses(stockLines));
      setSettle("credit");
      setAccount(accounts[0]?.id ?? "");
    }
    setOpen(next);
  };

  useEffect(() => {
    if (state.ok && !handled.current) {
      handled.current = true;
      setOpen(false);
      toast.success(t.validateSuccess);
    }
    if (!state.ok) handled.current = false;
  }, [state.ok, t.validateSuccess]);

  const err = (field: string) => {
    const [code, detail] = state.errors?.[field] ?? [];
    if (!code) return undefined;
    const message = (dict.invoices.errors as Record<string, string>)[code] ?? code;
    // One error carries the day it wanted alongside its code, because naming it
    // is the whole difference between "too early" and something the reader can
    // act on — the blocking payment usually sits on another document.
    return detail ? message.replace("{date}", detail) : message;
  };
  const formError = err("_form");

  const askRestock = stockLines.length > 0;
  // Blanking a line that the draft had answered is as much a gap as never having
  // answered, so this reads the live state rather than the draft.
  const needsWarehouse =
    askRestock && restock && stockLines.some((l) => !lineWarehouse[l.id]);
  // No account in the note's currency means there is nothing to refund INTO, so
  // the question is hidden rather than offered and then rejected server-side.
  const askSettlement = accounts.length > 0;
  const needsAccount = askSettlement && settle === "cash" && !account;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger render={<Button size="sm" />}>
        <CheckCircle2 />
        {t.validate}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.validateTitle}</DialogTitle>
        </DialogHeader>

        <form action={formAction} className="space-y-4">
          <input type="hidden" name="creditNoteId" value={creditNoteId} />

          {formError && (
            <ErrorBanner>{formError}</ErrorBanner>
          )}

          <p className="text-sm text-muted-foreground">{t.validateHint}</p>

          {askRestock && (
            <div className="space-y-2 rounded-lg ring-1 ring-foreground/10 p-3">
              {/* Submitted from state rather than by the Checkbox itself, so the
                  posted value doesn't depend on the primitive's hidden-input
                  behaviour. */}
              <input type="hidden" name="returnToStock" value={restock ? "on" : "off"} />
              <div className="flex items-center gap-2">
                <Checkbox
                  id="cnv-restock"
                  checked={restock}
                  onCheckedChange={(v) => setRestock(v === true)}
                />
                <Label htmlFor="cnv-restock" className="font-medium">
                  {isPurchase ? t.returnToVendor : t.returnToStock}
                </Label>
              </div>
              <p className="text-xs text-muted-foreground">
                {isPurchase ? t.returnHintPurchase : t.returnHintSale}
              </p>

              {restock && (
                <div className="space-y-2 pt-1">
                  {/* Always sent: this is the answer of record, and it outranks
                      whatever the draft stored. */}
                  <input
                    type="hidden"
                    name="lineWarehouses"
                    value={JSON.stringify(lineWarehouse)}
                  />
                  <Label>{t.cols.warehouse}</Label>
                  <ul className="space-y-2">
                    {stockLines.map((l) => (
                      <li
                        key={l.id}
                        className="flex flex-wrap items-center justify-between gap-2 text-sm"
                      >
                        <span className="min-w-0 flex-1 truncate">
                          {l.description}
                          <span className="ms-2 text-xs tabular-nums text-muted-foreground">
                            × {l.quantity}
                          </span>
                        </span>
                        <Select
                          aria-label={`${t.cols.warehouse} — ${l.description}`}
                          className="w-48"
                          value={lineWarehouse[l.id] ?? ""}
                          onChange={(e) =>
                            setLineWarehouse((p) => ({ ...p, [l.id]: e.target.value }))
                          }
                        >
                          <option value="">{t.selectWarehouse}</option>
                          {warehouses.map((w) => (
                            <option key={w.id} value={w.id}>
                              {w.name}
                            </option>
                          ))}
                        </Select>
                      </li>
                    ))}
                  </ul>
                  <p className="text-xs text-muted-foreground">{t.validateHintStock}</p>
                </div>
              )}
            </div>
          )}

          {askSettlement && (
            <div className="space-y-3 rounded-lg ring-1 ring-foreground/10 p-3">
              <p className="text-sm font-medium">{t.settleTitle}</p>
              {/* Submitted from state: empty string = carry the credit. The
                  server treats absent and empty identically. */}
              <input
                type="hidden"
                name="refundAccountId"
                value={settle === "cash" ? account : ""}
              />
              <RadioGroup
                value={settle}
                onValueChange={(v) => setSettle(String(v) === "cash" ? "cash" : "credit")}
                className="space-y-2"
              >
                <div className="flex items-start gap-2">
                  <RadioGroupItem id="cnv-credit" value="credit" className="mt-0.5" />
                  <div>
                    <Label htmlFor="cnv-credit" className="font-medium">
                      {t.settleCredit}
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      {isPurchase ? t.settleCreditHintPurchase : t.settleCreditHintSale}
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-2">
                  <RadioGroupItem id="cnv-cash" value="cash" className="mt-0.5" />
                  <div>
                    <Label htmlFor="cnv-cash" className="font-medium">
                      {isPurchase ? t.settleCashPurchase : t.settleCashSale}
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      {isPurchase ? t.settleCashHintPurchase : t.settleCashHintSale}
                    </p>
                  </div>
                </div>
              </RadioGroup>

              {settle === "cash" && (
                <div className="space-y-2 pt-1">
                  <Label htmlFor="cnv-account">
                    {t.settleAccount} ({currency})
                  </Label>
                  <Select
                    id="cnv-account"
                    value={account}
                    onChange={(e) => setAccount(e.target.value)}
                  >
                    <option value="">—</option>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {accountOptionLabel(a)}
                      </option>
                    ))}
                  </Select>
                  <p className="text-xs text-muted-foreground">{t.settleAmountHint}</p>
                </div>
              )}
            </div>
          )}

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {dict.common.cancel}
            </DialogClose>
            <Button type="submit" disabled={pending || needsWarehouse || needsAccount}>
              {t.validate}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
