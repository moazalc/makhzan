"use client";

import { useState } from "react";
import { Package } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { LanguageToggle } from "@/components/language-toggle";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { signOut } from "@/lib/auth-client";
import type { Theme } from "@/lib/theme/config";

/** The frame around the setup: the app's own mark, the language, and a way out. */
export function SetupShell({ theme, children }: { theme: Theme; children: React.ReactNode }) {
  const dict = useDict();
  const [leaving, setLeaving] = useState(false);

  return (
    <div className="flex min-h-screen flex-col bg-muted/30 px-4 py-4 sm:px-8">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-lg font-semibold">
          <Package className="size-6 text-primary" aria-hidden />
          {dict.common.appName}
        </span>
        <div className="flex items-center gap-2">
          <ThemeToggle theme={theme} />
          <LanguageToggle />
          <Button
            variant="ghost"
            size="sm"
            disabled={leaving}
            onClick={async () => {
              setLeaving(true);
              await signOut();
              window.location.assign("/login");
            }}
          >
            {dict.common.signOut}
          </Button>
        </div>
      </div>
      <main className="mx-auto w-full max-w-xl flex-1 py-8 sm:py-14">{children}</main>
    </div>
  );
}

/** What everyone without `settings:manage` sees until it is done. */
export function SetupWaiting() {
  const t = useDict().setup;
  return (
    <div className="space-y-2 text-center">
      <h1 className="text-2xl font-semibold tracking-tight">{t.waitingTitle}</h1>
      <p className="text-muted-foreground">{t.waitingBody}</p>
    </div>
  );
}
