"use client";

import { useState } from "react";
import Link from "next/link";
import { MailCheck } from "lucide-react";
import { useI18n } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";
import type { Theme } from "@/lib/theme/config";
import type { LoginBrand } from "../brand-mark";
import { AuthHeading, AuthPanel } from "../auth-panel";

export function ForgotPasswordForm({
  theme,
  brand,
  year,
  mailEnabled,
}: {
  theme: Theme;
  brand: LoginBrand;
  year: number;
  mailEnabled: boolean;
}) {
  const { dict } = useI18n();
  const t = dict.forgotPassword;
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);

    // `redirectTo` is where Better Auth's own callback sends the browser once it
    // has checked the token — it arrives there with `?token=`.
    await authClient.requestPasswordReset({ email, redirectTo: "/reset-password" });

    setLoading(false);
    // Deliberately NOT branching on the result. The endpoint answers the same
    // way for an address that exists and one that doesn't, and a UI that
    // distinguished them would hand back the account enumeration the endpoint
    // was careful not to give away.
    setSent(email);
  }

  return (
    <AuthPanel theme={theme} brand={brand} year={year}>
      {/* Reachable by typing the URL even where mail is off; say so plainly
          rather than accepting an address and silently doing nothing. */}
      {!mailEnabled ? (
        <>
          <AuthHeading title={t.heading} subtitle={t.unavailable} />
          <BackLink label={dict.forgotPassword.backToLogin} />
        </>
      ) : sent ? (
        <>
          <div className="flex size-11 items-center justify-center rounded-full bg-primary/10 text-primary">
            <MailCheck className="size-5" />
          </div>
          <AuthHeading title={t.sentHeading} subtitle={t.sentBody.replace("{email}", sent)} />
          <BackLink label={t.backToLogin} />
        </>
      ) : (
        <>
          <AuthHeading title={t.heading} subtitle={t.subtitle} />

          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="email">{dict.common.email}</Label>
              <Input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                required
                autoFocus
                className="h-10"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>

            <Button type="submit" disabled={loading} size="lg" className="w-full">
              {loading ? t.sending : t.submit}
            </Button>
          </form>

          <BackLink label={t.backToLogin} />
        </>
      )}
    </AuthPanel>
  );
}

function BackLink({ label }: { label: string }) {
  return (
    <p className="text-center text-sm">
      <Link
        href="/login"
        className="text-muted-foreground underline underline-offset-4 hover:text-foreground"
      >
        {label}
      </Link>
    </p>
  );
}
