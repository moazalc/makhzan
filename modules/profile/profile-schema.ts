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
