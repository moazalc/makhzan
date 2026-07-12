"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { Prisma } from "@/lib/generated/prisma/client";
import { ForbiddenError } from "@/lib/rbac/enforce";
import {
  bankAccountInputSchema,
  accountFormToRaw,
  transferInputSchema,
  transferFormToRaw,
  expenseInputSchema,
  expenseFormToRaw,
  expenseCategoryInputSchema,
  expenseCategoryFormToRaw,
  salaryInputSchema,
  salaryFormToRaw,
  loanInputSchema,
  loanFormToRaw,
  loanRepaymentInputSchema,
  loanRepaymentFormToRaw,
} from "./schema";
import {
  createAccount,
  updateAccount,
  archiveAccount,
  restoreAccount,
  createTransfer,
  createExpense,
  createExpenseCategory,
  createSalary,
  createLoan,
  repayLoan,
  BankError,
} from "./service";

export type FormState = { errors?: Record<string, string[]> };
// Dialog ops return `ok` so the client can close + toast.
export type DialogFormState = { ok?: boolean; errors?: Record<string, string[]> };

function fieldErrors(error: z.ZodError): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path[0]?.toString() ?? "_form";
    (out[key] ??= []).push(issue.message);
  }
  return out;
}

const FORBIDDEN_STATE: FormState = { errors: { _form: ["FORBIDDEN"] } };

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
  );
}

// --- Bank account CRUD ------------------------------------------------------

export async function createAccountAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = bankAccountInputSchema.safeParse(accountFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  let created;
  try {
    created = await createAccount(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isUniqueViolation(error)) return { errors: { _form: ["DUPLICATE"] } };
    throw error;
  }

  revalidatePath("/banking");
  redirect(`/banking/${created.id}`);
}

export async function updateAccountAction(
  id: string,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = bankAccountInputSchema.safeParse(accountFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await updateAccount(id, parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isUniqueViolation(error)) return { errors: { _form: ["DUPLICATE"] } };
    throw error;
  }

  revalidatePath("/banking");
  revalidatePath(`/banking/${id}`);
  redirect(`/banking/${id}`);
}

export async function archiveAccountAction(id: string): Promise<void> {
  await archiveAccount(id);
  revalidatePath("/banking");
  redirect("/banking");
}

export async function restoreAccountAction(id: string): Promise<void> {
  await restoreAccount(id);
  revalidatePath("/banking");
  revalidatePath(`/banking/${id}`);
  redirect(`/banking/${id}`);
}

// --- Transfer ---------------------------------------------------------------

export async function createTransferAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = transferInputSchema.safeParse(transferFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await createTransfer(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (error instanceof BankError) return { errors: { _form: [error.code] } };
    if (isUniqueViolation(error)) return { errors: { _form: ["DUPLICATE"] } };
    throw error;
  }

  revalidatePath("/banking");
  revalidatePath("/banking/transfers");
  redirect("/banking/transfers");
}

// --- Expense category (dialog) ----------------------------------------------

export async function createExpenseCategoryAction(
  _prev: DialogFormState,
  formData: FormData,
): Promise<DialogFormState> {
  const parsed = expenseCategoryInputSchema.safeParse(
    expenseCategoryFormToRaw(formData),
  );
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await createExpenseCategory(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    throw error;
  }

  revalidatePath("/banking/expenses/categories");
  revalidatePath("/banking/expenses");
  return { ok: true };
}

// --- Expense (dialog) -------------------------------------------------------

export async function createExpenseAction(
  _prev: DialogFormState,
  formData: FormData,
): Promise<DialogFormState> {
  const parsed = expenseInputSchema.safeParse(expenseFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await createExpense(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (error instanceof BankError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath("/banking");
  revalidatePath("/banking/expenses");
  return { ok: true };
}

// --- Salary (dialog) --------------------------------------------------------

export async function createSalaryAction(
  _prev: DialogFormState,
  formData: FormData,
): Promise<DialogFormState> {
  const parsed = salaryInputSchema.safeParse(salaryFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await createSalary(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (error instanceof BankError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath("/banking");
  revalidatePath("/banking/salaries");
  return { ok: true };
}

// --- Loan -------------------------------------------------------------------

export async function createLoanAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = loanInputSchema.safeParse(loanFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  let created;
  try {
    created = await createLoan(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (error instanceof BankError) return { errors: { _form: [error.code] } };
    if (isUniqueViolation(error)) return { errors: { _form: ["DUPLICATE"] } };
    throw error;
  }

  revalidatePath("/banking");
  revalidatePath("/banking/loans");
  redirect(`/banking/loans/${created.id}`);
}

// --- Loan repayment (dialog) ------------------------------------------------

export async function repayLoanAction(
  loanId: string,
  _prev: DialogFormState,
  formData: FormData,
): Promise<DialogFormState> {
  const parsed = loanRepaymentInputSchema.safeParse(
    loanRepaymentFormToRaw(formData),
  );
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await repayLoan(loanId, parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (error instanceof BankError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath("/banking");
  revalidatePath("/banking/loans");
  revalidatePath(`/banking/loans/${loanId}`);
  return { ok: true };
}
