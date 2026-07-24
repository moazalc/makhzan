"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Package } from "lucide-react";
import { activeModuleId, visibleModules } from "@/lib/navigation";
import { accessChecker, type AccessSnapshot } from "@/lib/rbac/access";
import { useI18n } from "@/components/providers/i18n-provider";
import { LanguageToggle } from "@/components/language-toggle";
import { ThemeToggle } from "@/components/theme-toggle";
import { UserMenu } from "@/components/layout/user-menu";
import type { Theme } from "@/lib/theme/config";
import { cn } from "@/lib/utils";

export function Topbar({
  user,
  access,
  theme,
}: {
  user: { name: string; email: string };
  access: AccessSnapshot;
  theme: Theme;
}) {
  const pathname = usePathname();
  const { locale, dict } = useI18n();
  const activeId = activeModuleId(pathname);
  const items = visibleModules(accessChecker(access));

  return (
    <header className="flex h-14 shrink-0 items-center gap-1 border-b bg-background px-3">
      <Link
        href="/"
        className="me-3 flex items-center gap-2 text-lg font-semibold tracking-tight"
      >
        <span
          aria-hidden
          className="grid size-6 place-items-center rounded-md bg-primary text-primary-foreground"
        >
          <Package className="size-4" />
        </span>
        {dict.common.appName}
      </Link>

      <nav className="flex items-center gap-1">
        {items.map((m) => {
          const Icon = m.icon;
          const active = m.id === activeId;
          return (
            <Link
              key={m.id}
              href={m.href}
              className={cn(
                "flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
                active && "bg-muted text-foreground",
              )}
            >
              <Icon className="size-4" />
              <span className="hidden sm:inline">{m.label[locale]}</span>
            </Link>
          );
        })}
      </nav>

      <div className="ms-auto flex items-center gap-2">
        <ThemeToggle theme={theme} />
        <LanguageToggle />
        <UserMenu user={user} />
      </div>
    </header>
  );
}
