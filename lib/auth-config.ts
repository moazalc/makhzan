// Auth values that more than one module needs, in a file that imports nothing —
// so lib/auth.ts and lib/mail/password-reset.ts can share them without either
// one dragging the other into the import cycle described in lib/auth.ts.

/**
 * How long a password-reset link stays valid. Better Auth's own default is an
 * hour; it is stated explicitly because the email tells the recipient the
 * number, and a silent library change would make that sentence a lie.
 */
export const PASSWORD_RESET_TTL_SECONDS = 60 * 60;

/**
 * Better Auth's own `minPasswordLength` default. Restated here so the reset form
 * can say "at least N characters" BEFORE a round trip — and so the number in
 * that sentence and the number the server enforces come from one place.
 */
export const MIN_PASSWORD_LENGTH = 8;
