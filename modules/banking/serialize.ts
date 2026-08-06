import type { BankAccount, Employee } from "@/lib/generated/prisma/client";

// Flattens a persisted account into a plain shape the client form consumes as
// default values (nullable text → "" so inputs stay controlled-safe). Decimals
// aren't sent to the form: `balance` is display-only and `openingBalance` is a
// create-time concept, not an editable field.
export type AccountFormValues = {
  id: string;
  ref: string;
  name: string;
  nameEn: string;
  type: string;
  currency: string;
  color: string;
  isDefault: boolean;
  minAllowed: string;
  minThreshold: string;
  bankName: string;
  accountNumber: string;
  iban: string;
  note: string;
};

export function serializeAccountForForm(a: BankAccount): AccountFormValues {
  return {
    id: a.id,
    ref: a.ref,
    name: a.name,
    nameEn: a.nameEn ?? "",
    type: a.type,
    currency: a.currency,
    color: a.color ?? "",
    isDefault: a.isDefault,
    minAllowed: a.minAllowed?.toString() ?? "",
    minThreshold: a.minThreshold?.toString() ?? "",
    bankName: a.bankName ?? "",
    accountNumber: a.accountNumber ?? "",
    iban: a.iban ?? "",
    note: a.note ?? "",
  };
}

export type EmployeeFormValues = {
  id: string;
  ref: string;
  name: string;
  nameEn: string;
  userId: string;
  baseSalary: string;
  currency: string;
  note: string;
};

export function serializeEmployeeForForm(e: Employee): EmployeeFormValues {
  return {
    id: e.id,
    ref: e.ref,
    name: e.name,
    nameEn: e.nameEn ?? "",
    userId: e.userId ?? "",
    baseSalary: e.baseSalary.toString(),
    currency: e.currency,
    note: e.note ?? "",
  };
}
