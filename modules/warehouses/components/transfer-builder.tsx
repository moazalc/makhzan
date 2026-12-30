"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Plus, Trash2 } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { PageActions, PageHeader, type PageHeading } from "@/components/layout/page";
import {
  BuilderWorkspace,
  CatalogueBody,
  CatalogueEmpty,
  CatalogueHead,
  CatalogueRow,
  CatalogueSearch,
  CatalogueTable,
  DocBar,
  DocField,
  DocPopover,
  Panel,
  SecondaryLine,
  WIDE_COL,
  PHONE_HIDDEN,
  PhoneLine,
  PRICE_COL,
  QTY_COL,
  NAME_CELL,
} from "@/components/builder/workspace";
import { Button, buttonVariants } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Input } from "@/components/ui/input";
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
  price: string | null; // retail (or sell) price, as a string
  currency: string;
  // qty on hand per warehouse id (as strings — Decimals don't cross to client)
  stock: Record<string, string>;
};

const MAX_ROWS = 100; // cap the rendered picker; search narrows beyond this

// Same two-pane workspace as the order builders (see
// @/components/builder/workspace): catalogue on one side, the lines being built
// on the other, each scrolling inside itself so the page never does. A transfer
// carries no money, so the right-hand pane is a quantity and a remove button
// rather than the money-document line list.
export function TransferBuilder({
  heading,
  warehouses,
  products,
  locale,
  initialFromId,
}: {
  /** Page title + crumbs. The builder renders the header itself — see PageHeading. */
  heading: PageHeading;
  warehouses: WarehouseOption[];
  products: TransferProduct[];
  locale: Locale;
  /** The source warehouse — "Transfer" from a warehouse's page. Ignored unless it is one of `warehouses`. */
  initialFromId?: string;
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

  const defaultFrom =
    (initialFromId && warehouses.some((w) => w.id === initialFromId) ? initialFromId : null) ??
    warehouses.find((w) => w.isDefault)?.id ??
    "";
  const [fromId, setFromId] = useState(defaultFrom);
  const [toId, setToId] = useState("");
  const [note, setNote] = useState("");
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [lines, setLines] = useState<{ productId: string; quantity: string }[]>([]);
  // The line most recently added, so the lines pane can scroll it into view and
  // tint it — with the panes side by side it otherwise lands off-screen as soon
  // as the transfer is longer than the pane.
  const [lastAdded, setLastAdded] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const linesPane = useRef<HTMLDivElement>(null);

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
    setLastAdded(productId);
  };

  // Adding from the keyboard puts the caret back in the search box with its text
  // selected, so the next part is one lookup away: type a ref, tab to quantity,
  // Enter, type the next ref.
  const addAndResume = (productId: string) => {
    addLine(productId);
    searchRef.current?.select();
  };

  const removeLine = (productId: string) =>
    setLines((prev) => prev.filter((l) => l.productId !== productId));

  useEffect(() => {
    if (!lastAdded) return;
    linesPane.current
      ?.querySelector(`[data-line="${CSS.escape(lastAdded)}"]`)
      ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [lastAdded]);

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
    <form action={formAction} className="flex flex-col gap-3">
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

      {formError && <ErrorBanner>{formError}</ErrorBanner>}

      {/* Route and note on one bar. They are set once and then never touched,
          so they no longer take three full-width rows above the picker. */}
      <DocBar>
        <DocField label={t.from} htmlFor="fromWarehouse" className="w-full sm:w-64">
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
        </DocField>

        <DocField label={t.to} htmlFor="toWarehouse" className="w-full sm:w-64">
          <Select id="toWarehouse" value={toId} onChange={(e) => setToId(e.target.value)}>
            <option value="" disabled>
              {t.selectTo}
            </option>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id} disabled={w.id === fromId}>
                {w.ref} · {w.name}
              </option>
            ))}
          </Select>
        </DocField>

        <DocPopover label={t.note} summary={note.trim() || undefined} filled={Boolean(note.trim())}>
          <Textarea
            id="transfer-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={4}
            placeholder={t.note}
          />
        </DocPopover>

        {sameWarehouse && (
          <p className="self-center text-sm text-destructive">{errors.SAME_WAREHOUSE}</p>
        )}
      </DocBar>

      <BuilderWorkspace
        tabs={{ catalogue: t.catalogue, order: t.lines, count: lines.length }}
        catalogue={
          <Panel
            title={t.catalogue}
            meta={
              !fromId ? (
                <span className="text-xs text-warning">{t.selectFromFirst}</span>
              ) : (
                <span className="text-xs text-muted-foreground">{t.pickHint}</span>
              )
            }
            toolbar={
              <CatalogueSearch
                inputRef={searchRef}
                value={q}
                onValueChange={setQ}
                placeholder={t.searchPlaceholder}
                loading={false}
              />
            }
            footer={
              <p className="px-3 py-1.5 text-xs text-muted-foreground tabular-nums">
                {filtered.length}
              </p>
            }
          >
            <CatalogueTable>
              <CatalogueHead>
                <th className={cn(PHONE_HIDDEN, "w-20 text-start")}>{pc.ref}</th>
                <th className="text-start">{pc.label}</th>
                <th className={cn(WIDE_COL, "text-start")}>{pc.alternativeNumber}</th>
                <th className={cn(WIDE_COL, "text-start")}>{pc.oemNumber}</th>
                <th className={cn(WIDE_COL, "text-start")}>{pc.manufacturer}</th>
                <th className={cn(WIDE_COL, "text-start")}>{pc.carName}</th>
                <th className={cn(PHONE_HIDDEN, "w-24 text-end")}>{pc.retailPrice}</th>
                <th className={cn(PRICE_COL, "text-end")}>{t.available}</th>
                <th className={cn(QTY_COL, "text-end")}>{t.quantity}</th>
                <th className="w-10" />
              </CatalogueHead>
              <CatalogueBody>
                {filtered.length === 0 ? (
                  <CatalogueEmpty colSpan={10}>{dict.dataTable.empty}</CatalogueEmpty>
                ) : (
                  filtered.map((p) => {
                    const avail = availableAt(p.id);
                    const qty = draft[p.id] ?? "";
                    const invalid = qty !== "" && (Number(qty) <= 0 || Number(qty) > avail);
                    const disabled = !fromId || avail <= 0 || qty === "" || invalid;
                    return (
                      <CatalogueRow key={p.id} selected={inLine(p.id)}>
                        <td className={cn(PHONE_HIDDEN, "font-mono text-xs text-muted-foreground")}>{p.ref}</td>
                        <td className={NAME_CELL}>
                          <span className="block truncate" title={p.label}>
                            {p.label}
                          </span>
                          <SecondaryLine
                            values={[
                              p.alternativeNumber,
                              p.oemNumber,
                              p.manufacturer,
                              p.carName,
                            ]}
                          />
                          <PhoneLine>
                            <span className="font-mono">{p.ref}</span>
                            <span>{formatMoney(p.price, p.currency, locale)}</span>
                          </PhoneLine>
                        </td>
                        <td className={cn(WIDE_COL, "font-mono text-xs text-muted-foreground")}>
                          <bdi dir="ltr">{p.alternativeNumber ?? "—"}</bdi>
                        </td>
                        <td className={cn(WIDE_COL, "font-mono text-xs text-muted-foreground")}>
                          <bdi dir="ltr">{p.oemNumber ?? "—"}</bdi>
                        </td>
                        <td className={cn(WIDE_COL, "text-muted-foreground")}>
                          {p.manufacturer ?? "—"}
                        </td>
                        <td className={cn(WIDE_COL, "text-muted-foreground")}>
                          {p.carName ?? "—"}
                        </td>
                        <td className={cn(PHONE_HIDDEN, "text-end tabular-nums")}>
                          {formatMoney(p.price, p.currency, locale)}
                        </td>
                        <td className="text-end tabular-nums">
                          <span
                            className={cn(
                              "font-medium",
                              avail <= 0 ? "text-destructive" : "text-success",
                            )}
                          >
                            {avail}{" "}
                            <span className="text-xs text-muted-foreground">
                              {unitLabel(p.unit)}
                            </span>
                          </span>
                        </td>
                        <td>
                          <Input
                            type="text"
                            inputMode="decimal"
                            value={qty}
                            disabled={!fromId || avail <= 0}
                            aria-label={t.quantity}
                            onChange={(e) =>
                              setDraft((d) => ({ ...d, [p.id]: e.target.value }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                addAndResume(p.id);
                              }
                            }}
                            className={cn(
                              "text-end tabular-nums",
                              invalid && "border-destructive",
                            )}
                            aria-invalid={invalid}
                          />
                        </td>
                        <td className="text-end">
                          <Button
                            type="button"
                            variant="outline"
                            size="icon-sm"
                            aria-label={t.add}
                            disabled={disabled}
                            onClick={() => addLine(p.id)}
                          >
                            <Plus className="size-4" />
                          </Button>
                        </td>
                      </CatalogueRow>
                    );
                  })
                )}
              </CatalogueBody>
            </CatalogueTable>
          </Panel>
        }
        order={
          <Panel
            title={t.lines}
            meta={
              lines.length > 0 && (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {lines.length}
                </span>
              )
            }
          >
            {lines.length === 0 ? (
              <p className="px-4 py-12 text-center text-sm text-muted-foreground">
                {t.noLines}
              </p>
            ) : (
              <div ref={linesPane}>
                <table className="w-full text-sm">
                  {/* Opaque, not translucent: rows scroll underneath it. */}
                  <thead className="sticky top-0 z-10 bg-card text-xs text-muted-foreground [&_th]:border-b [&_th]:border-foreground/10 [&_th]:px-3 [&_th]:py-2 [&_th]:font-medium">
                    <tr>
                      <th className="text-start">{pc.label}</th>
                      <th className="w-32 text-end">{t.quantity}</th>
                      <th className="w-10" />
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((line) => {
                      const p = productById.get(line.productId);
                      if (!p) return null;
                      const over = Number(line.quantity) > availableAt(line.productId);
                      return (
                        <tr
                          key={line.productId}
                          data-line={line.productId}
                          className={cn(
                            "border-t border-foreground/5",
                            line.productId === lastAdded && "bg-primary/5",
                          )}
                        >
                          <td className="px-3 py-2">
                            <span className="font-mono text-xs text-muted-foreground">
                              {p.ref}
                            </span>{" "}
                            {p.label}
                            {over && (
                              <span className="ms-2 text-xs text-destructive">
                                {errors.INSUFFICIENT_STOCK}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-end tabular-nums">
                            <span className={over ? "text-destructive" : ""}>
                              {line.quantity} {unitLabel(p.unit)}
                            </span>
                          </td>
                          <td className="px-1 py-2 text-end">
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
          </Panel>
        }
      />
    </form>
  );
}
