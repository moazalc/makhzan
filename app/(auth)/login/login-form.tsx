"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, EyeOff } from "lucide-react";
import { signIn } from "@/lib/auth-client";
import { useI18n } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { Theme } from "@/lib/theme/config";
import type { LoginBrand } from "../brand-mark";
import { AuthError, AuthHeading, AuthPanel } from "../auth-panel";

export function LoginForm({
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
  const t = dict.login;
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  // Better Auth's own default. Unchecking it makes the session cookie expire
  // when the browser closes — which is what a shared warehouse terminal wants.
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const { error } = await signIn.email({ email, password, rememberMe });

    setLoading(false);

    if (error) {
      setError(error.message ?? t.invalidCredentials);
      return;
    }

    router.push("/");
    router.refresh();
  }

  return (
    <AuthPanel theme={theme} brand={brand} year={year}>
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
            className="h-10"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="password">{dict.common.password}</Label>
          {/* `pe-10` + `end-1`: logical properties, so the reveal button
              sits on the correct side in Arabic without a second rule. */}
          <div className="relative">
            <Input
              id="password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              required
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
              aria-label={showPassword ? t.hidePassword : t.showPassword}
              title={showPassword ? t.hidePassword : t.showPassword}
            >
              {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </Button>
          </div>
        </div>

        <div className="space-y-3">
          <Label htmlFor="rememberMe" className="font-normal">
            <Checkbox
              id="rememberMe"
              name="rememberMe"
              checked={rememberMe}
              onCheckedChange={setRememberMe}
            />
            {t.rememberMe}
          </Label>

          {/* A link only where it leads somewhere. With no mail transport the
              reset page cannot do anything for the user, and a dead link is
              worse than a sentence saying who to actually ask. */}
          {mailEnabled ? (
            <p className="text-xs">
              <Link
                href="/forgot-password"
                className="text-muted-foreground underline underline-offset-4 hover:text-foreground"
              >
                {t.forgotPasswordLink}
              </Link>
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">{t.forgotPassword}</p>
          )}
        </div>

        {error && <AuthError message={error} />}

        <Button type="submit" disabled={loading} size="lg" className="w-full">
          {loading ? dict.common.signingIn : dict.common.signIn}
        </Button>
      </form>
    </AuthPanel>
  );
}
