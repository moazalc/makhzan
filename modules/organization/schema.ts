import { z } from "zod";

// Validation for the company profile, shared by the Server Action (authoritative)
// and available to the client form. Error messages are short CODES the UI maps to
// localized strings (see organization.errors).

// Trim, and treat empty strings as "not provided".
const text = z.string().trim().transform((v) => (v === "" ? undefined : v));

export const organizationInputSchema = z.object({
  name: z.string().trim().min(1, "REQUIRED"),
  // Optional: a company with one name in both scripts leaves it empty and the
  // Arabic reader sees `name`, which is right. See `orgName()` in lib/org-name.
  nameAr: text.optional(),
  legalName: text.optional(),
  taxId: text.optional(),
  email: text.optional().pipe(z.email({ message: "INVALID_EMAIL" }).optional()),
  phone: text.optional(),
  website: text.optional().pipe(z.url({ message: "INVALID_URL" }).optional()),
  addressLine1: text.optional(),
  addressLine2: text.optional(),
  city: text.optional(),
  state: text.optional(),
  postalCode: text.optional(),
  country: text.optional(),
  // `baseCurrency` left here in Phase 3.5: the books' currency is policy, not
  // identity, and lives in AppSettings where the FX layer reads it.
});

export type OrganizationInput = z.infer<typeof organizationInputSchema>;

/** Read a company-profile submission out of FormData into the input shape. */
export function organizationFormToRaw(formData: FormData) {
  const str = (key: string) => (formData.get(key) as string | null) ?? "";
  return {
    name: str("name"),
    nameAr: str("nameAr"),
    legalName: str("legalName"),
    taxId: str("taxId"),
    email: str("email"),
    phone: str("phone"),
    website: str("website"),
    addressLine1: str("addressLine1"),
    addressLine2: str("addressLine2"),
    city: str("city"),
    state: str("state"),
    postalCode: str("postalCode"),
    country: str("country"),
  };
}

// --- branding ---------------------------------------------------------------
// The logo and the stamp (الختم). Two fixed slots rather than an Attachment
// row each: there is exactly one of each, every printed document reads them on
// every render, and they are part of the company's identity in a way a stapled
// -on file is not. See prisma/schema/organization.prisma.

export const BRANDING_SLOTS = ["logo", "stamp"] as const;
export type BrandingSlot = (typeof BRANDING_SLOTS)[number];

export const brandingSlotSchema = z.object({
  slot: z.enum(BRANDING_SLOTS),
});
