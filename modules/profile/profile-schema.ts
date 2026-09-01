import { z } from "zod";

// Self-service profile edits. A user may only change their own display name
// here — email (the login) and RBAC state are intentionally not editable from
// the profile page, and password changes go through Better Auth's own client
// endpoint (see the reused change-password form).

export const updateNameSchema = z.object({
  name: z.string().trim().min(1, "REQUIRED"),
});

export type UpdateNameInput = z.infer<typeof updateNameSchema>;

export function updateNameFormToRaw(formData: FormData) {
  return { name: formData.get("name") };
}

// --- Per-user preferences (§4.4) --------------------------------------------

// "" means "follow the organization default" — a real choice, distinct from
// having picked a value, so it is preserved rather than coerced to a default.
const inherit = <T extends string>(values: readonly T[]) =>
  z
    .string()
    .trim()
    .refine((v) => v === "" || (values as readonly string[]).includes(v), "INVALID")
    .transform((v) => (v === "" ? null : (v as T)));

export const preferencesSchema = z.object({
  locale: inherit(["en", "ar"] as const),
  theme: inherit(["light", "dark"] as const),
  calendar: inherit(["gregorian", "hijri", "dual"] as const),
  pageSize: z
    .string()
    .trim()
    .refine((v) => v === "" || /^\d+$/.test(v), "INVALID_NUMBER")
    .transform((v) => (v === "" ? null : Number(v)))
    .refine((n) => n === null || (n >= 5 && n <= 200), "OUT_OF_RANGE"),
  defaultWarehouseId: z
    .string()
    .trim()
    .transform((v) => (v === "" ? null : v)),
  defaultBankAccountId: z
    .string()
    .trim()
    .transform((v) => (v === "" ? null : v)),
});

export type PreferencesInput = z.infer<typeof preferencesSchema>;

export function preferencesFormToRaw(formData: FormData) {
  const str = (key: string) => (formData.get(key) as string | null) ?? "";
  return {
    locale: str("locale"),
    theme: str("theme"),
    calendar: str("calendar"),
    pageSize: str("pageSize"),
    defaultWarehouseId: str("defaultWarehouseId"),
    defaultBankAccountId: str("defaultBankAccountId"),
  };
}
