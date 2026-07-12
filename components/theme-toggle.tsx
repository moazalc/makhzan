"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { setTheme } from "@/lib/theme/actions";
import type { Theme } from "@/lib/theme/config";
import { useDict } from "@/components/providers/i18n-provider";

/** Toggles between light and dark themes. */
export function ThemeToggle({ theme }: { theme: Theme }) {
  const dict = useDict();
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const next: Theme = theme === "dark" ? "light" : "dark";

  function switchTheme() {
    startTransition(async () => {
      await setTheme(next);
      router.refresh();
    });
  }

  return (
    <Button
      variant="outline"
      size="icon-sm"
      disabled={pending}
      onClick={switchTheme}
      aria-label={dict.common.theme}
      title={dict.common.theme}
    >
      {theme === "dark" ? (
        <Sun className="size-4" />
      ) : (
        <Moon className="size-4" />
      )}
    </Button>
  );
}
