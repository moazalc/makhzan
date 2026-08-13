"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { Plus, Trash2, Check } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { PageActions, PageHeader, type PageHeading } from "@/components/layout/page";
import { Button, buttonVariants } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { receivePurchaseOrderAction, type FormState } from "../actions";

export type ReceiptProduct = {
  productId: string;
  label: string;
  ordered: string;
  received: string; // already received by earlier instalments
  remaining: string; // the ceiling for this receipt
};
export type ReceiptWarehouse = { id: string; ref: string; name: string };
type Row = { warehouseId: string; quantity: string };

/**
 * Above this many products the form opens compact. Two or fewer fit on screen
 * either way, so the roomier layout wins; past that the dense table does.
 */
const COMPACT_THRESHOLD = 2;

// PURCHASE-side mirror of DeliveryBuilder: goods come IN, so there's no stock
// availability constraint — the user only splits the incoming qty across
// warehouses. Receipts are PARTIAL: each product may take anything from 0 up to
// its outstanding qty, so a short shipment is recorded now and the rest later.
// Quantities are prefilled with the full outstanding amount (the common case).
// Local to this form: the two view modes are a property of THIS screen, not a
// pattern worth a shared primitive until something else needs one.
function ModeButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "h-7 rounded-md px-2 text-xs font-medium transition-colors",
        active
          ? "bg-primary text-primary-foreground"
          : "text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

export function ReceiptBuilder({
  heading,
  orderId,
  products,
  warehouses,
  onHand,
  warnLanded,
  landedCostsHref,
}: {  /** Page title + crumbs. The builder renders the header itself — see PageHeading. */
  heading: PageHeading;

  orderId: string;
  products: ReceiptProduct[];
  warehouses: ReceiptWarehouse[];
  // current on-hand per product per warehouse (informational only), as strings
  onHand: Record<string, Record<string, string>>;
  // Nothing has been recorded against this shipment yet and the window is still
  // open. Receiving is what closes it, so the warning belongs ON the button
  // rather than in a banner above a long form nobody scrolls back up through.
  warnLanded: boolean;
  landedCostsHref: string;
}) {
  const dict = useDict();
  const t = dict.purchases.receive;
  const errors = dict.invoices.errors as Record<string, string>;

  const [state, formAction, pending] = useActionState<FormState, FormData>(
    receivePurchaseOrderAction,
    {},
  );

  // One allocation row per product to start, prefilled with the full outstanding
  // qty — receiving everything is the common case; a short shipment is an edit.
  const [rows, setRows] = useState<Record<string, Row[]>>(() =>
    Object.fromEntries(
      products.map((p) => [p.productId, [{ warehouseId: "", quantity: p.remaining }]]),
    ),
  );

  // A shipment of three products wants the roomy per-product sections; a
  // shipment of three hundred wants one row each, or the form is a kilometre of
  // scrolling. Both render the same `rows` state, so the toggle is free.
  const [compact, setCompact] = useState(products.length > COMPACT_THRESHOLD);

  // "Everything into one warehouse" — the normal shape of a delivery, and the
  // only way a 300-line shipment is bearable: without it the warehouse has to be
  // picked 300 times, identically. It rewrites each product back to a SINGLE row
  // at its full outstanding qty, so it also works as an undo for a half-finished
  // manual split. Per-product edits after it still stand.
  const [bulkWarehouseId, setBulkWarehouseId] = useState("");
  const applyToAll = () => {
    if (!bulkWarehouseId) return;
    setRows(
      Object.fromEntries(
        products.map((p) => [
          p.productId,
          [{ warehouseId: bulkWarehouseId, quantity: p.remaining }],
        ]),
      ),
    );
  };

  const onHandAt = (productId: string, warehouseId: string) =>
    Number(onHand[productId]?.[warehouseId] ?? 0);

  const allocatedFor = (productId: string) =>
    (rows[productId] ?? []).reduce((s, r) => s + (Number(r.quantity) || 0), 0);

  // A product is over-allocated when this receipt claims more than is still owed.
  const overFor = (p: ReceiptProduct) => allocatedFor(p.productId) > Number(p.remaining);

  const patchRow = (productId: string, i: number, patch: Partial<Row>) =>
    setRows((prev) => ({
      ...prev,
      [productId]: prev[productId].map((r, idx) => (idx === i ? { ...r, ...patch } : r)),
    }));

  const addRow = (productId: string) =>
    setRows((prev) => ({
      ...prev,
      [productId]: [...prev[productId], { warehouseId: "", quantity: "" }],
    }));

  const removeRow = (productId: string, i: number) =>
    setRows((prev) => ({
      ...prev,
      [productId]: prev[productId].filter((_, idx) => idx !== i),
    }));

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    return code ? errors[code] ?? code : undefined;
  };
  const formError = err("_form");

  // Every row that carries a quantity must name a warehouse (a row left entirely
  // blank is simply ignored — that's how a product is skipped this time round).
  const anyOver = products.some(overFor);
  const rowsValid = Object.values(rows)
    .flat()
    .every((r) => (Number(r.quantity) > 0 ? !!r.warehouseId : !r.quantity.trim() || Number(r.quantity) === 0));
  const anyPicked = products.some((p) => allocatedFor(p.productId) > 0);
  const canSubmit = !anyOver && rowsValid && anyPicked;

  const [note, setNote] = useState("");
  const payload = JSON.stringify({
    orderId,
    note: note.trim() || undefined,
    lines: Object.entries(rows).flatMap(([productId, list]) =>
      list
        .filter((r) => r.warehouseId && Number(r.quantity) > 0)
        .map((r) => ({ productId, warehouseId: r.warehouseId, quantity: r.quantity })),
    ),
  });

  return (
    <form id="receipt-form" action={formAction} className="space-y-8">
      <input type="hidden" name="payload" value={payload} />

      {/* Header rendered here — its buttons read this component's state. */}
      <PageHeader
        {...heading}
        meta={
          <p className="text-sm text-muted-foreground">
            {anyPicked ? t.partialHint : t.pickSomething}
          </p>
        }
        actions={
          <PageActions
            secondary={
              <Link
                href={`/invoices/purchases/orders/${orderId}`}
                className={cn(buttonVariants({ variant: "outline" }))}
              >
                {dict.common.cancel}
              </Link>
            }
            primary={
              <ConfirmAction
                enabled={warnLanded}
                title={t.landedWarningTitle}
                body={t.landedWarning}
                tone="warning"
                confirmLabel={t.receiveAnyway}
                secondary={{ label: t.landedWarningAction, href: landedCostsHref }}
                formId="receipt-form"
              >
                <Button type="submit" disabled={!canSubmit || pending}>
                  {t.submit}
                </Button>
              </ConfirmAction>
            }
          />
        }
      />

      {/* Note above the product sections — see OrderBuilder. */}
      <div className="max-w-xl space-y-2">
        <Label htmlFor="receipt-note">{t.note}</Label>
        <Textarea id="receipt-note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
      </div>

      {formError && (
        <ErrorBanner>{formError}</ErrorBanner>
      )}

      {/* Bulk assignment, above the per-product sections it fills in. */}
      {products.length > 1 && (
        <section className="space-y-2 rounded-lg border border-dashed border-foreground/20 bg-muted/30 p-4">
          <Label htmlFor="bulk-warehouse" className="text-sm font-semibold">
            {t.allWarehouse}
          </Label>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              id="bulk-warehouse"
              value={bulkWarehouseId}
              onChange={(e) => setBulkWarehouseId(e.target.value)}
              className="max-w-xs flex-1"
            >
              <option value="" disabled>
                {t.selectWarehouse}
              </option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </Select>
            <Button
              type="button"
              variant="outline"
              disabled={!bulkWarehouseId}
              onClick={applyToAll}
            >
              {t.applyAll}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{t.allWarehouseHint}</p>
        </section>
      )}

      {/* Compact ⇄ detailed. Both drive the same `rows` state, so switching mid-
          edit keeps every allocation — it is a rendering choice, nothing more. */}
      {products.length > 1 && (
        <div className="flex items-center justify-end gap-1">
          <span className="me-1 text-xs text-muted-foreground">{t.viewMode}</span>
          <ModeButton active={compact} onClick={() => setCompact(true)}>
            {t.compact}
          </ModeButton>
          <ModeButton active={!compact} onClick={() => setCompact(false)}>
            {t.detailed}
          </ModeButton>
        </div>
      )}

      {compact ? (
        <div className="overflow-x-auto rounded-lg ring-1 ring-foreground/10">
          <table className="w-full text-sm">
            <thead className="bg-muted/60 text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-start font-medium">{t.product}</th>
                <th className="w-32 px-3 py-2 text-end font-medium">{t.outstanding}</th>
                <th className="w-64 px-3 py-2 text-start font-medium">{t.warehouse}</th>
                <th className="w-28 px-3 py-2 text-end font-medium">{t.quantity}</th>
                <th className="w-20 px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {products.map((p) => {
                const remaining = Number(p.remaining);
                const allocated = allocatedFor(p.productId);
                const over = allocated > remaining;
                const complete = allocated === remaining;
                const list = rows[p.productId] ?? [];

                // One <tr> per allocation. The product and status cells rowSpan
                // the group, so a split reads as one product with two warehouses
                // rather than as two unrelated rows.
                return list.map((r, i) => (
                  <tr
                    key={`${p.productId}-${i}`}
                    className={cn(
                      i === 0 ? "border-t border-foreground/10" : "border-t border-foreground/5",
                      over && "bg-destructive/5",
                    )}
                  >
                    {i === 0 && (
                      <>
                        <td className="px-3 py-2 align-middle" rowSpan={list.length}>
                          <span className="font-medium">{p.label}</span>
                          {Number(p.received) > 0 && (
                            <span className="block text-xs text-muted-foreground tabular-nums">
                              {t.ordered}: {Number(p.ordered)} · {t.alreadyReceived}:{" "}
                              {Number(p.received)}
                            </span>
                          )}
                          {over && (
                            <span className="block text-xs text-destructive">{t.overReceipt}</span>
                          )}
                        </td>
                        <td
                          className="px-3 py-2 text-end align-middle tabular-nums"
                          rowSpan={list.length}
                        >
                          <span
                            className={cn(
                              over
                                ? "text-destructive"
                                : complete
                                  ? "text-success"
                                  : "text-muted-foreground",
                            )}
                          >
                            {allocated} / {remaining}
                            {complete && <Check className="ms-1 inline size-4" />}
                          </span>
                        </td>
                      </>
                    )}
                    <td className="px-2 py-1.5">
                      <Select
                        value={r.warehouseId}
                        aria-label={t.warehouse}
                        onChange={(e) => patchRow(p.productId, i, { warehouseId: e.target.value })}
                        className="w-full"
                      >
                        <option value="" disabled>
                          {t.selectWarehouse}
                        </option>
                        {warehouses.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.name} · {t.onHand}: {onHandAt(p.productId, w.id)}
                          </option>
                        ))}
                      </Select>
                    </td>
                    <td className="px-2 py-1.5">
                      <Input
                        inputMode="decimal"
                        value={r.quantity}
                        aria-label={t.quantity}
                        placeholder={t.quantity}
                        onChange={(e) => patchRow(p.productId, i, { quantity: e.target.value })}
                        className="w-full text-end tabular-nums"
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <div className="flex items-center justify-end gap-0.5">
                        {i === 0 && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={t.split}
                            title={t.split}
                            onClick={() => addRow(p.productId)}
                          >
                            <Plus className="size-4" />
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t.remove}
                          disabled={list.length <= 1}
                          onClick={() => removeRow(p.productId, i)}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ));
              })}
            </tbody>
          </table>
        </div>
      ) : (
        products.map((p) => {
          const remaining = Number(p.remaining);
          const allocated = allocatedFor(p.productId);
          const over = allocated > remaining;
          const complete = allocated === remaining;
          return (
            <section key={p.productId} className="space-y-3 rounded-lg ring-1 ring-foreground/10 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold">{p.label}</h2>
              <span
                className={cn(
                  "text-sm tabular-nums",
                  over
                    ? "text-destructive"
                    : complete
                      ? "text-success"
                      : "text-muted-foreground",
                )}
              >
                {t.allocated}: {allocated} / {t.outstanding}: {remaining}
                {complete && <Check className="ms-1 inline size-4" />}
              </span>
            </div>

            {/* Only worth showing once an earlier instalment has landed. */}
            {Number(p.received) > 0 && (
              <p className="text-xs text-muted-foreground tabular-nums">
                {t.ordered}: {Number(p.ordered)} · {t.alreadyReceived}: {Number(p.received)}
              </p>
            )}
            {over && <p className="text-xs text-destructive">{t.overReceipt}</p>}

            <div className="space-y-2">
              {(rows[p.productId] ?? []).map((r, i) => (
                <div key={i} className="flex items-center gap-2">
                  <Select
                    value={r.warehouseId}
                    onChange={(e) => patchRow(p.productId, i, { warehouseId: e.target.value })}
                    className="flex-1"
                  >
                    <option value="" disabled>
                      {t.selectWarehouse}
                    </option>
                    {warehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} · {t.onHand}: {onHandAt(p.productId, w.id)}
                      </option>
                    ))}
                  </Select>
                  <Input
                    inputMode="decimal"
                    value={r.quantity}
                    placeholder={t.quantity}
                    onChange={(e) => patchRow(p.productId, i, { quantity: e.target.value })}
                    className="w-28 text-end tabular-nums"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t.remove}
                    disabled={(rows[p.productId]?.length ?? 0) <= 1}
                    onClick={() => removeRow(p.productId, i)}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              ))}
              <Button type="button" variant="outline" size="sm" onClick={() => addRow(p.productId)}>
                <Plus className="size-4" />
                {t.add}
              </Button>
            </div>
            </section>
          );
        })
      )}


    </form>
  );
}
