"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { Prisma, type Currency } from "@/lib/generated/prisma/client";
import { FxError, getMainCurrency } from "@/lib/fx";
import { ForbiddenError } from "@/lib/rbac/enforce";
import { isPeriodClosed } from "@/lib/ledger/shadow";
import {
  bankAccountInputSchema,
  accountFormToRaw,
  transferInputSchema,
  transferFormToRaw,
  partySettlementInputSchema,
  partySettlementFormToRaw,
  expenseInputSchema,
  expenseFormToRaw,
  expensePaymentInputSchema,
  expensePaymentFormToRaw,
  expenseCategoryInputSchema,
  expenseCategoryFormToRaw,
  employeeInputSchema,
  employeeFormToRaw,
  advanceInputSchema,
  advanceFormToRaw,
  advanceRepaymentInputSchema,
  payslipInputSchema,
  payslipFormToRaw,
  salaryPaymentInputSchema,
  salaryPaymentFormToRaw,
  loanInputSchema,
  loanFormToRaw,
  loanRepaymentInputSchema,
  loanRepaymentFormToRaw,
  manualTxnInputSchema,
  manualTxnFormToRaw,
  partyOpeningInputSchema,
  partyOpeningFormToRaw,
  partyAdjustmentInputSchema,
  partyAdjustmentFormToRaw,
  reversalInputSchema,
  reversalFormToRaw,
} from "./schema";
import {
  createAccount,
  updateAccount,
  archiveAccount,
  restoreAccount,
  createTransfer,
  reverseTransfer,
  createExpense,
  updateExpense,
  payExpense,
  deleteExpense,
  createExpenseCategory,
  createEmployee,
  updateEmployee,
  archiveEmployee,
  restoreEmployee,
  createAdvance,
  createAdvanceRepayment,
  createPayslip,
  paySalary,
  createLoan,
  repayLoan,
  reverseLoan,
  BankError,
} from "./service";
import { createPartySettlement } from "./settlements";
import {
  getSettleableAmount,
  postManualTransaction,
  postPartyAdjustment,
  postPartyOpeningBalance,
  reverseCreditEntry,
  reverseManualTransaction,
} from "./manual";
import { getAccountById } from "./queries";
import type { AttachableType } from "@/lib/attachments/entities";

export type FormState = { errors?: Record<string, string[]> };
// Dialog ops return `ok` so the client can close + toast. `created` carries the
// new row back to callers that opened the dialog from somewhere else and need to
// use it immediately, without a round trip that would discard their form state.
export type DialogFormState = {
  ok?: boolean;
  errors?: Record<string, string[]>;
  created?: { id: string; name: string; nameEn: string | null };
  /**
   * The ledger row this action just wrote, addressed the way an attachment is.
   *
   * The dialogs let a document be picked alongside the entry, but a file cannot
   * be stored until the row it hangs off exists — so the upload is a SECOND
   * request, and this is what tells the client where to send it. The ordering is
   * deliberate: the ledger row is the part that must not be lost, and a file
   * uploaded first against a pre-allocated id would be orphaned every time the
   * post is refused, which for a manual entry is often (INVOICE_BACKED,
   * OPENING_EXISTS, FUTURE_DATE).
   *
   * True atomicity is not on the table either way — the bytes land on disk
   * outside the database transaction — so the honest design is the one whose
   * failure mode is a saved entry missing its scan, recoverable from the
   * Documents tab, rather than a file nothing points at.
   */
  posted?: { entityType: AttachableType; entityId: string };
};

const cashRow = (id: string | null) => (id ? { entityType: "AccountTransaction" as const, entityId: id } : undefined);

function fieldErrors(error: z.ZodError): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path[0]?.toString() ?? "_form";
    (out[key] ??= []).push(issue.message);
  }
  return out;
}

const FORBIDDEN_STATE: FormState = { errors: { _form: ["FORBIDDEN"] } };

// The `?error=` code a detail-page redirect carries for a refused undo.
function errorCodeOf(error: unknown): string {
  if (error instanceof BankError || error instanceof FxError) return error.code;
  if (isPeriodClosed(error)) return "PERIOD_CLOSED";
  return "FORBIDDEN";
}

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
    if (error instanceof BankError) {
      return { errors: { [error.code === "CURRENCY_LOCKED" ? "currency" : "_form"]: [error.code] } };
    }
    if (isUniqueViolation(error)) return { errors: { _form: ["DUPLICATE"] } };
    throw error;
  }

  revalidatePath("/banking");
  revalidatePath(`/banking/${id}`);
  redirect(`/banking/${id}`);
}

export async function archiveAccountAction(id: string): Promise<void> {
  try {
    await archiveAccount(id);
  } catch (error) {
    if (error instanceof BankError || error instanceof ForbiddenError) {
      redirect(`/banking/${id}?error=${errorCodeOf(error)}`);
    }
    throw error;
  }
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
  _prev: TransferFormState,
  formData: FormData,
): Promise<TransferFormState> {
  const parsed = transferInputSchema.safeParse(transferFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  let txnIds: string[];
  try {
    ({ txnIds } = await createTransfer(parsed.data));
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof BankError || error instanceof FxError) return { errors: { _form: [error.code] } };
    if (isUniqueViolation(error)) return { errors: { _form: ["DUPLICATE"] } };
    throw error;
  }

  revalidatePath("/banking");
  revalidatePath("/banking/transfers");
  // The form navigates itself once the bank slip (if any) is on both legs — a
  // server redirect here would leave before the file could be sent.
  return {
    ok: true,
    posted: txnIds.map((entityId) => ({ entityType: "AccountTransaction" as const, entityId })),
    redirectTo: "/banking/transfers",
  };
}

export type TransferFormState = {
  ok?: boolean;
  errors?: Record<string, string[]>;
  posted?: { entityType: AttachableType; entityId: string }[];
  redirectTo?: string;
};

// --- Settlement between third parties (حوالة / مقاصة) ------------------------

export async function createPartySettlementAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = partySettlementInputSchema.safeParse(
    partySettlementFormToRaw(formData),
  );
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  let id: string;
  try {
    const settlement = await createPartySettlement(parsed.data);
    id = settlement.id;
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof BankError || error instanceof FxError) return { errors: { _form: [error.code] } };
    if (isUniqueViolation(error)) return { errors: { _form: ["DUPLICATE"] } };
    throw error;
  }

  // Both parties' statements change, and neither id is known to the router, so
  // the third-party detail segment is revalidated wholesale.
  revalidatePath("/banking/settlements");
  revalidatePath("/banking/credit");
  // It may have paid invoices on either side.
  revalidatePath("/invoices", "layout");
  revalidatePath("/third-parties/[id]", "page");
  redirect(`/banking/settlements/${id}`);
}

// Reverse a transfer by posting its mirror. On a domain error (already reversed,
// insufficient balance to undo…) surface the reason on the detail page.
export async function reverseTransferAction(id: string): Promise<void> {
  try {
    await reverseTransfer(id);
  } catch (error) {
    if (error instanceof BankError || error instanceof ForbiddenError || isPeriodClosed(error)) {
      redirect(
        `/banking/transfers/${id}?error=${errorCodeOf(error)}`,
      );
    }
    throw error;
  }
  revalidatePath("/banking");
  revalidatePath("/banking/transfers");
  revalidatePath(`/banking/transfers/${id}`);
  redirect(`/banking/transfers/${id}`);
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

  let created;
  try {
    created = await createExpenseCategory(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    throw error;
  }

  revalidatePath("/banking/expenses/categories");
  revalidatePath("/banking/expenses");
  return {
    ok: true,
    created: { id: created.id, name: created.name, nameEn: created.nameEn },
  };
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
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof BankError || error instanceof FxError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath("/banking");
  revalidatePath("/banking/expenses");
  return { ok: true };
}

export async function updateExpenseAction(
  id: string,
  _prev: DialogFormState,
  formData: FormData,
): Promise<DialogFormState> {
  const parsed = expenseInputSchema.safeParse(expenseFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await updateExpense(id, parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof BankError || error instanceof FxError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath("/banking/expenses");
  revalidatePath(`/banking/expenses/${id}`);
  return { ok: true };
}

// --- Expense pay / delete ---------------------------------------------------

export async function payExpenseAction(
  id: string,
  _prev: DialogFormState,
  formData: FormData,
): Promise<DialogFormState> {
  const parsed = expensePaymentInputSchema.safeParse(expensePaymentFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  let cashTxnId: string;
  try {
    ({ cashTxnId } = await payExpense(id, parsed.data));
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof BankError || error instanceof FxError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath("/banking");
  revalidatePath("/banking/expenses");
  revalidatePath(`/banking/expenses/${id}`);
  return { ok: true, posted: { entityType: "AccountTransaction", entityId: cashTxnId } };
}

export async function deleteExpenseAction(id: string): Promise<void> {
  try {
    await deleteExpense(id);
  } catch (error) {
    if (error instanceof BankError || error instanceof ForbiddenError || isPeriodClosed(error)) {
      // Surface the reason on the detail page rather than a raw throw.
      redirect(`/banking/expenses/${id}?error=${errorCodeOf(error)}`);
    }
    throw error;
  }
  revalidatePath("/banking/expenses");
  redirect("/banking/expenses");
}

// --- Payroll: employee CRUD -------------------------------------------------

export async function createEmployeeAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = employeeInputSchema.safeParse(employeeFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  let created;
  try {
    created = await createEmployee(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isUniqueViolation(error)) return { errors: { _form: ["DUPLICATE"] } };
    throw error;
  }

  revalidatePath("/banking/employees");
  redirect(`/banking/employees/${created.id}`);
}

export async function updateEmployeeAction(
  id: string,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = employeeInputSchema.safeParse(employeeFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  try {
    await updateEmployee(id, parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isUniqueViolation(error)) return { errors: { _form: ["DUPLICATE"] } };
    throw error;
  }

  revalidatePath("/banking/employees");
  revalidatePath(`/banking/employees/${id}`);
  redirect(`/banking/employees/${id}`);
}

export async function archiveEmployeeAction(id: string): Promise<void> {
  await archiveEmployee(id);
  revalidatePath("/banking/employees");
  redirect("/banking/employees");
}

export async function restoreEmployeeAction(id: string): Promise<void> {
  await restoreEmployee(id);
  revalidatePath("/banking/employees");
  revalidatePath(`/banking/employees/${id}`);
  redirect(`/banking/employees/${id}`);
}

// --- Payroll: advances (dialogs) --------------------------------------------

export async function createAdvanceAction(
  _prev: DialogFormState,
  formData: FormData,
): Promise<DialogFormState> {
  const parsed = advanceInputSchema.safeParse(advanceFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  const employeeId = parsed.data.employeeId;
  let cashTxnId: string | null;
  try {
    ({ cashTxnId } = await createAdvance(parsed.data));
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof BankError || error instanceof FxError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath("/banking");
  revalidatePath(`/banking/employees/${employeeId}`);
  return { ok: true, posted: cashRow(cashTxnId) };
}

export async function createAdvanceRepaymentAction(
  _prev: DialogFormState,
  formData: FormData,
): Promise<DialogFormState> {
  const parsed = advanceRepaymentInputSchema.safeParse(advanceFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  const employeeId = parsed.data.employeeId;
  let cashTxnId: string | null;
  try {
    ({ cashTxnId } = await createAdvanceRepayment(parsed.data));
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof BankError || error instanceof FxError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath("/banking");
  revalidatePath(`/banking/employees/${employeeId}`);
  return { ok: true, posted: cashRow(cashTxnId) };
}

// --- Payroll: payslips ------------------------------------------------------

export async function createPayslipAction(
  _prev: DialogFormState,
  formData: FormData,
): Promise<DialogFormState> {
  const parsed = payslipInputSchema.safeParse(payslipFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  const employeeId = parsed.data.employeeId;
  try {
    await createPayslip(parsed.data);
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof BankError || error instanceof FxError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath("/banking/payslips");
  revalidatePath(`/banking/employees/${employeeId}`);
  return { ok: true };
}

export async function paySalaryAction(
  payslipId: string,
  _prev: DialogFormState,
  formData: FormData,
): Promise<DialogFormState> {
  const parsed = salaryPaymentInputSchema.safeParse(salaryPaymentFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  let cashTxnId: string | null;
  try {
    ({ cashTxnId } = await paySalary(payslipId, parsed.data));
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof BankError || error instanceof FxError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath("/banking");
  revalidatePath("/banking/payslips");
  revalidatePath(`/banking/payslips/${payslipId}`);
  return { ok: true, posted: cashRow(cashTxnId) };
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
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof BankError || error instanceof FxError) return { errors: { _form: [error.code] } };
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

  let cashTxnId: string | null;
  try {
    ({ cashTxnId } = await repayLoan(loanId, parsed.data));
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof BankError || error instanceof FxError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath("/banking");
  revalidatePath("/banking/loans");
  revalidatePath(`/banking/loans/${loanId}`);
  return { ok: true, posted: cashRow(cashTxnId) };
}

// Void a mistaken loan by posting compensating entries. On a domain error
// (already voided, has repayments, insufficient funds to undo) surface the
// reason on the detail page.
export async function reverseLoanAction(id: string): Promise<void> {
  try {
    await reverseLoan(id);
  } catch (error) {
    if (error instanceof BankError || error instanceof ForbiddenError || isPeriodClosed(error)) {
      redirect(
        `/banking/loans/${id}?error=${errorCodeOf(error)}`,
      );
    }
    throw error;
  }
  revalidatePath("/banking");
  revalidatePath("/banking/loans");
  revalidatePath(`/banking/loans/${id}`);
  redirect(`/banking/loans/${id}`);
}

// --- Manual ledger entries (spec §4) ----------------------------------------
//
// All four return DialogFormState: every one of these is typed in a dialog that
// closes on success, and a BankError code is surfaced as a form-level message
// the dialog localizes through dict.banking.errors.

/** DialogFormState plus the open invoices that blocked a manual settlement. */
export type ManualFormState = DialogFormState & {
  blockedBy?: { id: string; label: string }[];
};

export async function postManualTransactionAction(
  _prev: ManualFormState,
  formData: FormData,
): Promise<ManualFormState> {
  const parsed = manualTxnInputSchema.safeParse(manualTxnFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  let accountId: string;
  let txnId: string;
  try {
    const txn = await postManualTransaction(parsed.data);
    accountId = txn.accountId;
    txnId = txn.id;
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof BankError || error instanceof FxError) {
      // Name what is holding the debt, so the message is actionable rather than
      // merely correct (spec §4.4). Best-effort: a failure to enumerate must not
      // replace the real error with a different one.
      if (
        error.code === "INVOICE_BACKED" &&
        (parsed.data.kind === "RECEIVE" || parsed.data.kind === "PAY")
      ) {
        try {
          const account = await getAccountById(parsed.data.accountId);
          if (account) {
            const { invoices } = await getSettleableAmount({
              counterpartyId: parsed.data.counterpartyId,
              currency: parsed.data.debtCurrency ?? account.currency,
              direction: parsed.data.kind === "RECEIVE" ? "RECEIVABLE" : "PAYABLE",
            });
            return {
              errors: { _form: [error.code] },
              blockedBy: invoices.map((i) => ({ id: i.id, label: i.label })),
            };
          }
        } catch {
          // fall through to the plain code
        }
      }
      return { errors: { _form: [error.code] } };
    }
    throw error;
  }

  revalidatePath(`/banking/${accountId}`);
  revalidatePath("/banking");
  // A receipt or payment moves the COUNTERPARTY's balance too, and their page is
  // where you go to check it. Without this the party's statement and summary
  // serve a cached render taken before the settlement, so the debt still reads
  // as outstanding on the one screen built to answer that question.
  if (parsed.data.kind === "RECEIVE" || parsed.data.kind === "PAY") {
    revalidatePath(`/third-parties/${parsed.data.counterpartyId}`);
  }
  // Every kind here writes a cash row, so the document belongs to the MONEY: a
  // deposit slip is evidence of the transfer, not of the obligation it cleared.
  // The credit leg a RECEIVE/PAY also writes is reachable from it through
  // `cashTxnId`, which is how the statement finds this file again.
  return { ok: true, posted: { entityType: "AccountTransaction", entityId: txnId } };
}

export async function postPartyAdjustmentAction(
  _prev: ManualFormState,
  formData: FormData,
): Promise<ManualFormState> {
  const parsed = partyAdjustmentInputSchema.safeParse(partyAdjustmentFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  let entryId: string;
  try {
    const entry = await postPartyAdjustment(parsed.data);
    entryId = entry.id;
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof BankError || error instanceof FxError) {
      // Same courtesy as a blocked settlement: name the invoices holding the
      // debt so the message is actionable. Best-effort — a failure to enumerate
      // must not replace the real error with a different one.
      if (error.code === "INVOICE_BACKED") {
        try {
          const { invoices } = await getSettleableAmount({
            counterpartyId: parsed.data.counterpartyId,
            currency: parsed.data.currency,
            direction: parsed.data.direction,
          });
          return {
            errors: { _form: [error.code] },
            blockedBy: invoices.map((i) => ({ id: i.id, label: i.label })),
          };
        } catch {
          // fall through to the plain code
        }
      }
      return { errors: { _form: [error.code] } };
    }
    throw error;
  }

  revalidatePath(`/third-parties/${parsed.data.counterpartyId}`);
  // No cash leg exists to carry it — a تسوية moves a balance and nothing else —
  // so the authorisation for it is filed against the entry itself.
  return { ok: true, posted: { entityType: "CreditEntry", entityId: entryId } };
}

export async function postPartyOpeningAction(
  _prev: DialogFormState,
  formData: FormData,
): Promise<DialogFormState> {
  const parsed = partyOpeningInputSchema.safeParse(partyOpeningFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  let entryId: string;
  try {
    const entry = await postPartyOpeningBalance(parsed.data);
    entryId = entry.id;
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof BankError || error instanceof FxError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath(`/third-parties/${parsed.data.counterpartyId}`);
  // The signed reconciliation the starting figure was agreed from — the one
  // piece of paper standing behind a number nobody can otherwise check.
  return { ok: true, posted: { entityType: "CreditEntry", entityId: entryId } };
}

export async function reverseTransactionAction(
  txnId: string,
  _prev: DialogFormState,
  formData: FormData,
): Promise<DialogFormState> {
  const parsed = reversalInputSchema.safeParse(reversalFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  let accountId: string;
  let counterpartyId: string | null;
  try {
    const reversal = await reverseManualTransaction(txnId, parsed.data);
    accountId = reversal.accountId;
    counterpartyId = reversal.counterpartyId;
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof BankError || error instanceof FxError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath(`/banking/${accountId}`);
  revalidatePath("/banking");
  // Reversing a receipt puts the counterparty's debt back, so their page is
  // stale for exactly the same reason as above.
  if (counterpartyId) revalidatePath(`/third-parties/${counterpartyId}`);
  return { ok: true };
}

export async function reverseCreditEntryAction(
  entryId: string,
  _prev: DialogFormState,
  formData: FormData,
): Promise<DialogFormState> {
  const parsed = reversalInputSchema.safeParse(reversalFormToRaw(formData));
  if (!parsed.success) return { errors: fieldErrors(parsed.error) };

  let counterpartyId: string;
  try {
    const reversal = await reverseCreditEntry(entryId, parsed.data);
    counterpartyId = reversal.counterpartyId;
  } catch (error) {
    if (error instanceof ForbiddenError) return FORBIDDEN_STATE;
    if (isPeriodClosed(error)) return { errors: { _form: ["PERIOD_CLOSED"] } };
    if (error instanceof BankError || error instanceof FxError) return { errors: { _form: [error.code] } };
    throw error;
  }

  revalidatePath(`/third-parties/${counterpartyId}`);
  return { ok: true };
}

/**
 * How much of a party's debt the manual dialog may settle, for the live hint.
 *
 * A read behind a server action rather than a page prop: the answer depends on
 * the counterparty and the kind, both of which are chosen inside the dialog.
 * The cap it reports is a COURTESY — postManualTransaction re-checks it (§4.4).
 */
export async function getSettleableAction(input: {
  accountId: string;
  counterpartyId: string;
  kind: "RECEIVE" | "PAY";
  /** The debt's currency. Left out, the one this party has a debt in, the main one first. */
  currency?: Currency;
}): Promise<{
  outstanding: string;
  settleable: string;
  // Returned so the form can tell the two over-amount cases apart WITHOUT
  // re-deriving them from the other two figures: an over-credited party has
  // `outstanding === settleable === 0` while invoices still hold debt, and
  // comparing the first two would wrongly offer the credit checkbox there.
  invoiceBacked: string;
  currency: string;
  invoices: { id: string; label: string }[];
} | null> {
  try {
    const account = await getAccountById(input.accountId);
    if (!account) return null;
    const read = (currency: Currency) =>
      getSettleableAmount({
        counterpartyId: input.counterpartyId,
        currency,
        direction: input.kind === "RECEIVE" ? "RECEIVABLE" : "PAYABLE",
      });
    let currency = input.currency ?? (await getMainCurrency());
    let result = await read(currency);
    if (!input.currency && currency !== account.currency && result.outstanding.isZero()) {
      const own = await read(account.currency);
      if (!own.outstanding.isZero()) [currency, result] = [account.currency, own];
    }
    return {
      outstanding: result.outstanding.toString(),
      settleable: result.settleable.toString(),
      invoiceBacked: result.invoiceBacked.toString(),
      currency,
      invoices: result.invoices.map((i) => ({ id: i.id, label: i.label })),
    };
  } catch {
    // A hint that cannot be computed is simply not shown. It must never be the
    // reason a form stops working.
    return null;
  }
}
