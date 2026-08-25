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

  // Icon-only, so unlike the language toggle beside it there is no visible
  // label for an aria-label to contradict: the action can be the whole name.
  const action =
    next === "dark" ? dict.common.switchToDark : dict.common.switchToLight;

  return (
    <Button
      variant="ghost"
      size="icon-sm"
      disabled={pending}
      onClick={switchTheme}
      aria-label={action}
      title={action}
    >
      {theme === "dark" ? (
        <Sun className="size-4" />
      ) : (
        <Moon className="size-4" />
      )}
    </Button>
  );
}
