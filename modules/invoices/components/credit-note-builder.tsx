"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { useI18n } from "@/components/providers/i18n-provider";
import { PageActions, PageHeader, type PageHeading } from "@/components/layout/page";
import { formatMoney } from "@/lib/format";
import { Button, buttonVariants } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { createCreditNoteAction, type FormState } from "../actions";
import type { CreditableRow } from "../service";

export type CreditWarehouse = { id: string; ref: string; name: string };

// Builds a credit note against a validated invoice. Quantities are the ONLY
// thing entered — price, discount and tax come from the original line, because a
// credit has to reverse at the rate actually charged.
//
// Partial by design, and repeatable: what's left creditable per line is derived
// from earlier credit notes, so a return arriving in stages works the same way a
// short shipment does on the receive screen.
export function CreditNoteBuilder({
  heading,
  invoiceId,
  direction,
  currency,
  lines,
  warehouses,
}: {
  /** Page title + crumbs. The builder renders the header itself — see PageHeading. */
  heading: PageHeading;
  invoiceId: string;
  direction: "SALE" | "PURCHASE";
  currency: string;
  lines: CreditableRow[];
  warehouses: CreditWarehouse[];
}) {
  const { dict, locale } = useI18n();
  const t = dict.invoices.creditNote;
  const errors = dict.invoices.errors as Record<string, string>;
  const isPurchase = direction === "PURCHASE";

  const action = createCreditNoteAction.bind(null, direction);
  const [state, formAction, pending] = useActionState<FormState, FormData>(action, {});

  // Nothing is prefilled: a credit note is an exception, so every quantity
  // should be a deliberate keystroke rather than something to remember to clear.
  const [qty, setQty] = useState<Record<string, string>>({});
  const [warehouse, setWarehouse] = useState<Record<string, string>>({});
  const [returnToStock, setReturnToStock] = useState(false);
  const [note, setNote] = useState("");

  const num = (v: string | undefined) => Number(v ?? "") || 0;
  const overFor = (l: CreditableRow) => num(qty[l.lineId]) > Number(l.remaining);

  // Mirrors the service's lineAmounts: net after discount, then tax on the net.
  const lineTotal = (l: CreditableRow) => {
    const net = num(qty[l.lineId]) * Number(l.unitPrice) * (1 - Number(l.discountPct) / 100);
    return net * (1 + Number(l.taxRate) / 100);
  };
  const total = lines.reduce((s, l) => s + lineTotal(l), 0);

  const picked = lines.filter((l) => num(qty[l.lineId]) > 0);
  const anyOver = lines.some(overFor);
  // A returned catalog product has to land somewhere; a free-text line doesn't.
  const missingWarehouse =
    returnToStock && picked.some((l) => l.productId && !warehouse[l.lineId]);
  const canSubmit = picked.length > 0 && !anyOver && !missingWarehouse && !pending;

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    return code ? errors[code] ?? code : undefined;
  };
  const formError = err("_form");

  const payload = JSON.stringify({
    invoiceId,
    returnToStock,
    note: note.trim() || undefined,
    lines: picked.map((l) => ({
      invoiceLineId: l.lineId,
      quantity: qty[l.lineId],
      warehouseId: returnToStock ? warehouse[l.lineId] || undefined : undefined,
    })),
  });

  const backHref = isPurchase ? `/invoices/purchases/${invoiceId}` : `/invoices/${invoiceId}`;

  return (
    <form action={formAction} className="space-y-6">
      <input type="hidden" name="payload" value={payload} />

      {/* Header rendered here — its buttons read this component's state. */}
      <PageHeader
        {...heading}
        meta={
          picked.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t.pickSomething}</p>
          ) : (
            <p className="text-sm tabular-nums text-muted-foreground">
              {formatMoney(total, currency, locale)}
            </p>
          )
        }
        actions={
          <PageActions
            secondary={
              <Link href={backHref} className={cn(buttonVariants({ variant: "outline" }))}>
                {dict.common.cancel}
              </Link>
            }
            primary={
              <Button type="submit" disabled={!canSubmit}>
                {t.submit}
              </Button>
            }
          />
        }
      />

      {formError && (
        <ErrorBanner>{formError}</ErrorBanner>
      )}

      {/* Note above the lines — see OrderBuilder. */}
      <div className="max-w-xl space-y-2">
        <Label htmlFor="cn-note">{t.note}</Label>
        <Textarea id="cn-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>

      <div className="overflow-x-auto rounded-lg ring-1 ring-foreground/10">
        <table className="w-full text-sm">
          <thead className="bg-muted/60 text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-start font-medium">{t.cols.product}</th>
              <th className="px-3 py-2 text-end font-medium">{t.cols.invoiced}</th>
              <th className="px-3 py-2 text-end font-medium">{t.cols.credited}</th>
              <th className="px-3 py-2 text-end font-medium">{t.cols.creditable}</th>
              <th className="px-3 py-2 text-end font-medium">{t.cols.qty}</th>
              {returnToStock && (
                <th className="px-3 py-2 text-start font-medium">{t.cols.warehouse}</th>
              )}
              <th className="px-3 py-2 text-end font-medium">{t.cols.amount}</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => {
              const remaining = Number(l.remaining);
              const over = overFor(l);
              const spent = remaining <= 0;
              return (
                <tr key={l.lineId} className={cn("border-t border-foreground/5", spent && "opacity-50")}>
                  <td className="px-3 py-2">
                    {l.description}
                    <span className="ms-2 text-xs text-muted-foreground tabular-nums">
                      {formatMoney(l.unitPrice, currency, locale)}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-end tabular-nums">{Number(l.invoiced)}</td>
                  <td className="px-3 py-2 text-end tabular-nums text-muted-foreground">
                    {Number(l.credited)}
                  </td>
                  <td className="px-3 py-2 text-end font-medium tabular-nums">{remaining}</td>
                  <td className="px-3 py-2 text-end">
                    <Input
                      inputMode="decimal"
                      autoComplete="off"
                      disabled={spent}
                      aria-label={`${t.cols.qty} — ${l.description}`}
                      className={cn("ms-auto w-24 text-end tabular-nums", over && "border-destructive")}
                      value={qty[l.lineId] ?? ""}
                      onChange={(e) => setQty((p) => ({ ...p, [l.lineId]: e.target.value }))}
                    />
                    {over && <p className="pt-1 text-xs text-destructive">{t.overCredit}</p>}
                  </td>
                  {returnToStock && (
                    <td className="px-3 py-2">
                      {l.productId ? (
                        <Select
                          disabled={spent || !num(qty[l.lineId])}
                          value={warehouse[l.lineId] ?? ""}
                          onChange={(e) =>
                            setWarehouse((p) => ({ ...p, [l.lineId]: e.target.value }))
                          }
                        >
                          <option value="">{t.selectWarehouse}</option>
                          {warehouses.map((w) => (
                            <option key={w.id} value={w.id}>
                              {w.name}
                            </option>
                          ))}
                        </Select>
                      ) : (
                        <span className="text-xs text-muted-foreground">{t.noStockLine}</span>
                      )}
                    </td>
                  )}
                  <td className="px-3 py-2 text-end tabular-nums">
                    {formatMoney(lineTotal(l), currency, locale)}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot className="border-t border-foreground/10 bg-muted/30">
            <tr>
              <td className="px-3 py-2 font-medium" colSpan={returnToStock ? 6 : 5}>
                {t.total}
              </td>
              <td className="px-3 py-2 text-end font-semibold tabular-nums">
                {formatMoney(total, currency, locale)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="space-y-2 rounded-lg ring-1 ring-foreground/10 p-4">
        <div className="flex items-center gap-2">
          <Checkbox
            id="cn-restock"
            checked={returnToStock}
            onCheckedChange={(v) => setReturnToStock(v === true)}
          />
          <Label htmlFor="cn-restock" className="font-medium">
            {isPurchase ? t.returnToVendor : t.returnToStock}
          </Label>
        </div>
        <p className="text-xs text-muted-foreground">
          {isPurchase ? t.returnHintPurchase : t.returnHintSale}
        </p>
        {missingWarehouse && <p className="text-sm text-destructive">{t.warehouseRequired}</p>}
      </div>

    </form>
  );
}
