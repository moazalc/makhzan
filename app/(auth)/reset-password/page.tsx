import { loadAuthChrome } from "../chrome";
import { LoginHero } from "../hero";
import { ResetPasswordForm } from "./reset-password-form";

// Where Better Auth's `/reset-password/:token` callback lands the browser, with
// `?token=` on success or `?error=INVALID_TOKEN` when the link is spent or
// expired. Public, and audited on submit via `onPasswordReset` (lib/auth.ts).
export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; error?: string }>;
}) {
  const [chrome, params] = await Promise.all([loadAuthChrome(), searchParams]);

  return (
    <div className="flex min-h-0 flex-1">
      <LoginHero brand={chrome.brand} year={chrome.year} />
      <ResetPasswordForm
        {...chrome}
        token={params.token ?? null}
        // No token means the link never carried one, which is the same dead end
        // as an expired one as far as the person reading the page is concerned.
        linkError={params.error ?? (params.token ? null : "INVALID_TOKEN")}
      />
    </div>
  );
}
