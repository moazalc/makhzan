"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { recordDailyRates } from "./daily";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { isPeriodClosed } from "@/lib/ledger/shadow";
import {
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
  // The daily prompt lives in the shared layout.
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
    rateToBase: formData.get("rateToBase") ?? "",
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
      const field = error.code === "SAME_RATE" ? "rateToBase" : "_form";
      return { errors: { [field]: [error.code] } };
    }
    throw error;
  }

  revalidatePath("/settings/exchange-rates");
  // The daily prompt lives in the shared layout.
  revalidatePath("/", "layout");
  return { ok: true, result };
}

/** The daily prompt: today's cash and/or bank dollar rate, from the shell dialog. */
export async function recordDailyRatesAction(
  _prev: MoneyFormState,
  formData: FormData,
): Promise<MoneyFormState> {
  const parsed = dailyRatesSchema.safeParse({
    cash: (formData.get("cash") as string | null) ?? "",
    bank: (formData.get("bank") as string | null) ?? "",
  });
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await recordDailyRates(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return { errors: { _form: ["FORBIDDEN"] } };
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof MoneyError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath("/", "layout");
  return { ok: true };
}
