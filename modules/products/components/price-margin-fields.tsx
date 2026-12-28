"use client";

import { useState } from "react";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { useDict, useMainCurrency } from "@/components/providers/i18n-provider";

// ---------------------------------------------------------------------------
// Price and margin, as two views of ONE thing.
//
// Type a margin and the price follows; type a price and the margin follows.
// That reciprocity is what stops a product from claiming a policy it isn't
// following — the state every hand-typed price used to leave behind, and the
// reason "what are we making on this part?" had no answer.
//
// The arithmetic here MIRRORS modules/products/pricing.ts rather than importing
// it: that module is server-only ("server-only" is imported by its consumers)
// and speaks Prisma.Decimal, which has no place in a form. The server
// reconciles whatever is submitted anyway (see reconcileMargin), so this is a
// live preview of a decision the service makes authoritatively — the field can
// lag, it can never disagree.
// ---------------------------------------------------------------------------

/** Mirrors priceFromMargin(): cost x (1 + pct/100), rounded to the cent (main currency) or a whole unit. */
function priceFrom(cost: number, marginPct: number, dp: number): string {
  const f = 10 ** dp;
  return String(Math.round(cost * (1 + marginPct / 100) * f) / f);
}

/** Mirrors marginFromPrice(), to the same three decimals the column holds. */
function marginFrom(cost: number, price: number): string {
  const pct = ((price - cost) / cost) * 100;
  // Trailing zeros stripped: 30.000 reads as a number someone computed, 30 as
  // a number someone chose.
  return String(Number(pct.toFixed(3)));
}

const num = (v: string): number | null => {
  const t = v.trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

type Labels = {
  price: string;
  margin: string;
  priceError?: string;
  marginError?: string;
};

/**
 * One tier: its price box and its margin box, kept in step.
 *
 * `cost` is the live value of the cost field, so editing cost re-prices the
 * preview immediately rather than waiting for a save.
 */
function Tier({
  priceId,
  marginId,
  labels,
  cost,
  dp,
  initialPrice,
  initialMargin,
}: {
  priceId: string;
  marginId: string;
  labels: Labels;
  cost: number | null;
  /** Price decimals: 2 for a main-currency product, whole units otherwise. */
  dp: number;
  initialPrice: string;
  initialMargin: string;
}) {
  const [price, setPrice] = useState(initialPrice);
  const [margin, setMargin] = useState(initialMargin);

  // With no cost there is nothing to convert between, so the two boxes simply
  // stop talking to each other rather than showing a made-up number. A margin
  // over nothing is unknown, not zero.
  const linked = cost != null && cost > 0;

  const onPrice = (next: string) => {
    setPrice(next);
    const p = num(next);
    if (linked && p != null) setMargin(marginFrom(cost, p));
  };

  const onMargin = (next: string) => {
    setMargin(next);
    const m = num(next);
    if (linked && m != null) setPrice(priceFrom(cost, m, dp));
  };

  return (
    // The pair is bound together in its own box because the parent grid
    // reflows from two columns to four across breakpoints — laid out as loose
    // cells, a price and the margin that produces it end up on different rows
    // at some widths, which is exactly the pairing the feature is about.
    <div className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg ring-1 ring-foreground/10 p-3">
      <Field id={priceId} label={labels.price} error={labels.priceError}>
        <Input
          id={priceId}
          name={priceId}
          type="text"
          inputMode="decimal"
          className="text-end tabular-nums"
          value={price}
          onChange={(e) => onPrice(e.target.value)}
        />
      </Field>
      <Field id={marginId} label={labels.margin} error={labels.marginError}>
        <Input
          id={marginId}
          name={marginId}
          type="text"
          inputMode="decimal"
          className="text-end tabular-nums"
          value={margin}
          onChange={(e) => onMargin(e.target.value)}
        />
      </Field>
    </div>
  );
}

export function PriceMarginFields({
  initial,
  errors,
  currency,
  perMain,
}: {
  /** The list currency chosen on the form: what both prices are in. */
  currency: string;
  /** Today's rate for it, "1 main = N"; null when none is on file. */
  perMain: string | null;
  initial: {
    costPriceMain: string;
    sellPrice: string;
    retailPrice: string;
    bulkMarginPct: string;
    retailMarginPct: string;
    priceLocked: boolean;
  };
  errors: (field: string) => string | undefined;
}) {
  const dict = useDict();
  const t = dict.products;
  const mainCurrency = useMainCurrency();
  const [cost, setCost] = useState(initial.costPriceMain);
  // The cost is typed in the main currency and the prices are in the list
  // currency, so the margin compares them in the list currency.
  const typed = num(cost);
  const rate = currency === mainCurrency ? 1 : num(perMain ?? "");
  const parsedCost = typed != null && rate != null ? typed * rate : null;
  const dp = currency === mainCurrency ? 2 : 0;

  return (
    <div className="grid gap-5 sm:col-span-full sm:grid-cols-2 lg:grid-cols-3">
      {/* Always the main currency, whatever `currency` says — that field prices the
          product, this one records what it cost us. Editing it here re-prices
          both tiers live, which is the quickest way to see what a margin means. */}
      <Field
        id="costPriceMain"
        label={t.fields.costPrice.replace("{currency}", mainCurrency)}
        hint={t.costPriceHint}
        error={errors("costPriceMain")}
      >
        <Input
          id="costPriceMain"
          name="costPriceMain"
          type="text"
          inputMode="decimal"
          className="text-end tabular-nums"
          value={cost}
          onChange={(e) => setCost(e.target.value)}
        />
      </Field>

      <Tier
        priceId="sellPrice"
        marginId="bulkMarginPct"
        cost={parsedCost}
        dp={dp}
        initialPrice={initial.sellPrice}
        initialMargin={initial.bulkMarginPct}
        labels={{
          price: t.fields.sellPrice,
          margin: t.fields.bulkMarginPct,
          priceError: errors("sellPrice"),
          marginError: errors("bulkMarginPct"),
        }}
      />
      <Tier
        priceId="retailPrice"
        marginId="retailMarginPct"
        cost={parsedCost}
        dp={dp}
        initialPrice={initial.retailPrice}
        initialMargin={initial.retailMarginPct}
        labels={{
          price: t.fields.retailPrice,
          margin: t.fields.retailMarginPct,
          priceError: errors("retailPrice"),
          marginError: errors("retailMarginPct"),
        }}
      />

      <div className="space-y-2 sm:col-span-full">
        <Label className="flex items-center gap-2">
          <Checkbox name="priceLocked" defaultChecked={initial.priceLocked} />
          <span className="text-sm">{t.fields.priceLocked}</span>
        </Label>
        <p className="text-xs text-muted-foreground">{t.pricing.hints.margin}</p>
      </div>
    </div>
  );
}
