import { z } from "zod";

// Validation for user create/edit, shared by the Server Actions (authoritative)
// and available to the client forms. Error messages are short CODES.

const MIN_PASSWORD = 8;

// Trim, and treat empty strings as "not provided".
const text = z.string().trim().transform((v) => (v === "" ? undefined : v));
const email = z
  .string()
  .trim()
  .min(1, "REQUIRED")
  .pipe(z.email({ message: "INVALID_EMAIL" }));

// A user may hold several roles: getCurrentUser already unions the permissions
// of all of them, and "warehouse clerk + cashier" is a real person. Empty is
// valid — an account with no role has no permissions, which is a safe default.
const roleIds = z.array(z.string().trim().min(1)).default([]);

export const createUserSchema = z.object({
  name: z.string().trim().min(1, "REQUIRED"),
  email,
  password: z.string().min(MIN_PASSWORD, "PASSWORD_SHORT"),
  roleIds,
});

export const updateUserSchema = z.object({
  name: z.string().trim().min(1, "REQUIRED"),
  email,
  roleIds,
  disabled: z.boolean(),
  // Blank means "leave unchanged"; otherwise must meet the minimum length.
  newPassword: text
    .optional()
    .pipe(z.string().min(MIN_PASSWORD, "PASSWORD_SHORT").optional()),
});

export type CreateUserInput = z.infer<typeof createUserSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

export function createUserFormToRaw(formData: FormData) {
  const str = (key: string) => (formData.get(key) as string | null) ?? "";
  return {
    name: str("name"),
    email: str("email"),
    password: str("password"),
    // Several checkboxes share the name, so read them all.
    roleIds: formData.getAll("roleIds").filter((v): v is string => typeof v === "string" && v !== ""),
  };
}

export function updateUserFormToRaw(formData: FormData) {
  const str = (key: string) => (formData.get(key) as string | null) ?? "";
  return {
    name: str("name"),
    email: str("email"),
    roleIds: formData.getAll("roleIds").filter((v): v is string => typeof v === "string" && v !== ""),
    disabled: formData.get("disabled") === "on",
    newPassword: str("newPassword"),
  };
}
