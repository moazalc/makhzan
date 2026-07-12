import { z } from "zod";
import { PERMISSION_KEYS } from "@/lib/rbac/permissions";

const validKeys = new Set<string>(PERMISSION_KEYS);

// Optional free text: trims, and treats "" as absent.
const text = z.string().trim().transform((v) => (v === "" ? undefined : v));

export const roleInputSchema = z.object({
  name: z.string().trim().min(1, "REQUIRED"),
  description: text.optional(),
  // Drop any key not in the code catalog — the form could carry a stale one.
  permissionKeys: z
    .array(z.string())
    .default([])
    .transform((keys) => keys.filter((k) => validKeys.has(k))),
});

export type RoleInput = z.infer<typeof roleInputSchema>;

// Parses the role form. Permission checkboxes all share the name "permission"
// with the key as their value, so `getAll` collects the checked set.
export function roleFormToRaw(formData: FormData) {
  return {
    name: formData.get("name") ?? "",
    description: formData.get("description") ?? undefined,
    permissionKeys: formData.getAll("permission").map(String),
  };
}
