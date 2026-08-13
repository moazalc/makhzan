"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { Plus, Trash2, Check } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { PageActions, PageHeader, type PageHeading } from "@/components/layout/page";
import { Button, buttonVariants } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { deliverInvoiceAction, type FormState } from "../actions";

export type DeliveryProduct = { productId: string; label: string; required: string };
export type DeliveryWarehouse = { id: string; ref: string; name: string };
type Row = { warehouseId: string; quantity: string };

export function DeliveryBuilder({
  heading,
  invoiceId,
  products,
  warehouses,
  stock,
}: {
  /** Page title + crumbs. The builder renders the header itself — see PageHeading. */
  heading: PageHeading;
  invoiceId: string;
  products: DeliveryProduct[];
  warehouses: DeliveryWarehouse[];
  // available per product per warehouse, as strings
  stock: Record<string, Record<string, string>>;
}) {
  const dict = useDict();
  const t = dict.invoices.delivery;
  const errors = dict.invoices.errors as Record<string, string>;

  const [state, formAction, pending] = useActionState<FormState, FormData>(
    deliverInvoiceAction,
    {},
  );

  // One allocation row per product to start.
  const [rows, setRows] = useState<Record<string, Row[]>>(
    () => Object.fromEntries(products.map((p) => [p.productId, [{ warehouseId: "", quantity: "" }]])),
  );

  const availableAt = (productId: string, warehouseId: string) =>
    Number(stock[productId]?.[warehouseId] ?? 0);

  const allocatedFor = (productId: string) =>
    (rows[productId] ?? []).reduce((s, r) => s + (Number(r.quantity) || 0), 0);

  const matches = (productId: string, required: number) => allocatedFor(productId) === required;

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

  const allMatch = products.every((p) => matches(p.productId, Number(p.required)));
  const allFilled = Object.values(rows)
    .flat()
    .every((r) => r.warehouseId && Number(r.quantity) > 0);
  const canSubmit = allMatch && allFilled;

  const [note, setNote] = useState("");
  const payload = JSON.stringify({
    invoiceId,
    note: note.trim() || undefined,
    lines: Object.entries(rows).flatMap(([productId, list]) =>
      list
        .filter((r) => r.warehouseId && Number(r.quantity) > 0)
        .map((r) => ({ productId, warehouseId: r.warehouseId, quantity: r.quantity })),
    ),
  });

  return (
    <form action={formAction} className="space-y-8">
      <input type="hidden" name="payload" value={payload} />

      {/* Header rendered here — its buttons read this component's state. */}
      <PageHeader
        {...heading}
        meta={!allMatch ? <p className="text-sm text-muted-foreground">{t.mustMatch}</p> : heading.meta}
        actions={
          <PageActions
            secondary={
              <Link href={`/invoices/${invoiceId}`} className={cn(buttonVariants({ variant: "outline" }))}>
                {dict.common.cancel}
              </Link>
            }
            primary={
              <Button type="submit" disabled={!canSubmit || pending}>
                {t.submit}
              </Button>
            }
          />
        }
      />

      {/* Note above the product sections — see OrderBuilder. */}
      <div className="max-w-xl space-y-2">
        <Label htmlFor="delivery-note">{t.note}</Label>
        <Textarea id="delivery-note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
      </div>

      {formError && (
        <ErrorBanner>{formError}</ErrorBanner>
      )}

      {products.map((p) => {
        const required = Number(p.required);
        const allocated = allocatedFor(p.productId);
        const ok = allocated === required;
        return (
          <section key={p.productId} className="space-y-3 rounded-lg ring-1 ring-foreground/10 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-sm font-semibold">{p.label}</h2>
              <span className={cn("text-sm tabular-nums", ok ? "text-success" : "text-muted-foreground")}>
                {t.allocated}: {allocated} / {t.required}: {required}
                {ok && <Check className="ms-1 inline size-4" />}
              </span>
            </div>

            <div className="space-y-2">
              {(rows[p.productId] ?? []).map((r, i) => {
                const avail = r.warehouseId ? availableAt(p.productId, r.warehouseId) : null;
                const over = avail != null && Number(r.quantity) > avail;
                return (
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
                          {w.name} · {t.available}: {availableAt(p.productId, w.id)}
                        </option>
                      ))}
                    </Select>
                    <Input
                      inputMode="decimal"
                      value={r.quantity}
                      placeholder={t.quantity}
                      onChange={(e) => patchRow(p.productId, i, { quantity: e.target.value })}
                      className={cn("w-28 text-end tabular-nums", over && "border-warning")}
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
                );
              })}
              <Button type="button" variant="outline" size="sm" onClick={() => addRow(p.productId)}>
                <Plus className="size-4" />
                {t.add}
              </Button>
            </div>
          </section>
        );
      })}

      {/* The "quantities must match" warning moved into the pinned action bar,
          where it sits beside the button it blocks. */}

    </form>
  );
}
