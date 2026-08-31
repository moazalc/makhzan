import { loadAuthChrome } from "../chrome";
import { LoginHero } from "../hero";
import { LoginForm } from "./login-form";

// The sign-in page. A server component so the brand and the theme are decided
// before anything paints: the hero is company-coloured on the first frame
// rather than after a client fetch, and the theme toggle starts from the same
// cookie the <html> class was written from.
export default async function LoginPage() {
  const chrome = await loadAuthChrome();

  return (
    <div className="flex min-h-0 flex-1">
      <LoginHero brand={chrome.brand} year={chrome.year} />
      <LoginForm {...chrome} />
    </div>
  );
}
