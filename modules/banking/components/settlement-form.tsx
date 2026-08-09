"use client";

import { useActionState, useMemo, useState } from "react";
import Link from "next/link";
import { useDict } from "@/components/providers/i18n-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { FormActions, FormError, FormGrid, FormSection } from "@/components/layout/form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RateField } from "@/components/ui/rate-field";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { CURRENCIES } from "@/lib/currencies";
import { cn } from "@/lib/utils";
import { createPartySettlementAction, type FormState } from "../actions";

export type PartyOption = { id: string; code: string; name: string };

/**
 * Record a settlement between two parties.
 *
 * The form is two symmetric legs rather than a "kind" picker, because حوالة and
 * مقاصة are the same operation — see the note on `createPartySettlement`. The
 * headings say what each leg does to US ("gives up" / "receives") rather than
 * naming the ledger mechanics, because "which party stops owing" is the
 * question the person filling this in is actually answering.
 *
 * There is no `toAmount` input: it is `fromAmount × rate`, and letting someone
 * type both invites a settlement whose two legs disagree.
 */
export function SettlementForm({
  parties,
  dailyRates,
}: {
  parties: PartyOption[];
  /** Today's rate per currency code, for prefilling. Null where none is on file. */
  dailyRates: Record<string, string | null>;
}) {
  const dict = useDict();
  const t = dict.banking;
  const s = t.settlement;
  const [state, formAction, pending] = useActionState<FormState, FormData>(
    createPartySettlementAction,
    {},
  );

  // Both parties start UNSET, unlike the transfer form which preselects the
  // first two accounts. A transfer between the wrong accounts can be reversed;
  // a settlement cannot (docs/gaps.md), so the happy path must not be able to
  // post one between two parties nobody chose. Zod's `min(1)` rejects "".
  const [fromPartyId, setFromPartyId] = useState("");
  const [toPartyId, setToPartyId] = useState("");
  const [fromCurrency, setFromCurrency] = useState("LYD");
  const [toCurrency, setToCurrency] = useState("LYD");
  // The common case by far: a customer's debt settles a vendor's. Defaulting to
  // it means the ordinary settlement needs no thought about sides.
  const [fromDirection, setFromDirection] = useState("RECEIVABLE");
  const [toDirection, setToDirection] = useState("PAYABLE");
  const [fromAmount, setFromAmount] = useState("");
  const [rate, setRate] = useState("");

  // The day's cross rate between the two leg currencies, via base — only a
  // starting suggestion, since the whole point is that the parties agreed one.
  const crossRate = useMemo(() => {
    if (fromCurrency === toCurrency) return null;
    const a = dailyRates[fromCurrency];
    const b = dailyRates[toCurrency];
    if (!a || !b || Number(b) === 0) return null;
    return String(Number(a) / Number(b));
  }, [fromCurrency, toCurrency, dailyRates]);

  const err = (field: string) => {
    const code = state.errors?.[field]?.[0];
    if (!code) return undefined;
    return (t.errors as Record<string, string>)[code] ?? code;
  };

  return (
    <form action={formAction} className="space-y-6">
      <FormError>{err("_form")}</FormError>

      <FormSection title={s.fromSection} description={s.fromHint}>
        <FormGrid>
          <PartyField
            id="fromPartyId"
            label={s.party}
            value={fromPartyId}
            onChange={setFromPartyId}
            parties={parties}
            placeholder={s.selectParty}
            error={err("fromPartyId")}
          />
          <div className="space-y-2">
            <Label htmlFor="fromDirection">{s.direction}</Label>
            <Select
              id="fromDirection"
              name="fromDirection"
              value={fromDirection}
              onChange={(e) => setFromDirection(e.target.value)}
            >
              <option value="RECEIVABLE">{s.receivable}</option>
              <option value="PAYABLE">{s.payable}</option>
            </Select>
          </div>
        </FormGrid>
        <FormGrid>
          <CurrencyField
            id="fromCurrency"
            label={s.currency}
            value={fromCurrency}
            onChange={setFromCurrency}
          />
          <div className="space-y-2">
            <Label htmlFor="fromAmount">
              {s.amount} ({fromCurrency})
            </Label>
            <Input
              id="fromAmount"
              name="fromAmount"
              type="text"
              inputMode="decimal"
              className="text-end tabular-nums"
              autoComplete="off"
              value={fromAmount}
              onChange={(e) => setFromAmount(e.target.value)}
            />
            {err("fromAmount") && (
              <p className="text-sm text-destructive">{err("fromAmount")}</p>
            )}
          </div>
        </FormGrid>
      </FormSection>

      <FormSection title={s.toSection} description={s.toHint}>
        <FormGrid>
          <PartyField
            id="toPartyId"
            label={s.party}
            value={toPartyId}
            onChange={setToPartyId}
            parties={parties}
            placeholder={s.selectParty}
            error={err("toPartyId")}
          />
          <div className="space-y-2">
            <Label htmlFor="toDirection">{s.direction}</Label>
            <Select
              id="toDirection"
              name="toDirection"
              value={toDirection}
              onChange={(e) => setToDirection(e.target.value)}
            >
              <option value="RECEIVABLE">{s.receivable}</option>
              <option value="PAYABLE">{s.payable}</option>
            </Select>
            {err("toDirection") && (
              <p className="text-sm text-destructive">{err("toDirection")}</p>
            )}
          </div>
        </FormGrid>
        <FormGrid>
          <CurrencyField
            id="toCurrency"
            label={s.currency}
            value={toCurrency}
            onChange={setToCurrency}
          />
          {/* Renders nothing when both legs share a currency. The suggestion is
              the day's rate, but this is the field the parties negotiated. */}
          <RateField
            id="rate"
            name="rate"
            from={fromCurrency}
            to={toCurrency}
            amount={fromAmount}
            dailyRate={crossRate}
            value={rate || crossRate || ""}
            onValueChange={setRate}
            error={err("rate")}
          />
        </FormGrid>
      </FormSection>

      <FormGrid>
        <div className="space-y-2">
          <Label htmlFor="date">{s.date}</Label>
          <Input id="date" name="date" type="date" />
        </div>
      </FormGrid>

      <div className="space-y-2">
        <Label htmlFor="note">{s.note}</Label>
        <Textarea id="note" name="note" rows={2} placeholder={s.notePlaceholder} />
      </div>

      <FormActions>
        <Button type="submit" disabled={pending}>
          {s.submit}
        </Button>
        <Link
          href="/banking/settlements"
          className={cn(buttonVariants({ variant: "outline" }))}
        >
          {dict.common.cancel}
        </Link>
      </FormActions>
    </form>
  );
}

function PartyField({
  id,
  label,
  value,
  onChange,
  parties,
  placeholder,
  error,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  parties: PartyOption[];
  placeholder: string;
  error?: string;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Select id={id} name={id} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{placeholder}</option>
        {parties.map((party) => (
          <option key={party.id} value={party.id}>
            {party.code} — {party.name}
          </option>
        ))}
      </Select>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

function CurrencyField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Select id={id} name={id} value={value} onChange={(e) => onChange(e.target.value)}>
        {CURRENCIES.map((currency) => (
          <option key={currency.code} value={currency.code}>
            {currency.code}
          </option>
        ))}
      </Select>
    </div>
  );
}
