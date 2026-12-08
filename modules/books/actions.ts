"use server";

import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { ForbiddenError } from "@/lib/rbac/enforce";
import type { LedgerAccountType } from "@/lib/generated/prisma/client";
import { BooksError, createUserAccount, nextUserCode, renameUserAccount } from "./accounts";
import { accountFormToRaw, accountInputSchema, accountRenameFormToRaw, accountRenameSchema } from "./schema";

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
