"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCurrentUser } from "@/lib/rbac/session";
import type { ShownRates } from "@/lib/cross-rate";
import { shownRates } from "./shown-rates";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { isPeriodClosed } from "@/lib/ledger/shadow";
import { recordDailyRates } from "./daily";
import {
  dailyRatesFormToRaw,
  dailyRatesSchema,
  exchangeRateCorrectionSchema,
  exchangeRateFormToRaw,
  exchangeRateInputSchema,
} from "./schema";
import {
  MoneyError,
  correctExchangeRate,
  getRateUsage,
  recordExchangeRate,
  type CorrectionResult,
  type RateUsageRow,
} from "./service";

export type MoneyFormState = {
  errors?: Record<string, string[]>;
  ok?: boolean;
};

function fieldErrors(error: z.ZodError): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path[0]?.toString() ?? "_form";
    (out[key] ??= []).push(issue.message);
  }
  return out;
}

export async function recordExchangeRateAction(
  _prev: MoneyFormState,
  formData: FormData,
): Promise<MoneyFormState> {
  const parsed = exchangeRateInputSchema.safeParse(exchangeRateFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await recordExchangeRate(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return { errors: { _form: ["FORBIDDEN"] } };
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof MoneyError) return { errors: { currency: [error.code] } };
    throw error;
  }

  revalidatePath("/settings/exchange-rates");
  // Every rate box reads the rates from the shared layout.
  revalidatePath("/", "layout");
  return { ok: true };
}

/** The daily prompt: today's cash and bank rates, from the shell's dialog. */
export async function recordDailyRatesAction(
  _prev: MoneyFormState,
  formData: FormData,
): Promise<MoneyFormState> {
  const parsed = dailyRatesSchema.safeParse(dailyRatesFormToRaw(formData));
  if (!parsed.success) return { errors: { _form: [parsed.error.issues[0].message] } };

  try {
    await recordDailyRates(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return { errors: { _form: ["FORBIDDEN"] } };
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof MoneyError) return { errors: { _form: [error.code] } };
    throw error;
  }

  // Every rate box, and the prompt itself, live under the shared layout.
  revalidatePath("/", "layout");
  return { ok: true };
}

export type CorrectionFormState = MoneyFormState & { result?: CorrectionResult };

/** The documents a correction would touch, for the dialog to list first. */
export async function rateUsageAction(id: string): Promise<RateUsageRow[]> {
  return getRateUsage(id);
}

export async function correctExchangeRateAction(
  _prev: CorrectionFormState,
  formData: FormData,
): Promise<CorrectionFormState> {
  const parsed = exchangeRateCorrectionSchema.safeParse({
    id: formData.get("id") ?? "",
    rate: formData.get("rate") ?? "",
    per: formData.get("per") ?? "",
    note: formData.get("note") ?? "",
  });
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  let result: CorrectionResult;
  try {
    result = await correctExchangeRate(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return { errors: { _form: ["FORBIDDEN"] } };
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof MoneyError) {
      const field = error.code === "SAME_RATE" ? "rate" : "_form";
      return { errors: { [field]: [error.code] } };
    }
    throw error;
  }

  revalidatePath("/settings/exchange-rates");
  // Every rate box reads the rates from the shared layout.
  revalidatePath("/", "layout");
  return { ok: true, result };
}

/** The rates in force on a past day, for a form whose date was changed. */
export async function shownRatesAction(date: string): Promise<ShownRates | null> {
  if (!(await getCurrentUser())) return null;
  const day = new Date(date);
  return Number.isNaN(day.getTime()) ? null : shownRates(day);
}
