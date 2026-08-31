import { describe, expect, it } from "vitest";
import { authErrorKey } from "@/lib/auth-errors";
import { getDictionary } from "@/lib/i18n/dictionaries";

// ---------------------------------------------------------------------------
// Better Auth answers with English strings and a machine code. The house rule
// is that error messages are short CODES the UI localizes (architecture §8), so
// the code is what crosses into the app and the dictionary supplies the words —
// otherwise an Arabic user resetting their password gets "Password too short".
// ---------------------------------------------------------------------------

describe("authErrorKey", () => {
  it("names the reasons a reset link stops working", () => {
    expect(authErrorKey("INVALID_TOKEN")).toBe("invalidToken");
  });

  it("distinguishes a password the server refused by length", () => {
    expect(authErrorKey("PASSWORD_TOO_SHORT")).toBe("passwordTooShort");
    expect(authErrorKey("PASSWORD_TOO_LONG")).toBe("passwordTooLong");
  });

  it("falls back to a generic key for anything it doesn't know", () => {
    // A Better Auth upgrade adding a code must degrade to a sentence, never to
    // a blank error box or an untranslated internal string.
    expect(authErrorKey("SOME_FUTURE_CODE")).toBe("unknown");
    expect(authErrorKey(undefined)).toBe("unknown");
    expect(authErrorKey(null)).toBe("unknown");
    expect(authErrorKey("")).toBe("unknown");
  });

  it("every key it can return has copy in both dictionaries", async () => {
    const keys = ["invalidToken", "passwordTooShort", "passwordTooLong", "unknown"] as const;

    for (const locale of ["en", "ar"] as const) {
      const messages = (await getDictionary(locale)).resetPassword.errors;
      for (const key of keys) {
        expect(messages[key]?.trim().length ?? 0).toBeGreaterThan(0);
      }
    }
  });
});
