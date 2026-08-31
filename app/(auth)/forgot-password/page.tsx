import { loadAuthChrome } from "../chrome";
import { LoginHero } from "../hero";
import { ForgotPasswordForm } from "./forgot-password-form";

// Public, like the sign-in page: someone who cannot sign in is the only person
// who ever reaches it. Audited through Better Auth's `/request-password-reset`
// endpoint (lib/auth.ts), for real addresses and unknown ones alike.
export default async function ForgotPasswordPage() {
  const chrome = await loadAuthChrome();

  return (
    <div className="flex min-h-0 flex-1">
      <LoginHero brand={chrome.brand} year={chrome.year} />
      <ForgotPasswordForm {...chrome} />
    </div>
  );
}
