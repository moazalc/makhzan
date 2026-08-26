"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { useI18n } from "@/components/providers/i18n-provider";
import { toast } from "@/components/ui/toast";
import { ErrorBanner } from "@/components/ui/error-banner";
import {
  Dialog,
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
import { Select } from "@/components/ui/select";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { adjustStockAction, type StockFormState } from "../actions";

const REASON_CODES = [
  "DAMAGE",
  "LOSS",
  "THEFT",
  "RECOUNT",
  "EXPIRY",
  "CORRECTION",
  "OPENING",
] as const;

// Controlled dialog — the caller (StockRowActions, or the product page's
// Warehouses tab) owns `open`, since it's launched from a menu or a button.
export function AdjustStockDialog({
  productId,
  warehouseId,
  productLabel,
  currentQty,
  open,
  onOpenChange,
}: {
  productId: string;
  warehouseId: string;
  productLabel: string;
  /** The on-hand figure, as a raw decimal string — see the preview below. */
  currentQty: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { dict, locale } = useI18n();
  const t = dict.warehouses;
  const [state, formAction, pending] = useActionState<StockFormState, FormData>(
    adjustStockAction,
    {},
  );
  const handled = useRef(false);

  // Direction has NO default. A pre-selected side is a side someone can fall
  // through without meaning to, which is the whole failure this control exists
  // to prevent — so submit stays disabled until it is stated.
  const [direction, setDirection] = useState<"INCREASE" | "DECREASE" | null>(null);
  const [amount, setAmount] = useState("");

  // Reset between openings: a dialog that reopens holding the last correction's
  // direction is the same trap as a default. Adjusted during RENDER on the
  // open→closed→open edge (React's documented pattern for state derived from a
  // prop change) rather than in an effect, which would paint the stale values
  // for a frame before clearing them.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setDirection(null);
      setAmount("");
    }
  }

  useEffect(() => {
    if (state.ok && !handled.current) {
      handled.current = true;
      onOpenChange(false);
      toast.success(t.adjust.success);
    }
    if (!state.ok) handled.current = false;
  }, [state.ok, t.adjust.success, onOpenChange]);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (t.errors as Record<string, string>)[code] ?? code;
  };
  const formError = err("_form");

  // "120 → 117", live. The number someone is about to commit, shown before they
  // commit it: a difference typed into a box is easy to get wrong in the head,
  // and this turns that mistake from a silent one into a visible one.
  const current = Number(currentQty);
  const typed = Number(amount);
  const valid = Number.isFinite(typed) && typed > 0 && direction !== null;
  const resulting = valid
    ? direction === "DECREASE"
      ? current - typed
      : current + typed
    : null;
  const show = (n: number) => formatNumber(n, locale, { maximumFractionDigits: 3 });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.adjust.title}</DialogTitle>
          <DialogDescription>
            {productLabel} · {show(current)}
          </DialogDescription>
        </DialogHeader>

        <form action={formAction} className="space-y-4">
          <input type="hidden" name="productId" value={productId} />
          <input type="hidden" name="warehouseId" value={warehouseId} />
          <input type="hidden" name="direction" value={direction ?? ""} />

          {formError && <ErrorBanner>{formError}</ErrorBanner>}

          <div className="space-y-2">
            <Label>{t.adjust.direction}</Label>
            <div
              className="grid grid-cols-2 gap-2"
              role="group"
              aria-label={t.adjust.direction}
            >
              {(
                [
                  { value: "INCREASE", label: t.adjust.increase, Icon: Plus },
                  { value: "DECREASE", label: t.adjust.decrease, Icon: Minus },
                ] as const
              ).map(({ value, label, Icon }) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={direction === value}
                  onClick={() => setDirection(value)}
                  className={cn(
                    "flex items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-medium ring-1 transition-colors",
                    direction === value
                      ? value === "DECREASE"
                        ? "bg-destructive text-white ring-destructive"
                        : "bg-primary text-primary-foreground ring-primary"
                      : "text-muted-foreground ring-foreground/10 hover:text-foreground",
                  )}
                >
                  <Icon className="size-4" />
                  {label}
                </button>
              ))}
            </div>
            {err("direction") && (
              <p className="text-sm text-destructive">{err("direction")}</p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="adjust-quantity">{t.adjust.quantity}</Label>
            <Input
              id="adjust-quantity"
              name="quantity"
              type="text"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="text-end tabular-nums"
              autoComplete="off"
            />
            {err("quantity") ? (
              <p className="text-sm text-destructive">{err("quantity")}</p>
            ) : (
              <p className="text-xs text-muted-foreground">{t.adjust.quantityHint}</p>
            )}
          </div>

          {resulting !== null && (
            <p className="rounded-md bg-muted px-3 py-2 text-sm tabular-nums">
              <span className="text-muted-foreground">{t.adjust.resulting}</span>{" "}
              {show(current)} <span aria-hidden>→</span>{" "}
              <span
                className={cn(
                  "font-medium",
                  resulting < 0 && "text-destructive",
                )}
              >
                {show(resulting)}
              </span>
            </p>
          )}

          <div className="space-y-2">
            <Label htmlFor="adjust-reason-code">{t.adjust.reasonCode}</Label>
            <Select id="adjust-reason-code" name="reasonCode" defaultValue="">
              <option value="" disabled>
                {t.adjust.reasonCodePlaceholder}
              </option>
              {REASON_CODES.map((code) => (
                <option key={code} value={code}>
                  {t.adjust.reasons[code]}
                </option>
              ))}
            </Select>
            {err("reasonCode") && (
              <p className="text-sm text-destructive">{err("reasonCode")}</p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="adjust-reason">{t.adjust.reason}</Label>
            <Textarea id="adjust-reason" name="reason" rows={2} />
            {err("reason") ? (
              <p className="text-sm text-destructive">{err("reason")}</p>
            ) : (
              <p className="text-xs text-muted-foreground">{t.adjust.reasonHint}</p>
            )}
          </div>

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {dict.common.cancel}
            </DialogClose>
            <Button type="submit" disabled={pending || direction === null}>
              {t.adjust.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
