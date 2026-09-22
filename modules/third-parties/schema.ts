import { z } from "zod";
import { CURRENCY_CODES } from "@/lib/currencies";

// Single source of truth for third-party validation, imported by the Server
// Action (authoritative) — and available to the client form. Error messages are
// short CODES the UI maps to localized strings (see thirdParties.errors).

// Trim, and treat empty strings as "not provided".
const text = z.string().trim().transform((v) => (v === "" ? undefined : v));

export const thirdPartyInputSchema = z
  .object({
    kind: z.enum(["COMPANY", "INDIVIDUAL"]),
    name: text.optional(),
    firstName: text.optional(),
    lastName: text.optional(),
    displayName: text.optional(),
    isCustomer: z.boolean(),
    isVendor: z.boolean(),
    email: text.optional().pipe(z.email({ message: "INVALID_EMAIL" }).optional()),
    phone: text.optional(),
    mobile: text.optional(),
    website: text.optional().pipe(z.url({ message: "INVALID_URL" }).optional()),
    addressLine1: text.optional(),
    addressLine2: text.optional(),
    city: text.optional(),
    state: text.optional(),
    postalCode: text.optional(),
    country: text.optional(),
    // A default suggestion for new documents, never a lock — validated against
    // the enum so a typo can't reach the column (it was bare text before 3.5).
    currency: text.optional().pipe(z.enum(CURRENCY_CODES).optional()),
    // Days to pay. Empty means "the app default", which is not the same as 0
    // ("due the day it is issued"), so the blank survives as undefined.
    paymentTermsDays: z
      .string()
      .trim()
      .transform((v) => (v === "" ? undefined : Number(v)))
      .pipe(
        z
          .number({ message: "INVALID_NUMBER" })
          .int("INVALID_NUMBER")
          .min(0, "INVALID_NUMBER")
          .max(365, "INVALID_NUMBER")
          .optional(),
      )
      .optional(),
    notePublic: text.optional(),
    notePrivate: text.optional(),
  })
  .superRefine((data, ctx) => {
    if (!data.isCustomer && !data.isVendor) {
      ctx.addIssue({ code: "custom", path: ["roles"], message: "ROLE_REQUIRED" });
    }
    if (data.kind === "COMPANY" && !data.name) {
      ctx.addIssue({ code: "custom", path: ["name"], message: "REQUIRED" });
    }
    if (data.kind === "INDIVIDUAL") {
      if (!data.firstName) {
        ctx.addIssue({ code: "custom", path: ["firstName"], message: "REQUIRED" });
      }
      if (!data.lastName) {
        ctx.addIssue({ code: "custom", path: ["lastName"], message: "REQUIRED" });
      }
    }
  });

export type ThirdPartyInput = z.infer<typeof thirdPartyInputSchema>;

/** Read a third-party submission out of FormData into the schema's input shape. */
export function thirdPartyFormToRaw(formData: FormData) {
  const str = (key: string) => (formData.get(key) as string | null) ?? "";
  return {
    kind: str("kind"),
    name: str("name"),
    firstName: str("firstName"),
    lastName: str("lastName"),
    displayName: str("displayName"),
    isCustomer: formData.get("isCustomer") === "on",
    isVendor: formData.get("isVendor") === "on",
    email: str("email"),
    phone: str("phone"),
    mobile: str("mobile"),
    website: str("website"),
    addressLine1: str("addressLine1"),
    addressLine2: str("addressLine2"),
    city: str("city"),
    state: str("state"),
    postalCode: str("postalCode"),
    country: str("country"),
    currency: str("currency"),
    paymentTermsDays: str("paymentTermsDays"),
    notePublic: str("notePublic"),
    notePrivate: str("notePrivate"),
  };
}
