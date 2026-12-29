import { z } from "zod";
import { CURRENCY_CODES } from "@/lib/currencies";
import { per, rate } from "@/modules/money/schema";
import { CALENDARS, ianaTimezone, weekStartDay } from "@/modules/settings/schema";

// Validation for the first-run setup, shared by the Server Action
// (authoritative) and the screen. Messages are short CODES (setup.errors).

export const setupInputSchema = z
  .object({
    name: z.string().trim().min(1, "REQUIRED"),
    nameAr: z.string().trim(),
    timezone: ianaTimezone,
    weekStartDay,
    calendar: z.enum(CALENDARS),
    mainCurrency: z.enum(CURRENCY_CODES, { message: "REQUIRED" }),
    /** Every other currency the company takes, with today's rate as typed. */
    others: z.array(
      z.object({
        currency: z.enum(CURRENCY_CODES),
        rate,
        /** The bank (مصرف) rate, the same way round; may be left for later. */
        bankRate: z.union([z.literal(""), rate]).optional(),
        per,
      }),
    ),
  })
  .refine((v) => new Set([v.mainCurrency, ...v.others.map((o) => o.currency)]).size === v.others.length + 1, {
    message: "DUPLICATE_CURRENCY",
    path: ["others"],
  });

export type SetupInput = z.infer<typeof setupInputSchema>;
/** What the screen sends: every number still as typed. */
export type SetupRaw = z.input<typeof setupInputSchema>;
