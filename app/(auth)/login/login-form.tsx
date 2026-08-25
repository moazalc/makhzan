"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff } from "lucide-react";
import { signIn } from "@/lib/auth-client";
import { useI18n } from "@/components/providers/i18n-provider";
import { LanguageToggle } from "@/components/language-toggle";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { Theme } from "@/lib/theme/config";
import { orgName } from "@/lib/org-name";
import { BrandMark, type LoginBrand } from "./brand-mark";

export function LoginForm({
  theme,
  brand,
  year,
}: {
  theme: Theme;
  brand: LoginBrand;
  year: number;
}) {
  const { locale, dict } = useI18n();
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
    <div className="flex flex-1 flex-col px-6 py-6 sm:px-10">
      <div className="flex items-center justify-end gap-2">
        <ThemeToggle theme={theme} />
        <LanguageToggle />
      </div>

      <div className="flex flex-1 items-center justify-center py-8">
        <div className="w-full max-w-sm space-y-8">
          {/* The hero carries the brand from `lg` up; below that it is hidden,
              so it reappears here rather than leaving the phone screen bare. */}
          <div className="flex items-center gap-3 lg:hidden">
            <BrandMark brand={brand} size="sm" />
            <span className="text-xl font-semibold tracking-tight">
              {orgName(brand, locale) ?? dict.common.appName}
            </span>
          </div>

          <div className="space-y-1.5">
            <h2 className="text-2xl font-semibold tracking-tight">{t.heading}</h2>
            <p className="text-sm text-muted-foreground">{t.subtitle}</p>
          </div>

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
                  {showPassword ? (
                    <EyeOff className="size-4" />
                  ) : (
                    <Eye className="size-4" />
                  )}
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
              <p className="text-xs text-muted-foreground">{t.forgotPassword}</p>
            </div>

            {error && (
              <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {error}
              </p>
            )}

            <Button type="submit" disabled={loading} size="lg" className="w-full">
              {loading ? dict.common.signingIn : dict.common.signIn}
            </Button>
          </form>
        </div>
      </div>

      {/* The hero owns this from `lg` up. */}
      <p className="text-center text-xs text-muted-foreground lg:hidden">
        {t.copyright.replace("{year}", String(year))}
      </p>
    </div>
  );
}
