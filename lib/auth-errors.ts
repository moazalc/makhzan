// ---------------------------------------------------------------------------
// Better Auth's error CODES → dictionary keys.
//
// The library answers with an English `message` beside a stable `code`. The
// message is the wrong thing to show: this app is bilingual, and a hardcoded
// English sentence is exactly the bug the "errors are codes the UI localizes"
// convention exists to prevent (architecture.md §8).
//
// Unknown codes deliberately collapse to `unknown` rather than falling through
// to the library's text — a Better Auth upgrade that adds a code should produce
// a translated generic sentence, not an untranslated specific one.
// ---------------------------------------------------------------------------

export type AuthErrorKey = "invalidToken" | "passwordTooShort" | "passwordTooLong" | "unknown";

const KEYS: Record<string, AuthErrorKey> = {
  INVALID_TOKEN: "invalidToken",
  PASSWORD_TOO_SHORT: "passwordTooShort",
  PASSWORD_TOO_LONG: "passwordTooLong",
};

export function authErrorKey(code: string | null | undefined): AuthErrorKey {
  if (!code) return "unknown";
  return KEYS[code.toUpperCase()] ?? "unknown";
}
