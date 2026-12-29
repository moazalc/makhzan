"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { useDict, useMainCurrency } from "@/components/providers/i18n-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { FormActions, FormError, FormGrid, FormSection } from "@/components/layout/form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RateField } from "@/components/ui/rate-field";
import { useDailyRate } from "@/components/providers/rates-provider";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { PartySelect } from "@/components/ui/party-select";
import { CurrencyField } from "@/components/ui/currency-select";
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
}: {
  parties: PartyOption[];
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
  const mainCurrency = useMainCurrency();
  const [fromCurrency, setFromCurrency] = useState<string>(mainCurrency);
  const [toCurrency, setToCurrency] = useState<string>(mainCurrency);
  // The common case by far: a customer's debt settles a vendor's. Defaulting to
  // it means the ordinary settlement needs no thought about sides.
  const [fromDirection, setFromDirection] = useState("RECEIVABLE");
  const [toDirection, setToDirection] = useState("PAYABLE");
  const [fromAmount, setFromAmount] = useState("");
  const [rate, setRate] = useState("");
  const [date, setDate] = useState("");

  const daily = useDailyRate(fromCurrency, toCurrency, date);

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
            name="fromCurrency"
            label={s.currency}
            value={fromCurrency}
            onChange={(e) => setFromCurrency(e.target.value)}
            short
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
            name="toCurrency"
            label={s.currency}
            value={toCurrency}
            onChange={(e) => setToCurrency(e.target.value)}
            short
          />
          {/* Renders nothing when both legs share a currency. The suggestion is
              the day's rate, but this is the field the parties negotiated. */}
          <RateField
            id="rate"
            name="rate"
            from={fromCurrency}
            to={toCurrency}
            amount={fromAmount}
            dailyRate={daily?.rate ?? null}
            since={daily?.since}
            bankRate={daily?.bank}
            value={rate || daily?.rate || ""}
            onValueChange={setRate}
            error={err("rate")}
          />
        </FormGrid>
      </FormSection>

      <FormGrid>
        <div className="space-y-2">
          <Label htmlFor="date">{s.date}</Label>
          <Input
            id="date"
            name="date"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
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
      <PartySelect
        id={id}
        name={id}
        value={value}
        onChange={onChange}
        options={parties}
        placeholder={placeholder}
        invalid={Boolean(error)}
      />
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
