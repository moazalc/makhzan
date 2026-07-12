import "server-only";
import {
  Prisma,
  type AccountTxnType,
  type BankAccountType,
  type CreditDirection,
  type CreditEntryType,
} from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { offset, type ListParams } from "@/lib/list-params";
import { enforce } from "@/lib/rbac/enforce";
import { getCurrentUser } from "@/lib/rbac/session";
import type {
  BankAccountInput,
  TransferInput,
  ExpenseInput,
  ExpenseCategoryInput,
  SalaryInput,
  LoanInput,
  LoanRepaymentInput,
} from "./schema";

// Domain error with a short CODE the action layer maps to a localized message,
// mirroring warehouses' StockError.
export class BankError extends Error {
  constructor(
    public readonly code:
      | "ACCOUNT_NOT_FOUND"
      | "INSUFFICIENT_FUNDS"
      | "OVER_SETTLEMENT"
      | "SAME_ACCOUNT"
      | "CURRENCY_MISMATCH"
      | "RATE_REQUIRED"
      | "VENDOR_REQUIRED"
      | "LOAN_NOT_FOUND"
      | "LOAN_SETTLED",
  ) {
    super(code);
    this.name = "BankError";
  }
}

// Sort allowlists (architecture §8).
export const ACCOUNT_SORTABLE = ["ref", "name", "balance", "createdAt"] as const;
export const TXN_SORTABLE = ["createdAt"] as const;
export const TRANSFER_SORTABLE = ["ref", "createdAt"] as const;
export const EXPENSE_SORTABLE = ["ref", "amount", "date", "createdAt"] as const;
export const SALARY_SORTABLE = ["ref", "amount", "date", "createdAt"] as const;
export const LOAN_SORTABLE = ["ref", "principal", "date", "createdAt"] as const;

const ZERO = new Prisma.Decimal(0);
const dec = (v: string | number) => new Prisma.Decimal(v);

// ===========================================================================
// The two post-helpers — the single choke points where a balance ever moves.
// Both run INSIDE a caller transaction so the immutable ledger row and the
// denormalized balance are written atomically (the applyMovement pattern).
// ===========================================================================

type PostTxnArgs = {
  accountId: string;
  type: AccountTxnType;
  amountDelta: Prisma.Decimal; // signed
  counterpartyId?: string | null;
  transferId?: string | null;
  sourceType?: string | null;
  sourceId?: string | null;
  valueDate?: Date | null;
  description?: string | null;
  userId?: string | null;
  allowNegative?: boolean; // OPENING may set any starting balance
};

// Move an account's cash balance and append the immutable ledger row. Rejects a
// move that would overdraw the account (business rule) unless allowNegative.
async function postTransaction(tx: Prisma.TransactionClient, args: PostTxnArgs) {
  const account = await tx.bankAccount.findUnique({
    where: { id: args.accountId },
    select: { balance: true },
  });
  if (!account) throw new BankError("ACCOUNT_NOT_FOUND");

  const balanceAfter = account.balance.plus(args.amountDelta);
  if (!args.allowNegative && balanceAfter.lessThan(0)) {
    throw new BankError("INSUFFICIENT_FUNDS");
  }

  await tx.bankAccount.update({
    where: { id: args.accountId },
    data: { balance: balanceAfter },
  });

  return tx.accountTransaction.create({
    data: {
      accountId: args.accountId,
      type: args.type,
      amountDelta: args.amountDelta,
      balanceAfter,
      counterpartyId: args.counterpartyId ?? null,
      transferId: args.transferId ?? null,
      sourceType: args.sourceType ?? null,
      sourceId: args.sourceId ?? null,
      valueDate: args.valueDate ?? undefined,
      description: args.description ?? null,
      userId: args.userId ?? null,
    },
  });
}

type PostCreditArgs = {
  counterpartyId: string;
  currency: string;
  direction: CreditDirection;
  type: CreditEntryType;
  amountDelta: Prisma.Decimal; // signed
  cashTxnId?: string | null;
  sourceType?: string | null;
  sourceId?: string | null;
  valueDate?: Date | null;
  description?: string | null;
  userId?: string | null;
};

// Move a counterparty's obligation balance and append the immutable آجل row. An
// obligation can't drop below zero (you can't settle more than is owed).
async function postCreditEntry(
  tx: Prisma.TransactionClient,
  args: PostCreditArgs,
) {
  const key = {
    counterpartyId_currency_direction: {
      counterpartyId: args.counterpartyId,
      currency: args.currency,
      direction: args.direction,
    },
  };
  const existing = await tx.creditBalance.findUnique({
    where: key,
    select: { balance: true },
  });
  const current = existing?.balance ?? ZERO;
  const balanceAfter = current.plus(args.amountDelta);
  if (balanceAfter.lessThan(0)) throw new BankError("OVER_SETTLEMENT");

  await tx.creditBalance.upsert({
    where: key,
    create: {
      counterpartyId: args.counterpartyId,
      currency: args.currency,
      direction: args.direction,
      balance: balanceAfter,
    },
    update: { balance: balanceAfter },
  });

  return tx.creditEntry.create({
    data: {
      counterpartyId: args.counterpartyId,
      currency: args.currency,
      direction: args.direction,
      type: args.type,
      amountDelta: args.amountDelta,
      balanceAfter,
      cashTxnId: args.cashTxnId ?? null,
      sourceType: args.sourceType ?? null,
      sourceId: args.sourceId ?? null,
      valueDate: args.valueDate ?? undefined,
      description: args.description ?? null,
      userId: args.userId ?? null,
    },
  });
}

// ===========================================================================
// Bank accounts (CRUD)
// ===========================================================================

export type AccountStatusFilter = "active" | "archived";
export type ListAccountsParams = ListParams & { status?: AccountStatusFilter };

export async function listAccounts(params: ListAccountsParams) {
  await enforce("banking:read");
  const where: Prisma.BankAccountWhereInput = {
    status: params.status === "archived" ? "ARCHIVED" : "ACTIVE",
  };
  if (params.q) {
    where.OR = [
      { name: { contains: params.q, mode: "insensitive" } },
      { nameEn: { contains: params.q, mode: "insensitive" } },
      { ref: { contains: params.q, mode: "insensitive" } },
      { bankName: { contains: params.q, mode: "insensitive" } },
    ];
  }
  const orderBy: Prisma.BankAccountOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { createdAt: "desc" };

  const [rows, total] = await prisma.$transaction([
    prisma.bankAccount.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
    }),
    prisma.bankAccount.count({ where }),
  ]);
  return { rows, total };
}

export async function getAccount(id: string) {
  await enforce("banking:read");
  return prisma.bankAccount.findUnique({ where: { id } });
}

// Lightweight list for form pickers (transfer/expense/salary/loan account).
export async function listAccountOptions() {
  await enforce("banking:read");
  return prisma.bankAccount.findMany({
    where: { status: "ACTIVE" },
    orderBy: [{ isDefault: "desc" }, { name: "asc" }],
    select: { id: true, ref: true, name: true, currency: true, isDefault: true },
  });
}

// Third parties as counterparty options (loans/expenses). The banking module is
// allowed to read third parties directly; the picker only needs id/code/name.
export async function listCounterpartyOptions() {
  await enforce("banking:read");
  return prisma.thirdParty.findMany({
    where: { status: "ACTIVE" },
    orderBy: { name: "asc" },
    select: { id: true, code: true, name: true },
  });
}

export async function peekNextAccountRef(): Promise<string> {
  await enforce("banking:create");
  const last = await prisma.bankAccount.findFirst({
    orderBy: { ref: "desc" },
    select: { ref: true },
  });
  return computeNextRef("A", last?.ref);
}

export async function createAccount(input: BankAccountInput) {
  await enforce("banking:create");
  const user = await getCurrentUser();
  return prisma.$transaction(async (tx) => {
    const ref = input.ref?.trim() ? input.ref.trim() : await nextRef(tx, "bankAccount", "A");
    if (input.isDefault) {
      await tx.bankAccount.updateMany({
        where: { isDefault: true },
        data: { isDefault: false },
      });
    }
    const account = await tx.bankAccount.create({
      data: { ref, ...toAccountData(input) },
    });

    // Opening balance → one OPENING ledger row (allowed to set any start ≥ 0).
    const opening = input.openingBalance ? dec(input.openingBalance) : ZERO;
    if (!opening.isZero()) {
      await postTransaction(tx, {
        accountId: account.id,
        type: "OPENING",
        amountDelta: opening,
        sourceType: "MANUAL",
        description: "Opening balance",
        userId: user?.id ?? null,
        allowNegative: true,
      });
    }
    return account;
  });
}

export async function updateAccount(id: string, input: BankAccountInput) {
  await enforce("banking:update");
  return prisma.$transaction(async (tx) => {
    if (input.isDefault) {
      await tx.bankAccount.updateMany({
        where: { isDefault: true, id: { not: id } },
        data: { isDefault: false },
      });
    }
    return tx.bankAccount.update({
      where: { id },
      data: {
        ...(input.ref?.trim() ? { ref: input.ref.trim() } : {}),
        ...toAccountData(input),
      },
    });
  });
}

export async function archiveAccount(id: string) {
  await enforce("banking:archive");
  return prisma.bankAccount.update({
    where: { id },
    data: { status: "ARCHIVED", isDefault: false },
  });
}

export async function restoreAccount(id: string) {
  await enforce("banking:archive");
  return prisma.bankAccount.update({ where: { id }, data: { status: "ACTIVE" } });
}

// `openingBalance`/`ref` are handled by the caller; the currency of an existing
// account is left editable but never rewrites past ledger rows.
function toAccountData(input: BankAccountInput) {
  return {
    name: input.name ?? "",
    nameEn: input.nameEn ?? null,
    type: (input.type ?? "CASH") as BankAccountType,
    currency: input.currency,
    isDefault: input.isDefault,
    bankName: input.bankName ?? null,
    accountNumber: input.accountNumber ?? null,
    iban: input.iban ?? null,
    note: input.note ?? null,
  };
}

// ===========================================================================
// Cash ledger (reads)
// ===========================================================================

const txnInclude = {
  account: { select: { id: true, ref: true, name: true, currency: true } },
  counterparty: { select: { id: true, code: true, name: true } },
} satisfies Prisma.AccountTransactionInclude;

export type TransactionRow = Prisma.AccountTransactionGetPayload<{
  include: typeof txnInclude;
}>;

export async function listTransactions(
  params: ListParams & { accountId?: string; type?: AccountTxnType },
) {
  await enforce("banking:read");
  const where: Prisma.AccountTransactionWhereInput = {};
  if (params.accountId) where.accountId = params.accountId;
  if (params.type) where.type = params.type;
  if (params.q) {
    where.OR = [
      { description: { contains: params.q, mode: "insensitive" } },
      { counterparty: { name: { contains: params.q, mode: "insensitive" } } },
    ];
  }
  const [rows, total] = await prisma.$transaction([
    prisma.accountTransaction.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: offset(params),
      take: params.pageSize,
      include: txnInclude,
    }),
    prisma.accountTransaction.count({ where }),
  ]);
  return { rows, total };
}

// ===========================================================================
// Transfers (cross-currency: explicit manual rate)
// ===========================================================================

const transferInclude = {
  fromAccount: { select: { id: true, ref: true, name: true, currency: true } },
  toAccount: { select: { id: true, ref: true, name: true, currency: true } },
} satisfies Prisma.AccountTransferInclude;

export type TransferRow = Prisma.AccountTransferGetPayload<{
  include: typeof transferInclude;
}>;

export async function listTransfers(params: ListParams) {
  await enforce("banking:read");
  const where: Prisma.AccountTransferWhereInput = {};
  if (params.q) {
    where.OR = [
      { ref: { contains: params.q, mode: "insensitive" } },
      { note: { contains: params.q, mode: "insensitive" } },
      { fromAccount: { name: { contains: params.q, mode: "insensitive" } } },
      { toAccount: { name: { contains: params.q, mode: "insensitive" } } },
    ];
  }
  const orderBy: Prisma.AccountTransferOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { createdAt: "desc" };

  const [rows, total] = await prisma.$transaction([
    prisma.accountTransfer.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
      include: transferInclude,
    }),
    prisma.accountTransfer.count({ where }),
  ]);
  return { rows, total };
}

export async function createTransfer(input: TransferInput) {
  await enforce("banking:transfer");
  if (input.fromAccountId === input.toAccountId) {
    throw new BankError("SAME_ACCOUNT");
  }
  const user = await getCurrentUser();

  return prisma.$transaction(async (tx) => {
    const [from, to] = await Promise.all([
      tx.bankAccount.findUnique({
        where: { id: input.fromAccountId },
        select: { currency: true },
      }),
      tx.bankAccount.findUnique({
        where: { id: input.toAccountId },
        select: { currency: true },
      }),
    ]);
    if (!from || !to) throw new BankError("ACCOUNT_NOT_FOUND");

    const fromAmount = dec(input.fromAmount);
    const sameCurrency = from.currency === to.currency;

    // Same currency → rate is 1 and amounts match; different → require a rate.
    let rate: Prisma.Decimal;
    let toAmount: Prisma.Decimal;
    if (sameCurrency) {
      rate = dec(1);
      toAmount = fromAmount;
    } else {
      if (!input.rate) throw new BankError("RATE_REQUIRED");
      rate = dec(input.rate);
      toAmount = fromAmount.times(rate).toDecimalPlaces(2);
    }

    const ref = await nextRef(tx, "accountTransfer", "X");
    const transfer = await tx.accountTransfer.create({
      data: {
        ref,
        fromAccountId: input.fromAccountId,
        toAccountId: input.toAccountId,
        fromAmount,
        toAmount,
        rate,
        valueDate: input.date ? new Date(input.date) : undefined,
        note: input.note ?? null,
        userId: user?.id ?? null,
      },
    });

    // OUT of source first, so an insufficient balance aborts before the IN.
    await postTransaction(tx, {
      accountId: input.fromAccountId,
      type: "TRANSFER_OUT",
      amountDelta: fromAmount.negated(),
      transferId: transfer.id,
      sourceType: "TRANSFER",
      sourceId: transfer.id,
      valueDate: input.date ? new Date(input.date) : null,
      userId: user?.id ?? null,
    });
    await postTransaction(tx, {
      accountId: input.toAccountId,
      type: "TRANSFER_IN",
      amountDelta: toAmount,
      transferId: transfer.id,
      sourceType: "TRANSFER",
      sourceId: transfer.id,
      valueDate: input.date ? new Date(input.date) : null,
      userId: user?.id ?? null,
    });

    return transfer;
  });
}

// ===========================================================================
// Expense categories
// ===========================================================================

export async function listExpenseCategories() {
  await enforce("banking:read");
  return prisma.expenseCategory.findMany({
    orderBy: { name: "asc" },
    include: { _count: { select: { expenses: true } } },
  });
}

export async function createExpenseCategory(input: ExpenseCategoryInput) {
  await enforce("expenses:manage");
  return prisma.expenseCategory.create({
    data: { name: input.name ?? "", nameEn: input.nameEn ?? null, note: input.note ?? null },
  });
}

export async function updateExpenseCategory(id: string, input: ExpenseCategoryInput) {
  await enforce("expenses:manage");
  return prisma.expenseCategory.update({
    where: { id },
    data: { name: input.name ?? "", nameEn: input.nameEn ?? null, note: input.note ?? null },
  });
}

// ===========================================================================
// Expenses — cash (posts EXPENSE) or on credit (posts a PAYABLE آجل entry)
// ===========================================================================

const expenseInclude = {
  category: { select: { id: true, name: true, nameEn: true } },
  vendor: { select: { id: true, code: true, name: true } },
  account: { select: { id: true, ref: true, name: true } },
} satisfies Prisma.ExpenseInclude;

export type ExpenseRow = Prisma.ExpenseGetPayload<{ include: typeof expenseInclude }>;

export async function listExpenses(
  params: ListParams & { categoryId?: string },
) {
  await enforce("banking:read");
  const where: Prisma.ExpenseWhereInput = {};
  if (params.categoryId) where.categoryId = params.categoryId;
  if (params.q) {
    where.OR = [
      { ref: { contains: params.q, mode: "insensitive" } },
      { note: { contains: params.q, mode: "insensitive" } },
      { vendor: { name: { contains: params.q, mode: "insensitive" } } },
    ];
  }
  const orderBy: Prisma.ExpenseOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { date: "desc" };

  const [rows, total] = await prisma.$transaction([
    prisma.expense.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
      include: expenseInclude,
    }),
    prisma.expense.count({ where }),
  ]);
  return { rows, total };
}

export async function createExpense(input: ExpenseInput) {
  await enforce("expenses:manage");
  const user = await getCurrentUser();
  const amount = dec(input.amount);

  return prisma.$transaction(async (tx) => {
    let currency: string;
    let accountId: string | null = null;

    if (input.onCredit) {
      // On credit: an obligation to a known vendor, no cash yet.
      if (!input.vendorId) throw new BankError("VENDOR_REQUIRED");
      currency = input.currency;
    } else {
      // Cash: paid from an account, whose currency the expense inherits.
      const account = await tx.bankAccount.findUnique({
        where: { id: input.accountId! },
        select: { currency: true },
      });
      if (!account) throw new BankError("ACCOUNT_NOT_FOUND");
      currency = account.currency;
      accountId = input.accountId!;
    }

    const ref = await nextRef(tx, "expense", "E");
    const expense = await tx.expense.create({
      data: {
        ref,
        categoryId: input.categoryId,
        vendorId: input.vendorId ?? null,
        accountId,
        amount,
        currency,
        onCredit: input.onCredit,
        date: input.date ? new Date(input.date) : undefined,
        note: input.note ?? null,
        userId: user?.id ?? null,
      },
    });

    if (input.onCredit) {
      await postCreditEntry(tx, {
        counterpartyId: input.vendorId!,
        currency,
        direction: "PAYABLE",
        type: "ACCRUED",
        amountDelta: amount,
        sourceType: "EXPENSE",
        sourceId: expense.id,
        valueDate: input.date ? new Date(input.date) : null,
        description: input.note ?? null,
        userId: user?.id ?? null,
      });
    } else {
      await postTransaction(tx, {
        accountId: accountId!,
        type: "EXPENSE",
        amountDelta: amount.negated(),
        counterpartyId: input.vendorId ?? null,
        sourceType: "EXPENSE",
        sourceId: expense.id,
        valueDate: input.date ? new Date(input.date) : null,
        description: input.note ?? null,
        userId: user?.id ?? null,
      });
    }
    return expense;
  });
}

// ===========================================================================
// Salaries — cash out (posts SALARY)
// ===========================================================================

const salaryInclude = {
  account: { select: { id: true, ref: true, name: true } },
} satisfies Prisma.SalaryPaymentInclude;

export type SalaryRow = Prisma.SalaryPaymentGetPayload<{ include: typeof salaryInclude }>;

export async function listSalaries(params: ListParams) {
  await enforce("banking:read");
  const where: Prisma.SalaryPaymentWhereInput = {};
  if (params.q) {
    where.OR = [
      { ref: { contains: params.q, mode: "insensitive" } },
      { payeeName: { contains: params.q, mode: "insensitive" } },
      { period: { contains: params.q, mode: "insensitive" } },
    ];
  }
  const orderBy: Prisma.SalaryPaymentOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { date: "desc" };

  const [rows, total] = await prisma.$transaction([
    prisma.salaryPayment.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
      include: salaryInclude,
    }),
    prisma.salaryPayment.count({ where }),
  ]);
  return { rows, total };
}

export async function createSalary(input: SalaryInput) {
  await enforce("salaries:manage");
  const user = await getCurrentUser();
  const amount = dec(input.amount);

  return prisma.$transaction(async (tx) => {
    const account = await tx.bankAccount.findUnique({
      where: { id: input.accountId },
      select: { currency: true },
    });
    if (!account) throw new BankError("ACCOUNT_NOT_FOUND");

    const ref = await nextRef(tx, "salaryPayment", "S");
    const salary = await tx.salaryPayment.create({
      data: {
        ref,
        payeeName: input.payeeName ?? "",
        accountId: input.accountId,
        amount,
        currency: account.currency,
        period: input.period ?? null,
        date: input.date ? new Date(input.date) : undefined,
        note: input.note ?? null,
        userId: user?.id ?? null,
      },
    });

    await postTransaction(tx, {
      accountId: input.accountId,
      type: "SALARY",
      amountDelta: amount.negated(),
      sourceType: "SALARY",
      sourceId: salary.id,
      valueDate: input.date ? new Date(input.date) : null,
      description: input.payeeName ?? null,
      userId: user?.id ?? null,
    });
    return salary;
  });
}

// ===========================================================================
// Loans — running balance; disbursement (optional cash) + repayments
// ===========================================================================

const loanInclude = {
  counterparty: { select: { id: true, code: true, name: true } },
  account: { select: { id: true, ref: true, name: true } },
} satisfies Prisma.LoanInclude;

export type LoanRow = Prisma.LoanGetPayload<{ include: typeof loanInclude }>;

export async function listLoans(
  params: ListParams & { direction?: CreditDirection; status?: "OPEN" | "SETTLED" },
) {
  await enforce("banking:read");
  const where: Prisma.LoanWhereInput = {};
  if (params.direction) where.direction = params.direction;
  if (params.status) where.status = params.status;
  if (params.q) {
    where.OR = [
      { ref: { contains: params.q, mode: "insensitive" } },
      { counterparty: { name: { contains: params.q, mode: "insensitive" } } },
    ];
  }
  const orderBy: Prisma.LoanOrderByWithRelationInput = params.sort
    ? { [params.sort.field]: params.sort.dir }
    : { createdAt: "desc" };

  const [rows, total] = await prisma.$transaction([
    prisma.loan.findMany({
      where,
      orderBy,
      skip: offset(params),
      take: params.pageSize,
      include: loanInclude,
    }),
    prisma.loan.count({ where }),
  ]);
  return { rows, total };
}

export async function getLoan(id: string) {
  await enforce("banking:read");
  return prisma.loan.findUnique({ where: { id }, include: loanInclude });
}

// Establish a loan. Direction RECEIVABLE = I lent (cash leaves); PAYABLE = I
// borrowed (cash arrives). A cash leg is optional (pure credit → no cash). When
// present, the account's currency must match the loan's.
export async function createLoan(input: LoanInput) {
  await enforce("loans:manage");
  const user = await getCurrentUser();
  const principal = dec(input.principal);
  const lent = input.direction === "RECEIVABLE";

  return prisma.$transaction(async (tx) => {
    if (input.accountId) {
      const account = await tx.bankAccount.findUnique({
        where: { id: input.accountId },
        select: { currency: true },
      });
      if (!account) throw new BankError("ACCOUNT_NOT_FOUND");
      if (account.currency !== input.currency) throw new BankError("CURRENCY_MISMATCH");
    }

    const ref = await nextRef(tx, "loan", "L");
    const loan = await tx.loan.create({
      data: {
        ref,
        counterpartyId: input.counterpartyId,
        direction: input.direction,
        currency: input.currency,
        principal,
        outstanding: principal,
        accountId: input.accountId ?? null,
        date: input.date ? new Date(input.date) : undefined,
        note: input.note ?? null,
        userId: user?.id ?? null,
      },
    });

    // Cash leg (optional): lent → money out; borrowed → money in.
    let cashTxnId: string | null = null;
    if (input.accountId) {
      const txn = await postTransaction(tx, {
        accountId: input.accountId,
        type: lent ? "LOAN_OUT" : "LOAN_IN",
        amountDelta: lent ? principal.negated() : principal,
        counterpartyId: input.counterpartyId,
        sourceType: "LOAN",
        sourceId: loan.id,
        valueDate: input.date ? new Date(input.date) : null,
        userId: user?.id ?? null,
      });
      cashTxnId = txn.id;
    }

    // آجل leg: the principal becomes an obligation in the loan's direction.
    await postCreditEntry(tx, {
      counterpartyId: input.counterpartyId,
      currency: input.currency,
      direction: input.direction,
      type: "LOAN_GIVEN",
      amountDelta: principal,
      cashTxnId,
      sourceType: "LOAN",
      sourceId: loan.id,
      valueDate: input.date ? new Date(input.date) : null,
      description: input.note ?? null,
      userId: user?.id ?? null,
    });

    return loan;
  });
}

// Repay against a loan. Moves cash the opposite way of the disbursement and
// shrinks the obligation. Settles the loan when its balance reaches zero.
export async function repayLoan(loanId: string, input: LoanRepaymentInput) {
  await enforce("loans:manage");
  const user = await getCurrentUser();
  const amount = dec(input.amount);

  return prisma.$transaction(async (tx) => {
    const loan = await tx.loan.findUnique({ where: { id: loanId } });
    if (!loan) throw new BankError("LOAN_NOT_FOUND");
    if (loan.status === "SETTLED") throw new BankError("LOAN_SETTLED");

    // Per-loan check: can't repay more than THIS loan's remaining balance.
    if (amount.greaterThan(loan.outstanding)) throw new BankError("OVER_SETTLEMENT");

    const lent = loan.direction === "RECEIVABLE";

    // Cash leg: lent → repayment comes IN; borrowed → I pay OUT.
    let cashTxnId: string | null = null;
    if (input.accountId) {
      const account = await tx.bankAccount.findUnique({
        where: { id: input.accountId },
        select: { currency: true },
      });
      if (!account) throw new BankError("ACCOUNT_NOT_FOUND");
      if (account.currency !== loan.currency) throw new BankError("CURRENCY_MISMATCH");

      const txn = await postTransaction(tx, {
        accountId: input.accountId,
        type: lent ? "LOAN_IN" : "LOAN_OUT",
        amountDelta: lent ? amount : amount.negated(),
        counterpartyId: loan.counterpartyId,
        sourceType: "LOAN",
        sourceId: loan.id,
        valueDate: input.date ? new Date(input.date) : null,
        userId: user?.id ?? null,
      });
      cashTxnId = txn.id;
    }

    // آجل leg: reduce the party-level obligation.
    const entry = await postCreditEntry(tx, {
      counterpartyId: loan.counterpartyId,
      currency: loan.currency,
      direction: loan.direction,
      type: "LOAN_REPAID",
      amountDelta: amount.negated(),
      cashTxnId,
      sourceType: "LOAN",
      sourceId: loan.id,
      valueDate: input.date ? new Date(input.date) : null,
      description: input.note ?? null,
      userId: user?.id ?? null,
    });

    // Reduce this loan's own remaining and settle it when fully repaid.
    const outstanding = loan.outstanding.minus(amount);
    await tx.loan.update({
      where: { id: loan.id },
      data: {
        outstanding,
        status: outstanding.isZero() ? "SETTLED" : "OPEN",
      },
    });
    return entry;
  });
}

// ===========================================================================
// الآجل / credit ledger (reads)
// ===========================================================================

const creditBalanceInclude = {
  counterparty: { select: { id: true, code: true, name: true } },
} satisfies Prisma.CreditBalanceInclude;

export type CreditBalanceRow = Prisma.CreditBalanceGetPayload<{
  include: typeof creditBalanceInclude;
}>;

// The آجل overview: outstanding obligations, non-zero first. Optionally scoped
// to one counterparty.
export async function listCreditBalances(
  params: ListParams & { counterpartyId?: string; direction?: CreditDirection },
) {
  await enforce("banking:read");
  const where: Prisma.CreditBalanceWhereInput = {};
  if (params.counterpartyId) where.counterpartyId = params.counterpartyId;
  if (params.direction) where.direction = params.direction;
  if (params.q) {
    where.counterparty = { name: { contains: params.q, mode: "insensitive" } };
  }
  const [rows, total] = await prisma.$transaction([
    prisma.creditBalance.findMany({
      where,
      orderBy: [{ balance: "desc" }, { updatedAt: "desc" }],
      skip: offset(params),
      take: params.pageSize,
      include: creditBalanceInclude,
    }),
    prisma.creditBalance.count({ where }),
  ]);
  return { rows, total };
}

// ===========================================================================
// Ref generation (A0001 / X0001 / E0001 / S0001 / L0001)
// ===========================================================================

function computeNextRef(prefix: string, last: string | null | undefined): string {
  const n = last ? parseInt(last.replace(/\D/g, ""), 10) || 0 : 0;
  return `${prefix}${String(n + 1).padStart(4, "0")}`;
}

// Generic "next ref" for the ref-bearing banking models. The `@unique` on `ref`
// is the backstop against a race.
async function nextRef(
  tx: Prisma.TransactionClient,
  model: "bankAccount" | "accountTransfer" | "expense" | "salaryPayment" | "loan",
  prefix: string,
): Promise<string> {
  // Each delegate shares the same findFirst shape; narrow per model. The cast
  // goes through `unknown` because the delegate union doesn't structurally
  // overlap this minimal shape.
  const last = await (
    tx[model] as unknown as {
      findFirst: (args: {
        orderBy: { ref: "desc" };
        select: { ref: true };
      }) => Promise<{ ref: string } | null>;
    }
  ).findFirst({ orderBy: { ref: "desc" }, select: { ref: true } });
  return computeNextRef(prefix, last?.ref);
}
