"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ForbiddenError, enforce } from "@/lib/rbac/enforce";
import { JournalError } from "@/lib/ledger/post";
import { LedgerError } from "@/lib/ledger/accounts";
import type { LedgerAccountType } from "@/lib/generated/prisma/client";
import { BooksError, createUserAccount, nextUserCode, renameUserAccount } from "./accounts";
import { perUsdRate, postManualEntry, reverseManualEntry } from "./manual";
import { closePeriod, reopenPeriod } from "./periods";
import {
  accountFormToRaw,
  accountInputSchema,
  accountRenameFormToRaw,
  accountRenameSchema,
  manualEntrySchema,
  reverseEntrySchema,
} from "./schema";

export type BooksFormState = { ok?: boolean; errors?: Record<string, string[]> };

function fieldErrors(error: z.ZodError): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const issue of error.issues) (out[issue.path[0]?.toString() ?? "_form"] ??= []).push(issue.message);
  return out;
}

const FORBIDDEN_STATE: BooksFormState = { errors: { _form: ["FORBIDDEN"] } };

/** Which field a books error belongs under; anything else shows as the form's banner. */
function booksErrorState(error: BooksError): BooksFormState {
  const field = error.code === "CODE_OUT_OF_RANGE" || error.code === "CODE_TAKEN" ? "code" : "_form";
  return { errors: { [field]: [error.code] } };
}

export async function createAccountAction(_prev: BooksFormState, formData: FormData): Promise<BooksFormState> {
  const parsed = accountInputSchema.safeParse(accountFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };
  try {
    await createUserAccount(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (error instanceof BooksError) return booksErrorState(error);
    throw error;
  }
  revalidatePath("/books/accounts");
  return { ok: true };
}

export async function renameAccountAction(id: string, _prev: BooksFormState, formData: FormData): Promise<BooksFormState> {
  const parsed = accountRenameSchema.safeParse(accountRenameFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };
  try {
    await renameUserAccount(id, parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (error instanceof BooksError) return booksErrorState(error);
    throw error;
  }
  revalidatePath("/books/accounts");
  revalidatePath(`/books/accounts/${id}`);
  return { ok: true };
}

/** The suggested code for the dialog, re-asked when the type changes. */
export async function suggestCodeAction(type: LedgerAccountType): Promise<string> {
  const parsed = accountInputSchema.shape.type.safeParse(type);
  return parsed.success ? nextUserCode(parsed.data) : "";
}

/** The lines arrive as one JSON string; anything unreadable is an empty list, which the service refuses. */
function linesOf(formData: FormData): unknown {
  try {
    return JSON.parse(String(formData.get("lines") ?? "[]"));
  } catch {
    return [];
  }
}

/** The ledger's own refusals, as the form shows them. */
function ledgerErrorState(error: unknown): BooksFormState | null {
  if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
  if (error instanceof BooksError) return booksErrorState(error);
  if (error instanceof JournalError) {
    const code = error.code === "UNBALANCED" || error.code === "PERIOD_CLOSED" ? error.code : "ENTRY_INVALID";
    return { errors: { _form: [code] } };
  }
  if (error instanceof LedgerError && error.code === "LEDGER_ALREADY_REVERSED") {
    return { errors: { _form: ["LEDGER_ALREADY_REVERSED"] } };
  }
  return null;
}

export async function postManualEntryAction(_prev: BooksFormState, formData: FormData): Promise<BooksFormState> {
  const date = String(formData.get("date") ?? "").trim();
  const parsed = manualEntrySchema.safeParse({
    date: date || undefined,
    reason: String(formData.get("reason") ?? ""),
    lines: linesOf(formData),
  });
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };
  let id: string;
  try {
    ({ id } = await postManualEntry(parsed.data));
  } catch (error) {
    const state = ledgerErrorState(error);
    if (state) return state;
    throw error;
  }
  revalidatePath("/books", "layout");
  redirect(`/books/journal/${id}`);
}

export async function reverseManualEntryAction(entryId: string, _prev: BooksFormState, formData: FormData): Promise<BooksFormState> {
  const parsed = reverseEntrySchema.safeParse({ reason: String(formData.get("reason") ?? "") });
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };
  let id: string;
  try {
    ({ id } = await reverseManualEntry(entryId, parsed.data));
  } catch (error) {
    const state = ledgerErrorState(error);
    if (state) return state;
    throw error;
  }
  revalidatePath("/books", "layout");
  redirect(`/books/journal/${id}`);
}

/** The cash rates (units per USD) the form prefills for an entry date; null where none is on file. */
export async function ratesForDateAction(date: string): Promise<{ LYD: string | null; AED: string | null }> {
  await enforce("books:read");
  const d = date.trim() ? new Date(date) : new Date();
  if (Number.isNaN(d.getTime())) return { LYD: null, AED: null };
  const [lyd, aed] = await Promise.all([perUsdRate("LYD", d), perUsdRate("AED", d)]);
  return { LYD: lyd?.toString() ?? null, AED: aed?.toString() ?? null };
}

/**
 * A month close or reopen refused: the books' codes (PERIOD_NOT_ENDED,
 * ALREADY_CLOSED, EARLIER_OPEN, OPEN_FAILURES, CHECKS_FAILED, NO_RATE,
 * JOURNAL_OFF, NOT_LATEST_CLOSED, NOT_CLOSED) through ledgerErrorState, and
 * the input's own (INVALID_PERIOD, a REQUIRED reason) from zod.
 */
function periodErrorState(error: unknown): BooksFormState | null {
  if (error instanceof z.ZodError) return { errors: fieldErrors(error) };
  return ledgerErrorState(error);
}

/** Bound to the month; useActionState's state and form data are not needed. */
export async function closePeriodAction(period: string): Promise<BooksFormState> {
  try {
    await closePeriod(period);
  } catch (error) {
    const state = periodErrorState(error);
    if (state) return state;
    throw error;
  }
  revalidatePath("/books", "layout");
  redirect("/books/periods");
}

export async function reopenPeriodAction(period: string, _prev: BooksFormState, formData: FormData): Promise<BooksFormState> {
  try {
    await reopenPeriod(period, { reason: String(formData.get("reason") ?? "") });
  } catch (error) {
    const state = periodErrorState(error);
    if (state) return state;
    throw error;
  }
  revalidatePath("/books", "layout");
  redirect("/books/periods");
}
