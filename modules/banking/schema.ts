import { z } from "zod";
import { CURRENCY_CODES } from "@/lib/currencies";
import { ACCOUNT_COLORS } from "./colors";

// Validation for the banking module, imported by Server Actions (authoritative)
// and available to client forms. Error messages are short CODES the UI maps to
// localized strings (see banking.errors). Mirrors the warehouses schema style.

// Trim, and treat empty strings as "not provided".
const text = z
  .string()
  .trim()
  .transform((v) => (v === "" ? undefined : v));

// A required, strictly-positive money amount (rejects "", "0", "0.00", negatives).
const money = z
  .string()
  .trim()
  .regex(/^\d+(\.\d+)?$/, { message: "INVALID_NUMBER" })
  .refine((v) => Number(v) > 0, { message: "MUST_BE_POSITIVE" });

// Optional non-negative money (empty → undefined; e.g. opening balance).
const moneyOptional = text.optional().pipe(
  z
    .string()
    .regex(/^\d+(\.\d+)?$/, { message: "INVALID_NUMBER" })
    .optional(),
);

// Optional positive rate (empty → undefined; required at the service layer only
// for cross-currency transfers).
const rateOptional = text.optional().pipe(
  z
    .string()
    .regex(/^\d+(\.\d+)?$/, { message: "INVALID_NUMBER" })
    .refine((v) => Number(v) > 0, { message: "MUST_BE_POSITIVE" })
    .optional(),
);

const currency = z.enum(CURRENCY_CODES, { message: "REQUIRED" });
const accountType = z.enum(["CASH", "CURRENT", "SAVINGS"]).default("CASH");
// Optional recognition colour — "" (the "no colour" radio) means clear it.
const accountColor = text.optional().pipe(z.enum(ACCOUNT_COLORS).optional());
const direction = z.enum(["RECEIVABLE", "PAYABLE"], { message: "REQUIRED" });

// --- Bank account CRUD ------------------------------------------------------

export const bankAccountInputSchema = z
  .object({
    ref: text.optional(),
    name: text.optional(), // required (Arabic) — checked below
    nameEn: text.optional(),
    type: accountType,
    currency,
    color: accountColor,
    isDefault: z.boolean().default(false),
    openingBalance: moneyOptional,
    minAllowed: moneyOptional, // الحد الادنى المسموح — hard floor
    minThreshold: moneyOptional, // الحد الادنى المحدد — soft alert
    bankName: text.optional(),
    accountNumber: text.optional(),
    iban: text.optional(),
    note: text.optional(),
  })
  .superRefine((data, ctx) => {
    if (!data.name) {
      ctx.addIssue({ code: "custom", path: ["name"], message: "REQUIRED" });
    }
  });
export type BankAccountInput = z.infer<typeof bankAccountInputSchema>;

// --- Transfer ---------------------------------------------------------------

export const transferInputSchema = z
  .object({
    fromAccountId: z.string().min(1, { message: "REQUIRED" }),
    toAccountId: z.string().min(1, { message: "REQUIRED" }),
    fromAmount: money,
    /** What arrived, when the two accounts differ in currency: an exchange. */
    toAmount: moneyOptional,
    /** Instead of `toAmount`, for a caller that knows the rate. */
    rate: rateOptional,
    date: text.optional(),
    note: text.optional(),
    /** The bank's reference (or SWIFT) for the transfer, on both legs. */
    externalRef: text.optional(),
  })
  .superRefine((data, ctx) => {
    if (data.fromAccountId && data.fromAccountId === data.toAccountId) {
      ctx.addIssue({ code: "custom", path: ["toAccountId"], message: "SAME_ACCOUNT" });
    }
  });
export type TransferInput = z.infer<typeof transferInputSchema>;

// --- Settlement between two third parties (حوالة / مقاصة) -------------------
//
// No "kind" field: نقل a debt to another party and مقاصة against the same
// party's own opposite balance are the same two legs. The only structural rule
// the form can check is the no-op — the same party, currency AND direction on
// both legs — because everything else needs the ledger. See settlements.ts.

export const partySettlementInputSchema = z
  .object({
    fromPartyId: z.string().min(1, { message: "REQUIRED" }),
    fromCurrency: currency,
    fromDirection: direction,
    fromAmount: money,
    toPartyId: z.string().min(1, { message: "REQUIRED" }),
    toCurrency: currency,
    toDirection: direction,
    rate: rateOptional, // required by the service when currencies differ
    date: text.optional(),
    note: text.optional(),
  })
  .superRefine((data, ctx) => {
    if (
      data.fromPartyId &&
      data.fromPartyId === data.toPartyId &&
      data.fromCurrency === data.toCurrency &&
      data.fromDirection === data.toDirection
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["toDirection"],
        message: "SETTLEMENT_NO_OP",
      });
    }
  });
export type PartySettlementInput = z.infer<typeof partySettlementInputSchema>;

// --- Expense category -------------------------------------------------------

export const expenseCategoryInputSchema = z
  .object({
    name: text.optional(),
    nameEn: text.optional(),
    note: text.optional(),
  })
  .superRefine((data, ctx) => {
    if (!data.name) {
      ctx.addIssue({ code: "custom", path: ["name"], message: "REQUIRED" });
    }
  });
export type ExpenseCategoryInput = z.infer<typeof expenseCategoryInputSchema>;

// --- Misc. expense (recorded UNPAID; currency inherited from the account) ----

export const expenseInputSchema = z.object({
  categoryId: z.string().min(1, { message: "REQUIRED" }),
  accountId: z.string().min(1, { message: "REQUIRED" }),
  amount: money,
  /** One rate, "1 of its own currency = ?" (lib/deal-rate.ts). */
  rate: rateOptional,
  date: text.optional(),
  note: text.optional(),
});
export type ExpenseInput = z.infer<typeof expenseInputSchema>;

// A payment against an expense. `accountId` overrides the expense's account.
// `amount` is always in the expense's currency; `rate` is the payment's one rate
// (lib/deal-rate.ts).
export const expensePaymentInputSchema = z.object({
  amount: money,
  accountId: text.optional(),
  rate: rateOptional,
  date: text.optional(),
  note: text.optional(),
  externalRef: text.optional(),
});
export type ExpensePaymentInput = z.infer<typeof expensePaymentInputSchema>;

// --- Payroll: employee ------------------------------------------------------

const employeeStatus = z.enum(["ACTIVE", "ARCHIVED"]).default("ACTIVE");

export const employeeInputSchema = z
  .object({
    ref: text.optional(),
    name: text.optional(), // required (Arabic) — checked below
    nameEn: text.optional(),
    userId: text.optional(), // optional login-user link
    baseSalary: money,
    currency,
    status: employeeStatus,
    note: text.optional(),
  })
  .superRefine((data, ctx) => {
    if (!data.name) {
      ctx.addIssue({ code: "custom", path: ["name"], message: "REQUIRED" });
    }
  });
export type EmployeeInput = z.infer<typeof employeeInputSchema>;

// --- Payroll: advance (سلفة) + cash repayment -------------------------------

export const advanceInputSchema = z.object({
  employeeId: z.string().min(1, { message: "REQUIRED" }),
  amount: money,
  accountId: z.string().min(1, { message: "REQUIRED" }),
  /** One rate, "1 of its own currency = ?" (lib/deal-rate.ts). */
  rate: rateOptional,
  date: text.optional(),
  note: text.optional(),
  /** The bank's own reference for it. */
  externalRef: text.optional(),
});
export type AdvanceInput = z.infer<typeof advanceInputSchema>;

export const advanceRepaymentInputSchema = advanceInputSchema;
export type AdvanceRepaymentInput = z.infer<typeof advanceRepaymentInputSchema>;

// --- Payroll: payslip + salary payment --------------------------------------

export const payslipInputSchema = z.object({
  employeeId: z.string().min(1, { message: "REQUIRED" }),
  period: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}$/, { message: "INVALID_PERIOD" }),
  grossSalary: moneyOptional, // defaults to the employee's baseSalary
  /** One rate, "1 of its own currency = ?" (lib/deal-rate.ts). */
  rate: rateOptional,
  note: text.optional(),
});
export type PayslipInput = z.infer<typeof payslipInputSchema>;

// A salary payment: net cash (المبلغ) + advance deduction (قيمة الخصم). Both are
// optional/non-negative here; the service rejects a zero-total payment.
export const salaryPaymentInputSchema = z.object({
  amount: moneyOptional,
  advanceDeduction: moneyOptional,
  accountId: text.optional(),
  /** One rate, "1 of its own currency = ?" (lib/deal-rate.ts). */
  rate: rateOptional,
  date: text.optional(),
  note: text.optional(),
  /** The bank's own reference for it. */
  externalRef: text.optional(),
});
export type SalaryPaymentInput = z.infer<typeof salaryPaymentInputSchema>;

// --- Loan + repayment -------------------------------------------------------

export const loanInputSchema = z.object({
  counterpartyId: z.string().min(1, { message: "REQUIRED" }),
  direction,
  currency,
  principal: money,
  accountId: text.optional(), // optional cash leg
  /** One rate, "1 of its own currency = ?" (lib/deal-rate.ts). */
  rate: rateOptional,
  date: text.optional(),
  note: text.optional(),
});
export type LoanInput = z.infer<typeof loanInputSchema>;

export const loanRepaymentInputSchema = z.object({
  amount: money,
  accountId: text.optional(),
  /** One rate, "1 of its own currency = ?" (lib/deal-rate.ts). */
  rate: rateOptional,
  date: text.optional(),
  note: text.optional(),
  /** The bank's own reference for it. */
  externalRef: text.optional(),
});
export type LoanRepaymentInput = z.infer<typeof loanRepaymentInputSchema>;

// --- FormData readers -------------------------------------------------------

const str = (fd: FormData, key: string) => (fd.get(key) as string | null) ?? "";

// A ref left equal to the suggested value means the user accepted the
// pre-filled suggestion rather than typing their own — treat it as unset so
// the service consumes the sequence (and actually advances the counter)
// instead of reusing the same peeked string forever.
function refOrAccepted(fd: FormData): string {
  const ref = str(fd, "ref").trim();
  const suggested = str(fd, "refSuggested").trim();
  return ref && ref === suggested ? "" : ref;
}

export function accountFormToRaw(fd: FormData) {
  return {
    ref: refOrAccepted(fd),
    name: str(fd, "name"),
    nameEn: str(fd, "nameEn"),
    type: str(fd, "type") || "CASH",
    currency: str(fd, "currency"),
    color: str(fd, "color"),
    isDefault: fd.get("isDefault") === "on",
    openingBalance: str(fd, "openingBalance"),
    minAllowed: str(fd, "minAllowed"),
    minThreshold: str(fd, "minThreshold"),
    bankName: str(fd, "bankName"),
    accountNumber: str(fd, "accountNumber"),
    iban: str(fd, "iban"),
    note: str(fd, "note"),
  };
}

export function transferFormToRaw(fd: FormData) {
  return {
    fromAccountId: str(fd, "fromAccountId"),
    toAccountId: str(fd, "toAccountId"),
    fromAmount: str(fd, "fromAmount"),
    toAmount: str(fd, "toAmount"),
    rate: str(fd, "rate"),
    date: str(fd, "date"),
    note: str(fd, "note"),
    externalRef: str(fd, "externalRef"),
  };
}

export function partySettlementFormToRaw(fd: FormData) {
  return {
    fromPartyId: str(fd, "fromPartyId"),
    fromCurrency: str(fd, "fromCurrency"),
    fromDirection: str(fd, "fromDirection"),
    fromAmount: str(fd, "fromAmount"),
    toPartyId: str(fd, "toPartyId"),
    toCurrency: str(fd, "toCurrency"),
    toDirection: str(fd, "toDirection"),
    rate: str(fd, "rate"),
    date: str(fd, "date"),
    note: str(fd, "note"),
  };
}

export function expenseCategoryFormToRaw(fd: FormData) {
  return {
    name: str(fd, "name"),
    nameEn: str(fd, "nameEn"),
    note: str(fd, "note"),
  };
}

export function expenseFormToRaw(fd: FormData) {
  return {
    categoryId: str(fd, "categoryId"),
    accountId: str(fd, "accountId"),
    amount: str(fd, "amount"),
    date: str(fd, "date"),
    rate: str(fd, "rate"),
    note: str(fd, "note"),
  };
}

export function expensePaymentFormToRaw(fd: FormData) {
  return {
    amount: str(fd, "amount"),
    accountId: str(fd, "accountId"),
    rate: str(fd, "rate"),
    date: str(fd, "date"),
    note: str(fd, "note"),
    externalRef: str(fd, "externalRef"),
  };
}

export function employeeFormToRaw(fd: FormData) {
  return {
    ref: refOrAccepted(fd),
    name: str(fd, "name"),
    nameEn: str(fd, "nameEn"),
    userId: str(fd, "userId"),
    baseSalary: str(fd, "baseSalary"),
    currency: str(fd, "currency"),
    status: str(fd, "status") || "ACTIVE",
    note: str(fd, "note"),
  };
}

export function advanceFormToRaw(fd: FormData) {
  return {
    employeeId: str(fd, "employeeId"),
    amount: str(fd, "amount"),
    accountId: str(fd, "accountId"),
    date: str(fd, "date"),
    rate: str(fd, "rate"),
    note: str(fd, "note"),
    externalRef: str(fd, "externalRef"),
  };
}

export function payslipFormToRaw(fd: FormData) {
  return {
    employeeId: str(fd, "employeeId"),
    period: str(fd, "period"),
    grossSalary: str(fd, "grossSalary"),
    rate: str(fd, "rate"),
    note: str(fd, "note"),
  };
}

export function salaryPaymentFormToRaw(fd: FormData) {
  return {
    amount: str(fd, "amount"),
    advanceDeduction: str(fd, "advanceDeduction"),
    accountId: str(fd, "accountId"),
    date: str(fd, "date"),
    rate: str(fd, "rate"),
    note: str(fd, "note"),
    externalRef: str(fd, "externalRef"),
  };
}

export function loanFormToRaw(fd: FormData) {
  return {
    counterpartyId: str(fd, "counterpartyId"),
    direction: str(fd, "direction"),
    currency: str(fd, "currency"),
    principal: str(fd, "principal"),
    accountId: str(fd, "accountId"),
    date: str(fd, "date"),
    rate: str(fd, "rate"),
    note: str(fd, "note"),
  };
}

export function loanRepaymentFormToRaw(fd: FormData) {
  return {
    amount: str(fd, "amount"),
    accountId: str(fd, "accountId"),
    date: str(fd, "date"),
    rate: str(fd, "rate"),
    note: str(fd, "note"),
    externalRef: str(fd, "externalRef"),
  };
}

// --- Manual ledger entries (spec §4) ----------------------------------------
//
// The first field is a REQUIRED discriminator and the rest of the form follows
// from it. That is the whole design: a manual row must declare what kind of
// thing it is, so nothing arrives as a free-form amount that reporting then has
// to guess about.
//
// `amount` is always a positive magnitude and the SIGN comes from a separate
// select, because the shared `money` helper rejects negatives and because
// "money out, 500" is a safer thing to type than "-500".

const manualSign = z.enum(["in", "out"], { message: "REQUIRED" });

// A checkbox the form only shows when the amount exceeds what the party owes.
// Absent (or "off") means "not acknowledged", which is the safe default: taking
// more than is owed puts the party IN CREDIT, and nobody should discover that
// position later by finding it on a statement.
// `.optional()` LAST, so the key is optional in the inferred type as well as at
// runtime: an unchecked checkbox is absent from FormData entirely, and every
// caller that never takes a party into credit should not have to say so.
const acknowledgement = z
  .union([z.literal("on"), z.literal("true"), z.literal(true)])
  .transform(() => true as const)
  .optional();

const manualBase = {
  accountId: z.string().min(1, { message: "REQUIRED" }),
  amount: money,
  /** One rate, "1 of its own currency = ?" (lib/deal-rate.ts). */
  rate: rateOptional,
  date: text.optional(),
  // The other side's reference for this movement. Free text and optional by
  // design: it is transcribed from whatever paper is in front of the user, and
  // no format we could impose would fit every bank they deal with. On every
  // kind, because a starting balance and an adjustment are just as likely to be
  // reconciling against a statement as a receipt is.
  externalRef: text.optional(),
  note: text.optional(),
};

export const manualTxnInputSchema = z.discriminatedUnion("kind", [
  // رصيد أول المدة. Must be dated on or before the account's earliest row, and
  // there may be only one live one per account — both enforced against the
  // LEDGER in manual.ts, not here: the form cannot see other rows.
  z.object({ kind: z.literal("OPENING"), sign: manualSign, ...manualBase }),
  // Money in, settling a RECEIVABLE. The credit leg is posted atomically with
  // the cash leg — the two sides can never be typed independently.
  z.object({
    kind: z.literal("RECEIVE"),
    counterpartyId: z.string().min(1, { message: "REQUIRED" }),
    /** The debt's currency, which `amount` is in. The account's when omitted. */
    debtCurrency: currency.optional(),
    acceptCredit: acknowledgement,
    ...manualBase,
  }),
  // Money out, settling a PAYABLE.
  z.object({
    kind: z.literal("PAY"),
    counterpartyId: z.string().min(1, { message: "REQUIRED" }),
    /** The debt's currency, which `amount` is in. The account's when omitted. */
    debtCurrency: currency.optional(),
    acceptCredit: acknowledgement,
    ...manualBase,
  }),
  // The owner paying money into / taking money out of the business. No party,
  // no direction to choose: the kind IS the direction.
  z.object({ kind: z.literal("OWNER_IN"), ...manualBase }),
  z.object({ kind: z.literal("OWNER_OUT"), ...manualBase }),
  // تسوية. A reason is required and non-blank: it is the row's entire audit
  // value, and an adjustment is excluded from reporting precisely because it is
  // an assertion rather than a document.
  z.object({
    kind: z.literal("ADJUSTMENT"),
    sign: manualSign,
    reason: z.string().trim().min(1, { message: "REQUIRED" }),
    ...manualBase,
  }),
]);
export type ManualTxnInput = z.infer<typeof manualTxnInputSchema>;

export function manualTxnFormToRaw(formData: FormData) {
  return {
    kind: formData.get("kind"),
    accountId: formData.get("accountId"),
    counterpartyId: formData.get("counterpartyId"),
    sign: formData.get("sign"),
    amount: formData.get("amount"),
    rate: formData.get("rate") ?? undefined,
    debtCurrency: formData.get("debtCurrency") ?? undefined,
    reason: formData.get("reason"),
    date: formData.get("date"),
    externalRef: formData.get("externalRef"),
    note: formData.get("note"),
    // An unchecked checkbox is absent from FormData entirely, which the
    // `acknowledgement` parser reads as "not acknowledged".
    acceptCredit: formData.get("acceptCredit") ?? undefined,
  };
}

// A party's starting position. No cash moves, so it has no business on a bank
// account screen — it lives on the third-party page and posts one CreditEntry.
export const partyOpeningInputSchema = z.object({
  counterpartyId: z.string().min(1, { message: "REQUIRED" }),
  currency,
  direction,
  amount: money,
  date: text.optional(),
  note: text.optional(),
});
export type PartyOpeningInput = z.infer<typeof partyOpeningInputSchema>;

export function partyOpeningFormToRaw(formData: FormData) {
  return {
    counterpartyId: formData.get("counterpartyId"),
    currency: formData.get("currency"),
    direction: formData.get("direction"),
    amount: formData.get("amount"),
    date: formData.get("date"),
    note: formData.get("note"),
  };
}

// تسوية على حساب جهة — a party's obligation corrected by hand, with NO cash leg.
//
// The debt-ledger twin of the cash `ADJUSTMENT`: where that one says "this
// drawer is 20 short", this says "Ahmed owes me 3,000". It is a separate schema
// rather than another member of `manualTxnInputSchema` because that union's
// shared base requires an `accountId`, and this operation has no account — no
// money moves.
//
// `currency` and `direction` are explicit rather than derived: a receipt takes
// both from the paying account, and there is no paying account here.
export const partyAdjustmentInputSchema = z.object({
  counterpartyId: z.string().min(1, { message: "REQUIRED" }),
  currency,
  direction,
  // Raises or lowers the obligation. Named for the BALANCE rather than for cash,
  // because no cash moves — "in"/"out" would be a lie about what happened.
  sign: z.enum(["up", "down"], { message: "REQUIRED" }),
  amount: money,
  // Required and non-blank: with no document behind the row, the reason IS the
  // audit trail. Same rule as the cash adjustment.
  reason: z.string().trim().min(1, { message: "REQUIRED" }),
  date: text.optional(),
});
export type PartyAdjustmentInput = z.infer<typeof partyAdjustmentInputSchema>;

/**
 * The four things an adjustment can do, as one field.
 *
 * The service takes `direction` and `sign` because they are genuinely two
 * separate facts — WHICH of the party's two balances, and WHICH WAY it moves.
 * The form asks once, in a sentence, and this decodes it: two dropdowns of
 * accounting words made a reader work out that "we owe them / decrease" and
 * "they owe us / increase" are different acts, when the only thing they need to
 * pick is the one that describes what happened.
 */
export const PARTY_ADJUSTMENT_MOVES = {
  OWES_US_MORE: { direction: "RECEIVABLE", sign: "up" },
  OWES_US_LESS: { direction: "RECEIVABLE", sign: "down" },
  WE_OWE_MORE: { direction: "PAYABLE", sign: "up" },
  WE_OWE_LESS: { direction: "PAYABLE", sign: "down" },
} as const;

export type PartyAdjustmentMove = keyof typeof PARTY_ADJUSTMENT_MOVES;

export function partyAdjustmentFormToRaw(formData: FormData) {
  const move = PARTY_ADJUSTMENT_MOVES[formData.get("move") as PartyAdjustmentMove];
  return {
    counterpartyId: formData.get("counterpartyId"),
    currency: formData.get("currency"),
    // Undefined rather than null when `move` is unrecognized, so the schema
    // reports the field as missing instead of as the wrong type.
    direction: move?.direction,
    sign: move?.sign,
    amount: formData.get("amount"),
    reason: formData.get("reason"),
    date: formData.get("date"),
  };
}

// Undoing a manual row. The reason is the reversal's entire audit value; the
// date defaults to today and may never precede the original (spec §4.9.6).
export const reversalInputSchema = z.object({
  reason: z.string().trim().min(1, { message: "REQUIRED" }),
  date: text.optional(),
});
export type ReversalInput = z.infer<typeof reversalInputSchema>;

export function reversalFormToRaw(formData: FormData) {
  return { reason: formData.get("reason"), date: formData.get("date") };
}
