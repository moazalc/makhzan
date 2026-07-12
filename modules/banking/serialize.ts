import type { BankAccount } from "@/lib/generated/prisma/client";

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
  isDefault: boolean;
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
    isDefault: a.isDefault,
    bankName: a.bankName ?? "",
    accountNumber: a.accountNumber ?? "",
    iban: a.iban ?? "",
    note: a.note ?? "",
  };
}
