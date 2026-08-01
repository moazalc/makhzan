/**
 * The one inline error banner. Form-level validation errors and the `?error=`
 * messages that money pages redirect back with are the same thing to a reader —
 * "this failed, here is why" — and were being written as the same six-line
 * <p className="rounded-md border border-destructive/50 …"> in a dozen files.
 *
 * Renders nothing when there is no message, so callers don't need the guard.
 */
export function ErrorBanner({ children }: { children?: React.ReactNode }) {
  if (!children) return null;
  return (
    <p
      role="alert"
      className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm text-destructive"
    >
      {children}
    </p>
  );
}
