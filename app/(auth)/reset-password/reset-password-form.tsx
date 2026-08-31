"use client";

import { useState } from "react";
import Link from "next/link";
import { CheckCircle2, Eye, EyeOff } from "lucide-react";
import { useI18n } from "@/components/providers/i18n-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";
import { cn } from "@/lib/utils";
import { authErrorKey } from "@/lib/auth-errors";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth-config";
import type { Theme } from "@/lib/theme/config";
import type { LoginBrand } from "../brand-mark";
import { AuthError, AuthHeading, AuthPanel } from "../auth-panel";

export function ResetPasswordForm({
  theme,
  brand,
  year,
  token,
  linkError,
}: {
  theme: Theme;
  brand: LoginBrand;
  year: number;
  token: string | null;
  /** A Better Auth code from the callback redirect, if the link was already bad. */
  linkError: string | null;
}) {
  const { dict } = useI18n();
  const t = dict.resetPassword;
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(
    linkError ? t.errors[authErrorKey(linkError)] : null,
  );
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);

  // A dead link has nothing for the user to fill in; showing the fields anyway
  // would only let them type a password and then be told it was pointless.
  const usable = !!token && !linkError;

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    // Checked here as well as on the server: the server cannot see the second
    // field at all, and the length rule is worth saying before a round trip.
    if (password !== confirm) return setError(t.mismatch);
    if (password.length < MIN_PASSWORD_LENGTH) {
      return setError(t.tooShort.replace("{min}", String(MIN_PASSWORD_LENGTH)));
    }

    setLoading(true);
    const { error } = await authClient.resetPassword({ newPassword: password, token: token! });
    setLoading(false);

    // The library's `message` is English. The code is what the dictionary keys
    // off (lib/auth-errors.ts), so an Arabic user gets an Arabic failure.
    if (error) return setError(t.errors[authErrorKey(error.code)]);
    setDone(true);
  }

  return (
    <AuthPanel theme={theme} brand={brand} year={year}>
      {done ? (
        <>
          <div className="flex size-11 items-center justify-center rounded-full bg-primary/10 text-primary">
            <CheckCircle2 className="size-5" />
          </div>
          <AuthHeading title={t.doneHeading} subtitle={t.doneBody} />
          <Link href="/login" className={cn(buttonVariants({ size: "lg" }), "w-full")}>
            {t.signIn}
          </Link>
        </>
      ) : (
        <>
          <AuthHeading title={t.heading} subtitle={t.subtitle} />

          {usable ? (
            <form onSubmit={handleSubmit} className="space-y-5">
              <div className="space-y-2">
                <Label htmlFor="password">{t.newPassword}</Label>
                <div className="relative">
                  <Input
                    id="password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    required
                    autoFocus
                    minLength={MIN_PASSWORD_LENGTH}
                    className="h-10 pe-10"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="absolute end-1 top-1/2 -translate-y-1/2 text-muted-foreground"
                    onClick={() => setShowPassword((shown) => !shown)}
                    aria-label={showPassword ? dict.login.hidePassword : dict.login.showPassword}
                    title={showPassword ? dict.login.hidePassword : dict.login.showPassword}
                  >
                    {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </Button>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="confirm">{t.confirmPassword}</Label>
                <Input
                  id="confirm"
                  name="confirm"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  required
                  className="h-10"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                />
              </div>

              {error && <AuthError message={error} />}

              <Button type="submit" disabled={loading} size="lg" className="w-full">
                {loading ? t.saving : t.submit}
              </Button>
            </form>
          ) : (
            <div className="space-y-5">
              {error && <AuthError message={error} />}
              <Link
                href="/forgot-password"
                className={cn(buttonVariants({ size: "lg", variant: "outline" }), "w-full")}
              >
                {dict.forgotPassword.submit}
              </Link>
            </div>
          )}

          <p className="text-center text-sm">
            <Link
              href="/login"
              className="text-muted-foreground underline underline-offset-4 hover:text-foreground"
            >
              {dict.forgotPassword.backToLogin}
            </Link>
          </p>
        </>
      )}
    </AuthPanel>
  );
}
