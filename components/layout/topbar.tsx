"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, Package, PanelLeft } from "lucide-react";
import { activeModuleId, visibleModules } from "@/lib/navigation";
import { accessChecker, type AccessSnapshot } from "@/lib/rbac/access";
import { useI18n } from "@/components/providers/i18n-provider";
import { LanguageToggle } from "@/components/language-toggle";
import { ThemeToggle } from "@/components/theme-toggle";
import { UserMenu } from "@/components/layout/user-menu";
import { useNav } from "@/components/layout/nav-state";
import { Button } from "@/components/ui/button";
import type { Theme } from "@/lib/theme/config";
import { cn } from "@/lib/utils";

export function Topbar({
  user,
  access,
  theme,
  logo,
}: {
  user: { name: string; email: string };
  access: AccessSnapshot;
  theme: Theme;
  /**
   * Whether `Organization.logoPath` is set. A boolean rather than the path
   * itself: the serving route resolves the current file by slot, so the path
   * would be a value this component never reads and one more thing to keep in
   * step after somebody re-uploads.
   */
  logo?: boolean;
}) {
  const pathname = usePathname();
  const { locale, dict } = useI18n();
  const activeId = activeModuleId(pathname);
  const items = visibleModules(accessChecker(access));
  const { collapsed, toggleCollapsed, setMobileOpen } = useNav();

  // Nothing to open or collapse when the active module has no sub-pages.
  const hasSidebar = (items.find((m) => m.id === activeId)?.pages.length ?? 0) > 0;

  return (
    <header className="flex h-14 shrink-0 items-center gap-1 border-b bg-background px-3">
      {/* Two controls rather than one that branches on viewport width: CSS knows
          which screen we're on during SSR, a JS media query does not. */}
      {hasSidebar && (
        <>
          <Button
            variant="ghost"
            size="icon-sm"
            className="me-1 md:hidden"
            onClick={() => setMobileOpen(true)}
            aria-label={dict.common.menu}
          >
            <Menu className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className="me-1 hidden md:inline-flex"
            onClick={toggleCollapsed}
            aria-label={
              collapsed ? dict.common.expandSidebar : dict.common.collapseSidebar
            }
            title={
              collapsed ? dict.common.expandSidebar : dict.common.collapseSidebar
            }
          >
            <PanelLeft className="size-4 rtl:rotate-180" />
          </Button>
        </>
      )}

      <Link
        href="/"
        className="me-3 flex items-center gap-2 text-lg font-semibold tracking-tight"
      >
        {/* The company's own mark where the generic one was. Falls back to the
            Package glyph, so an org that never uploads a logo looks deliberate
            rather than broken. */}
        {logo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src="/api/files/org/logo"
            alt=""
            className="size-6 shrink-0 rounded-md object-contain"
          />
        ) : (
          <span
            aria-hidden
            className="grid size-6 place-items-center rounded-md bg-primary text-primary-foreground"
          >
            <Package className="size-4" />
          </span>
        )}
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
