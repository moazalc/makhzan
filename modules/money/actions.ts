"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { exchangeRateInputSchema, exchangeRateFormToRaw } from "./schema";
import { MoneyError, recordExchangeRate } from "./service";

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
    if (error instanceof MoneyError) {
      // Both codes are about the currency/date pair the user picked, so they
      // belong on those fields rather than at the top of the form.
      const field = error.code === "DUPLICATE_DATE" ? "effectiveFrom" : "currency";
      return { errors: { [field]: [error.code] } };
    }
    throw error;
  }

  revalidatePath("/settings/exchange-rates");
  return { ok: true };
}
