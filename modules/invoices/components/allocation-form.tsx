"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { Check, ChevronDown, Plus, TriangleAlert, Trash2 } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { PageHeader, type PageHeading } from "@/components/layout/page";
import { FormActions } from "@/components/layout/form";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  addRemainderRow,
  allocatedFor,
  canSubmit as canSubmitFor,
  fillFromWarehouse,
  initialRows,
  productStatus,
  remainderFor,
  stockAt,
  toPayloadLines,
  type AllocationMode,
  type AllocRows,
  type StockMap,
} from "../allocation";
import type { FormState } from "../actions";

/**
 * The warehouse picker shared by delivering a sales invoice and receiving a
 * purchase order. Both screens ask the same question — which warehouses do these
 * quantities come out of, or go into — and were written twice, so only the
 * purchase side ever gained the bulk "one warehouse for everything" control and
 * the compact table. A 40-line sales invoice meant choosing the same warehouse
 * forty times.
 *
 * The arithmetic and the direction rules live in ../allocation.ts, under test.
 * What is here is the rendering, and it deliberately uses the house form
 * vocabulary — Card sections, the sticky FormActions bar — rather than the
 * one-off `ring-1 rounded-lg` boxes these two pages had grown. The layout
 * complaint about them was mostly that: they did not look like the rest of the
 * app, so they read as unfinished.
 */

export type AllocationWarehouse = { id: string; ref: string; name: string };

/** A product to allocate, plus whatever secondary line the caller wants shown. */
export type AllocationItem = {
  productId: string;
  label: string;
  target: string;
  /** e.g. "Ordered 20 · Already received 8". Rendered under the name. */
  hint?: string;
};

export type AllocationLabels = {
  product: string;
  warehouse: string;
  selectWarehouse: string;
  quantity: string;
  /** "Required" (delivery) or "Outstanding" (receipt). */
  target: string;
  allocated: string;
  /** "Available" (delivery) or "On hand" (receipt). */
  stock: string;
  add: string;
  remove: string;
  note: string;
  addNote: string;
  bulkTitle: string;
  bulkHint: string;
  bulkApply: string;
  viewMode: string;
  compact: string;
  detailed: string;
  /** Everything is allocated and the form may be submitted. */
  statusReady: string;
  /** Uses {products} — the names still needing attention. */
  statusRemaining: string;
  /** Nothing has been entered at all. */
  statusEmpty: string;
  /** Uses {product} — a product allocated beyond its target. */
  statusOver: string;
  /** Uses {qty} — shortfall on one product, shown inline beside it. */
  shortBy: string;
  /** Uses {qty} and {warehouse} — a pick larger than the shelf holds. */
  overStock: string;
};

/**
 * Above this many products the form opens compact. Two or fewer fit on screen
 * either way, so the roomier layout wins; past that the dense table does.
 */
const COMPACT_THRESHOLD = 2;

/** Bigger than the app's default h-8 controls: this form is used all day, by
 *  people who are not fast with a mouse, and the rows are the whole task. */
const CONTROL = "h-10 md:text-sm";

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
        "h-8 rounded-md px-3 text-xs font-medium transition-colors",
        active
          ? "bg-primary text-primary-foreground"
          : "text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

export function AllocationForm({
  heading,
  mode,
  items,
  warehouses,
  stock,
  action,
  buildPayload,
  cancelHref,
  labels,
  submit,
  formId,
  banner,
}: {
  /** Page title + crumbs. The form renders the header itself, so its buttons can
   *  read this component's state. */
  heading: PageHeading;
  mode: AllocationMode;
  items: AllocationItem[];
  warehouses: AllocationWarehouse[];
  stock: StockMap;
  action: (state: FormState, form: FormData) => Promise<FormState>;
  /** Wraps the lines in the page-specific envelope (invoiceId vs orderId). */
  buildPayload: (
    lines: { productId: string; warehouseId: string; quantity: string }[],
    note: string | undefined,
  ) => string;
  cancelHref: string;
  labels: AllocationLabels;
  /** Rendered in the action bar. A render prop so the receipt page can wrap the
   *  button in its landed-cost confirmation without this component knowing. */
  submit: (props: { disabled: boolean; pending: boolean }) => React.ReactNode;
  formId?: string;
  /** Optional extra content above the allocation rows. */
  banner?: React.ReactNode;
}) {
  const dict = useDict();
  const errors = dict.invoices.errors as Record<string, string>;

  const [state, formAction, pending] = useActionState<FormState, FormData>(action, {});

  const [rows, setRows] = useState<AllocRows>(() => initialRows({ products: items, warehouseId: warehouses.length === 1 ? warehouses[0].id : "" }));
  const [compact, setCompact] = useState(items.length > COMPACT_THRESHOLD);
  const [bulkWarehouseId, setBulkWarehouseId] = useState("");
  const [note, setNote] = useState("");
  const [noteOpen, setNoteOpen] = useState(false);

  const applyToAll = () => {
    if (!bulkWarehouseId) return;
    setRows(fillFromWarehouse({ products: items, stock, mode, warehouseId: bulkWarehouseId }));
  };

  const patchRow = (productId: string, i: number, patch: Partial<AllocRows[string][number]>) =>
    setRows((prev) => ({
      ...prev,
      [productId]: prev[productId].map((r, idx) => (idx === i ? { ...r, ...patch } : r)),
    }));

  const addRow = (productId: string, target: string) =>
    setRows((prev) => ({ ...prev, [productId]: addRemainderRow(target, prev[productId]) }));

  const removeRow = (productId: string, i: number) =>
    setRows((prev) => ({
      ...prev,
      [productId]: prev[productId].filter((_, idx) => idx !== i),
    }));

  const formError = (() => {
    const code = state.errors?.["_form"]?.[0];
    return code ? (errors[code] ?? code) : undefined;
  })();

  // Delivering is all-or-nothing and capped by stock; receiving may be partial
  // and is not. `canSubmit` owns that split — see ../allocation.ts.
  const canSubmit = canSubmitFor({
    products: items,
    rows,
    mode,
    stock: mode === "out" ? stock : undefined,
  });

  /** True when this row asks for more than the source warehouse holds. Only
   *  meaningful outbound — a receiving warehouse always has room. */
  const overStock = (productId: string, row: { warehouseId: string; quantity: string }) =>
    mode === "out" &&
    !!row.warehouseId &&
    Number(row.quantity) > stockAt(stock, productId, row.warehouseId);

  /**
   * The action bar says what to do next in words. A bare "3 / 5" and a greyed
   * button tell someone that something is wrong but not what, which is exactly
   * the complaint these screens attracted: the form refused to submit and gave
   * no reason a non-technical user could act on.
   */
  const statusLine = (() => {
    const over = items.find((p) => productStatus(p.target, rows[p.productId]) === "over");
    if (over) return { tone: "bad" as const, text: labels.statusOver.replace("{product}", over.label) };

    if (mode === "out") {
      if (canSubmit) return { tone: "good" as const, text: labels.statusReady };
      const incomplete = items.filter((p) => productStatus(p.target, rows[p.productId]) !== "complete");
      if (incomplete.length === 0 && items.some((p) => rows[p.productId].some((r) => !r.warehouseId))) {
        return { tone: "todo" as const, text: labels.statusEmpty };
      }
      // Counted in full, but more than its warehouse holds.
      const short = incomplete.length > 0 ? incomplete : items.filter((p) => rows[p.productId].some((r) => overStock(p.productId, r)));
      const named = short.slice(0, 2).map((p) => p.label);
      const rest = short.length - named.length;
      return {
        tone: "todo" as const,
        text: labels.statusRemaining.replace(
          "{products}",
          rest > 0 ? `${named.join(", ")} +${rest}` : named.join(", "),
        ),
      };
    }

    const picked = items.filter((p) => allocatedFor(rows[p.productId]) > 0);
    if (picked.length === 0 || !canSubmit) return { tone: "todo" as const, text: labels.statusEmpty };
    return { tone: "good" as const, text: labels.statusReady };
  })();

  const payload = buildPayload(toPayloadLines(rows), note.trim() || undefined);

  /** The warehouse dropdown for one allocation row. */
  const warehouseSelect = (productId: string, i: number, value: string) => (
    <Select
      value={value}
      aria-label={labels.warehouse}
      onChange={(e) => patchRow(productId, i, { warehouseId: e.target.value })}
      className={cn("w-full", CONTROL)}
    >
      <option value="" disabled>
        {labels.selectWarehouse}
      </option>
      {warehouses.map((w) => (
        <option key={w.id} value={w.id}>
          {w.name} · {labels.stock}: {stockAt(stock, productId, w.id)}
        </option>
      ))}
    </Select>
  );

  const qtyInput = (productId: string, i: number, value: string, bad: boolean) => (
    <Input
      inputMode="decimal"
      value={value}
      aria-label={labels.quantity}
      placeholder={labels.quantity}
      onChange={(e) => patchRow(productId, i, { quantity: e.target.value })}
      className={cn("w-full text-end tabular-nums", CONTROL, bad && "border-destructive")}
    />
  );

  return (
    <form id={formId} action={formAction} className="space-y-6">
      <input type="hidden" name="payload" value={payload} />

      <PageHeader {...heading} />

      {formError && <ErrorBanner>{formError}</ErrorBanner>}
      {banner}

      {/* Bulk assignment first: it is the answer for most documents, and putting
          it above the rows means the common case is one dropdown and one click
          before the user ever reads a product row. */}
      {items.length > 1 && (
        <Card>
          <CardContent className="space-y-3">
            <div>
              <Label htmlFor="bulk-warehouse" className="text-base font-semibold">
                {labels.bulkTitle}
              </Label>
              <p className="mt-0.5 text-sm text-muted-foreground">{labels.bulkHint}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Select
                id="bulk-warehouse"
                value={bulkWarehouseId}
                onChange={(e) => setBulkWarehouseId(e.target.value)}
                className={cn("w-full max-w-sm", CONTROL)}
              >
                <option value="" disabled>
                  {labels.selectWarehouse}
                </option>
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </Select>
              <Button
                type="button"
                size="lg"
                disabled={!bulkWarehouseId}
                onClick={applyToAll}
              >
                {labels.bulkApply}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {items.length > 1 && (
        <div className="flex items-center justify-end gap-1">
          <span className="me-1 text-xs text-muted-foreground">{labels.viewMode}</span>
          <ModeButton active={compact} onClick={() => setCompact(true)}>
            {labels.compact}
          </ModeButton>
          <ModeButton active={!compact} onClick={() => setCompact(false)}>
            {labels.detailed}
          </ModeButton>
        </div>
      )}

      {compact ? (
        <Card className="py-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/60 text-muted-foreground">
                <tr>
                  <th className="px-3 py-2.5 text-start font-medium">{labels.product}</th>
                  <th className="w-36 px-3 py-2.5 text-end font-medium">{labels.target}</th>
                  <th className="w-72 px-3 py-2.5 text-start font-medium">{labels.warehouse}</th>
                  <th className="w-32 px-3 py-2.5 text-end font-medium">{labels.quantity}</th>
                  <th className="w-24 px-3 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {items.map((p) => {
                  const list = rows[p.productId] ?? [];
                  const status = productStatus(p.target, list);
                  const short = remainderFor(p.target, list);

                  // One <tr> per allocation, with the product and status cells
                  // spanning the group, so a split reads as one product going to
                  // two warehouses rather than as two unrelated rows.
                  return list.map((r, i) => (
                    <tr
                      key={`${p.productId}-${i}`}
                      className={cn(
                        i === 0 ? "border-t border-foreground/10" : "border-t border-foreground/5",
                        status === "over" && "bg-destructive/5",
                      )}
                    >
                      {i === 0 && (
                        <>
                          <td className="px-3 py-2 align-middle" rowSpan={list.length}>
                            <span className="font-medium">{p.label}</span>
                            {p.hint && (
                              <span className="block text-xs text-muted-foreground tabular-nums">
                                {p.hint}
                              </span>
                            )}
                            {status !== "complete" && short > 0 && (
                              <span className="block text-xs text-warning">
                                {labels.shortBy.replace("{qty}", String(short))}
                              </span>
                            )}
                          </td>
                          <td
                            className="px-3 py-2 text-end align-middle tabular-nums"
                            rowSpan={list.length}
                          >
                            <StatusFigure
                              allocated={allocatedFor(list)}
                              target={Number(p.target)}
                              status={status}
                            />
                          </td>
                        </>
                      )}
                      <td className="px-2 py-1.5">
                        {warehouseSelect(p.productId, i, r.warehouseId)}
                        {overStock(p.productId, r) && (
                          <span className="mt-1 block text-xs text-destructive">
                            {labels.overStock
                              .replace("{qty}", String(stockAt(stock, p.productId, r.warehouseId)))
                              .replace(
                                "{warehouse}",
                                warehouses.find((w) => w.id === r.warehouseId)?.name ?? "",
                              )}
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-1.5">
                        {qtyInput(p.productId, i, r.quantity, overStock(p.productId, r))}
                      </td>
                      <td className="px-2 py-1.5">
                        <div className="flex items-center justify-end gap-0.5">
                          {i === 0 && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              aria-label={labels.add}
                              title={labels.add}
                              onClick={() => addRow(p.productId, p.target)}
                            >
                              <Plus className="size-4" />
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={labels.remove}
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
        </Card>
      ) : (
        // Detailed mode flows into more columns on a wide screen rather than
        // stretching one column across it — same reasoning as FormGrid. A
        // dropdown 1,600px wide was most of why this page read as empty.
        <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
          {items.map((p) => {
            const list = rows[p.productId] ?? [];
            const status = productStatus(p.target, list);
            const short = remainderFor(p.target, list);
            return (
              <Card key={p.productId}>
                <CardContent className="space-y-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h2 className="text-base font-semibold">{p.label}</h2>
                    <StatusFigure
                      allocated={allocatedFor(list)}
                      target={Number(p.target)}
                      status={status}
                    />
                  </div>

                  {p.hint && (
                    <p className="text-xs text-muted-foreground tabular-nums">{p.hint}</p>
                  )}

                  <div className="space-y-2">
                    {list.map((r, i) => (
                      <div key={i} className="space-y-1">
                        <div className="flex items-center gap-2">
                          <div className="min-w-0 flex-1">
                            {warehouseSelect(p.productId, i, r.warehouseId)}
                          </div>
                          <div className="w-24 shrink-0">
                            {qtyInput(p.productId, i, r.quantity, overStock(p.productId, r))}
                          </div>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={labels.remove}
                            disabled={list.length <= 1}
                            onClick={() => removeRow(p.productId, i)}
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        </div>
                        {overStock(p.productId, r) && (
                          <p className="text-xs text-destructive">
                            {labels.overStock
                              .replace("{qty}", String(stockAt(stock, p.productId, r.warehouseId)))
                              .replace(
                                "{warehouse}",
                                warehouses.find((w) => w.id === r.warehouseId)?.name ?? "",
                              )}
                          </p>
                        )}
                      </div>
                    ))}

                    {/* The shortfall and the way to fix it, in one control: the
                        new row arrives pre-filled with what is missing, so the
                        user picks a warehouse and is done. */}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => addRow(p.productId, p.target)}
                    >
                      <Plus className="size-4" />
                      {short > 0 ? labels.shortBy.replace("{qty}", String(short)) : labels.add}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Optional, so it is collapsed: it used to be the first thing on the page,
          which made the one field nobody has to fill in the one everybody read. */}
      <div>
        {noteOpen ? (
          <div className="max-w-xl space-y-2">
            <Label htmlFor="allocation-note">{labels.note}</Label>
            <Textarea
              id="allocation-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
            />
          </div>
        ) : (
          <Button type="button" variant="ghost" size="sm" onClick={() => setNoteOpen(true)}>
            <ChevronDown className="size-4" />
            {labels.addNote}
          </Button>
        )}
      </div>

      <FormActions
        hint={
          <span
            className={cn(
              "flex items-center gap-1.5 font-medium",
              statusLine.tone === "good" && "text-success",
              statusLine.tone === "bad" && "text-destructive",
              statusLine.tone === "todo" && "text-muted-foreground",
            )}
          >
            {statusLine.tone === "good" ? (
              <Check className="size-4 shrink-0" />
            ) : (
              <TriangleAlert className="size-4 shrink-0" />
            )}
            {statusLine.text}
          </span>
        }
      >
        <Link href={cancelHref} className={cn(buttonVariants({ variant: "outline", size: "lg" }))}>
          {dict.common.cancel}
        </Link>
        {submit({ disabled: !canSubmit || pending, pending })}
      </FormActions>
    </form>
  );
}

/**
 * "8 / 12" with the state said in an icon as well as a colour — colour alone
 * fails both a colour-blind user and a bad monitor, and this figure is the one
 * thing on the row that says whether the line is done.
 */
function StatusFigure({
  allocated,
  target,
  status,
}: {
  allocated: number;
  target: number;
  status: ReturnType<typeof productStatus>;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-sm font-medium tabular-nums",
        status === "over" && "text-destructive",
        status === "complete" && "text-success",
        (status === "short" || status === "empty") && "text-muted-foreground",
      )}
    >
      {allocated} / {target}
      {status === "complete" && <Check className="size-4" />}
      {status === "over" && <TriangleAlert className="size-4" />}
    </span>
  );
}
