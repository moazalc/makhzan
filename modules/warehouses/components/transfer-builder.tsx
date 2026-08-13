"use client";

import { useActionState, useMemo, useState } from "react";
import Link from "next/link";
import { Plus, Trash2, Search } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { PageActions, PageHeader, type PageHeading } from "@/components/layout/page";
import { Button, buttonVariants } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatMoney } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
import { cn } from "@/lib/utils";
import { createTransferAction, type FormState } from "../actions";

export type WarehouseOption = { id: string; ref: string; name: string; isDefault: boolean };
export type TransferProduct = {
  id: string;
  ref: string;
  label: string;
  unit: string;
  oemNumber: string | null;
  alternativeNumber: string | null;
  carName: string | null;
  manufacturer: string | null;
  price: string; // retail (or sell) price, as a string
  currency: string;
  // qty on hand per warehouse id (as strings — Decimals don't cross to client)
  stock: Record<string, string>;
};

const MAX_ROWS = 100; // cap the rendered picker; search narrows beyond this

export function TransferBuilder({
  heading,
  warehouses,
  products,
  locale,
}: {
  /** Page title + crumbs. The builder renders the header itself — see PageHeading. */
  heading: PageHeading;
  warehouses: WarehouseOption[];
  products: TransferProduct[];
  locale: Locale;
}) {
  const dict = useDict();
  const t = dict.warehouses.transfer;
  const pc = dict.products.columns; // shared product-column labels (OEM/alt/mfr)
  const errors = dict.warehouses.errors;
  const unitLabel = (u: string) =>
    (dict.products.unit as Record<string, string>)[u] ?? "";

  const [state, formAction, pending] = useActionState<FormState, FormData>(
    createTransferAction,
    {},
  );

  const defaultFrom = warehouses.find((w) => w.isDefault)?.id ?? "";
  const [fromId, setFromId] = useState(defaultFrom);
  const [toId, setToId] = useState("");
  const [note, setNote] = useState("");
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [lines, setLines] = useState<{ productId: string; quantity: string }[]>([]);

  const productById = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products],
  );

  const availableAt = (productId: string) =>
    Number(productById.get(productId)?.stock[fromId] ?? 0);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = s
      ? products.filter((p) =>
          [p.label, p.ref, p.oemNumber, p.alternativeNumber, p.manufacturer]
            .some((v) => v?.toLowerCase().includes(s)),
        )
      : products;
    return list.slice(0, MAX_ROWS);
  }, [q, products]);

  const inLine = (productId: string) =>
    lines.some((l) => l.productId === productId);

  const addLine = (productId: string) => {
    const qty = draft[productId];
    if (!fromId || !qty || Number(qty) <= 0) return;
    if (Number(qty) > availableAt(productId)) return;
    setLines((prev) => {
      const i = prev.findIndex((l) => l.productId === productId);
      if (i >= 0) {
        const copy = [...prev];
        copy[i] = { productId, quantity: qty };
        return copy;
      }
      return [...prev, { productId, quantity: qty }];
    });
    setDraft((d) => ({ ...d, [productId]: "" }));
  };

  const removeLine = (productId: string) =>
    setLines((prev) => prev.filter((l) => l.productId !== productId));

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (errors as Record<string, string>)[code] ?? code;
  };
  const formError = err("_form");

  const sameWarehouse = Boolean(fromId && toId && fromId === toId);
  const canSubmit = Boolean(fromId && toId && !sameWarehouse && lines.length > 0);

  const payload = JSON.stringify({
    fromWarehouseId: fromId,
    toWarehouseId: toId,
    note: note.trim() || undefined,
    lines,
  });

  return (
    <form action={formAction} className="space-y-8">
      <input type="hidden" name="payload" value={payload} />

      {/* Header rendered here — its buttons read this component's state. */}
      <PageHeader
        {...heading}
        actions={
          <PageActions
            secondary={
              <Link
                href="/products/warehouses"
                className={cn(buttonVariants({ variant: "outline" }))}
              >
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

      {formError && (
        <ErrorBanner>{formError}</ErrorBanner>
      )}

      {/* Route: from → to */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="fromWarehouse">{t.from}</Label>
          <Select
            id="fromWarehouse"
            value={fromId}
            onChange={(e) => setFromId(e.target.value)}
          >
            <option value="" disabled>
              {t.selectFrom}
            </option>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.ref} · {w.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="toWarehouse">{t.to}</Label>
          <Select
            id="toWarehouse"
            value={toId}
            onChange={(e) => setToId(e.target.value)}
          >
            <option value="" disabled>
              {t.selectTo}
            </option>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id} disabled={w.id === fromId}>
                {w.ref} · {w.name}
              </option>
            ))}
          </Select>
          {sameWarehouse && (
            <p className="text-sm text-destructive">{errors.SAME_WAREHOUSE}</p>
          )}
        </div>
      </div>

      {/* Note sits with the document-level fields, above the picker. */}
      <div className="max-w-xl space-y-2">
        <Label htmlFor="transfer-note">{t.note}</Label>
        <Textarea
          id="transfer-note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
        />
      </div>

      {/* Selected lines */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold">{t.lines}</h2>
        {lines.length === 0 ? (
          <p className="rounded-lg border border-dashed border-foreground/15 px-3 py-6 text-center text-sm text-muted-foreground">
            {t.noLines}
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg ring-1 ring-foreground/10">
            <table className="w-full text-sm">
              <tbody>
                {lines.map((line) => {
                  const p = productById.get(line.productId);
                  if (!p) return null;
                  const over = Number(line.quantity) > availableAt(line.productId);
                  return (
                    <tr key={line.productId} className="border-t border-foreground/5 first:border-t-0">
                      <td className="px-3 py-2">
                        <span className="font-mono text-xs text-muted-foreground">{p.ref}</span>{" "}
                        {p.label}
                      </td>
                      <td className="px-3 py-2 text-end tabular-nums">
                        <span className={over ? "text-destructive" : ""}>
                          {line.quantity} {unitLabel(p.unit)}
                        </span>
                        {over && (
                          <span className="ms-2 text-xs text-destructive">
                            {errors.INSUFFICIENT_STOCK}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-end">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t.remove}
                          onClick={() => removeLine(line.productId)}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Product picker */}
      <section className="space-y-3">
        <div>
          <h2 className="text-sm font-semibold">{t.pickProducts}</h2>
          <p className="text-xs text-muted-foreground">
            {fromId ? t.pickHint : t.selectFromFirst}
          </p>
        </div>

        <div className="relative max-w-sm">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t.searchPlaceholder}
            className="ps-9"
          />
        </div>

        <div className="max-h-96 overflow-y-auto rounded-lg ring-1 ring-foreground/10">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-muted/80 text-muted-foreground backdrop-blur">
              <tr>
                <th className="px-3 py-2 text-start font-medium">{pc.ref}</th>
                <th className="px-3 py-2 text-start font-medium">{pc.label}</th>
                <th className="px-3 py-2 text-start font-medium">{pc.alternativeNumber}</th>
                <th className="px-3 py-2 text-start font-medium">{pc.oemNumber}</th>
                <th className="px-3 py-2 text-start font-medium">{pc.manufacturer}</th>
                <th className="px-3 py-2 text-start font-medium">{pc.carName}</th>
                <th className="px-3 py-2 text-end font-medium">{pc.retailPrice}</th>
                <th className="px-3 py-2 text-end font-medium">{t.available}</th>
                <th className="w-40 px-3 py-2 text-end font-medium">{t.quantity}</th>
                <th className="w-12 px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {filtered.map((p) => {
                const avail = availableAt(p.id);
                const qty = draft[p.id] ?? "";
                const invalid = qty !== "" && (Number(qty) <= 0 || Number(qty) > avail);
                const disabled = !fromId || avail <= 0 || qty === "" || invalid;
                return (
                  <tr
                    key={p.id}
                    className={cn(
                      "border-t border-foreground/5",
                      inLine(p.id) && "bg-muted/40",
                    )}
                  >
                    <td className="px-3 py-2 font-mono text-xs text-muted-foreground">{p.ref}</td>
                    <td className="px-3 py-2">{p.label}</td>
                    <td className="px-3 py-2 font-mono text-xs text-muted-foreground">
                      {p.alternativeNumber ?? "—"}
                    </td>
                    <td className="px-3 py-2 font-mono text-xs text-muted-foreground">
                      {p.oemNumber ?? "—"}
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {p.manufacturer ?? "—"}
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {p.carName ?? "—"}
                    </td>
                    <td className="px-3 py-2 text-end tabular-nums">
                      {formatMoney(p.price, p.currency, locale)}
                    </td>
                    <td className="px-3 py-2 text-end tabular-nums">
                      <span
                        className={cn(
                          "font-medium",
                          avail <= 0
                            ? "text-destructive"
                            : "text-success",
                        )}
                      >
                        {avail} <span className="text-xs text-muted-foreground">{unitLabel(p.unit)}</span>
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <Input
                        type="text"
                        inputMode="decimal"
                        value={qty}
                        disabled={!fromId || avail <= 0}
                        onChange={(e) =>
                          setDraft((d) => ({ ...d, [p.id]: e.target.value }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            addLine(p.id);
                          }
                        }}
                        className={cn(
                          "text-end tabular-nums",
                          invalid && "border-destructive",
                        )}
                        aria-invalid={invalid}
                      />
                    </td>
                    <td className="px-3 py-2 text-end">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t.add}
                        disabled={disabled}
                        onClick={() => addLine(p.id)}
                      >
                        <Plus className="size-4" />
                      </Button>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={10} className="px-3 py-8 text-center text-muted-foreground">
                    {dict.dataTable.empty}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

    </form>
  );
}
