"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { Plus, Search } from "lucide-react";
import { useDict, useMainCurrency } from "@/components/providers/i18n-provider";
import { toast } from "@/components/ui/toast";
import { ErrorBanner } from "@/components/ui/error-banner";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { formatMoney } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";
import { cn } from "@/lib/utils";
import { receiveStockAction, type StockFormState } from "../actions";

export type ProductOption = {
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
};

const MAX_ROWS = 100; // cap the rendered picker; search narrows beyond this

export function ReceiveStockDialog({
  warehouseId,
  warehouseName,
  products,
  locale,
}: {
  warehouseId: string;
  warehouseName: string;
  products: ProductOption[];
  locale: Locale;
}) {
  const dict = useDict();
  const mainCurrency = useMainCurrency();
  const t = dict.warehouses;
  const pc = dict.products.columns; // shared product-column labels
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [productId, setProductId] = useState("");

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = s
      ? products.filter((p) =>
          [p.label, p.ref, p.oemNumber, p.alternativeNumber, p.manufacturer, p.carName].some(
            (v) => v?.toLowerCase().includes(s),
          ),
        )
      : products;
    return list.slice(0, MAX_ROWS);
  }, [q, products]);
  const [state, formAction, pending] = useActionState<StockFormState, FormData>(
    receiveStockAction,
    {},
  );
  const handled = useRef(false);

  useEffect(() => {
    if (state.ok && !handled.current) {
      handled.current = true;
      setOpen(false);
      setProductId("");
      setQ("");
      toast.success(t.receive.success);
    }
    if (!state.ok) handled.current = false;
  }, [state.ok, t.receive.success]);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (t.errors as Record<string, string>)[code] ?? code;
  };
  const formError = err("_form");

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setProductId("");
          setQ("");
        }
      }}
    >
      <DialogTrigger render={<Button size="sm" />}>
        <Plus />
        {t.receive.trigger}
      </DialogTrigger>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t.receive.title}</DialogTitle>
          <DialogDescription>{warehouseName}</DialogDescription>
        </DialogHeader>

        <form action={formAction} className="space-y-4">
          <input type="hidden" name="warehouseId" value={warehouseId} />

          {formError && (
            <ErrorBanner>{formError}</ErrorBanner>
          )}

          <div className="space-y-2">
            <Label>{t.receive.product}</Label>
            <input type="hidden" name="productId" value={productId} />

            <div className="relative">
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={t.transfer.searchPlaceholder}
                className="ps-9"
                autoComplete="off"
              />
            </div>

            <div className="max-h-72 overflow-auto rounded-lg ring-1 ring-foreground/10">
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
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((p) => {
                    const selected = p.id === productId;
                    return (
                      <tr
                        key={p.id}
                        onClick={() => setProductId(p.id)}
                        aria-selected={selected}
                        className={cn(
                          "cursor-pointer border-t border-foreground/5 transition-colors hover:bg-muted/40",
                          selected && "bg-primary/10 hover:bg-primary/10",
                        )}
                      >
                        <td className="px-3 py-2 font-mono text-xs text-muted-foreground">{p.ref}</td>
                        <td className="px-3 py-2">{p.label}</td>
                        <td className="px-3 py-2 font-mono text-xs text-muted-foreground">
                          <bdi dir="ltr">{p.alternativeNumber ?? "—"}</bdi>
                        </td>
                        <td className="px-3 py-2 font-mono text-xs text-muted-foreground">
                          <bdi dir="ltr">{p.oemNumber ?? "—"}</bdi>
                        </td>
                        <td className="px-3 py-2 text-muted-foreground">{p.manufacturer ?? "—"}</td>
                        <td className="px-3 py-2 text-muted-foreground">{p.carName ?? "—"}</td>
                        <td className="px-3 py-2 text-end tabular-nums">
                          {formatMoney(p.price, p.currency, locale)}
                        </td>
                      </tr>
                    );
                  })}
                  {filtered.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-3 py-8 text-center text-muted-foreground">
                        {dict.dataTable.empty}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {err("productId") && (
              <p className="text-sm text-destructive">{err("productId")}</p>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="receive-quantity">{t.receive.quantity}</Label>
              <Input
                id="receive-quantity"
                name="quantity"
                type="text"
                inputMode="decimal"
                className="text-end tabular-nums"
                autoComplete="off"
              />
              {err("quantity") && (
                <p className="text-sm text-destructive">{err("quantity")}</p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="receive-unitCost">{t.receive.unitCost} ({mainCurrency})</Label>
              <Input
                id="receive-unitCost"
                name="unitCost"
                type="text"
                inputMode="decimal"
                className="text-end tabular-nums"
                autoComplete="off"
              />
              {err("unitCost") && (
                <p className="text-sm text-destructive">{err("unitCost")}</p>
              )}
            </div>
          </div>

          <Label className="flex items-center gap-2 font-normal">
            <Checkbox name="initial" value="on" />
            {t.receive.initial}
          </Label>

          <div className="space-y-2">
            <Label htmlFor="receive-reason">{t.receive.reason}</Label>
            <Textarea id="receive-reason" name="reason" rows={2} />
          </div>

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {dict.common.cancel}
            </DialogClose>
            <Button type="submit" disabled={pending}>
              {t.receive.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
