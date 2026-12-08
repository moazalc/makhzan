import { z } from "zod";

// Validation for the books module's forms. Messages are short codes the UI maps
// to localized strings (books.errors), as in the banking schema.

const text = z
  .string()
  .trim()
  .transform((v) => (v === "" ? undefined : v));

const name = z.string().trim().min(1, { message: "REQUIRED" });

export const accountInputSchema = z.object({
  type: z.enum(["ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE"], { message: "REQUIRED" }),
  code: text.optional().pipe(z.string().regex(/^\d+$/, { message: "CODE_OUT_OF_RANGE" }).optional()),
  name,
  nameEn: text.optional(),
});
export type AccountInput = z.infer<typeof accountInputSchema>;

export const accountRenameSchema = z.object({ name, nameEn: text.optional() });
export type AccountRenameInput = z.infer<typeof accountRenameSchema>;

const str = (fd: FormData, key: string) => (fd.get(key) as string | null) ?? "";

export const accountFormToRaw = (fd: FormData) => ({
  type: str(fd, "type"),
  code: str(fd, "code"),
  name: str(fd, "name"),
  nameEn: str(fd, "nameEn"),
});

export const accountRenameFormToRaw = (fd: FormData) => ({ name: str(fd, "name"), nameEn: str(fd, "nameEn") });

// A manual journal entry (Decision 8). The line count is checked by the service
// (TOO_FEW_LINES), not here, so a tampered form gets the same readable code.
const manualLineSchema = z.object({
  accountId: z.string().min(1, { message: "REQUIRED" }),
  side: z.enum(["DEBIT", "CREDIT"]),
  amount: z.string().trim(),
  currency: z.enum(["USD", "LYD", "AED"]),
  rate: z.string().trim(),
});

export const manualEntrySchema = z.object({
  date: text.optional(),
  reason: z.string().trim().min(1, { message: "REQUIRED" }),
  lines: z.array(manualLineSchema),
});
export type ManualEntryInput = z.input<typeof manualEntrySchema>;

export const reverseEntrySchema = z.object({ reason: z.string().trim().min(1, { message: "REQUIRED" }) });
