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
import { SearchTrigger } from "@/components/palette/search-trigger";
import { useNav } from "@/components/layout/nav-state";
import { Button } from "@/components/ui/button";
import type { Theme } from "@/lib/theme/config";
import { orgName, type OrgNames } from "@/lib/org-name";
import { cn } from "@/lib/utils";

export function Topbar({
  user,
  access,
  theme,
  branding,
}: {
  user: { id: string; name: string; email: string; imagePath: string | null };
  access: AccessSnapshot;
  theme: Theme;
  /**
   * The company's own mark and name, when one has been uploaded AND
   * `AppSettings.useCompanyBranding` is on. `null` means "wear Makhzan's own
   * identity" — the layout has already applied the switch.
   */
  branding?: ({ logoPath: string | null } & OrgNames) | null;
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

      {/* `min-w-0` so a long organization name yields to the controls beside
          it instead of setting the header's minimum width and pushing the row
          past the viewport. */}
      <Link
        href="/"
        className="me-1 flex min-w-0 shrink items-center gap-2 text-lg font-semibold tracking-tight md:me-3"
      >
        {/* The company's logo when it has one, the app's own mark otherwise —
            a self-hosted ERP that still says "Makhzan" in the corner reads to
            its users like somebody else's software. `<img>` rather than
            next/image: the file is behind an auth-checked route the optimizer
            cannot fetch, and the path is the cache-buster because the URL is
            stable across replacements. */}
        {branding?.logoPath ? (
          // eslint-disable-next-line @next/next/no-img-element -- private file behind an auth-checked route
          <img
            src={`/api/files/org/logo?v=${encodeURIComponent(branding.logoPath)}`}
            alt=""
            className="h-7 w-auto max-w-[7rem] shrink-0 object-contain"
          />
        ) : (
          <span
            aria-hidden
            className="grid size-6 shrink-0 place-items-center rounded-md bg-primary text-primary-foreground"
          >
            <Package className="size-4" />
          </span>
        )}
        {/* Resolved here rather than on the server: the locale is a cookie the
            toggle above flips, and this way the name switches script with it. */}
        <span
          className={cn(
            "truncate",
            branding?.logoPath && "sr-only sm:not-sr-only",
          )}
        >
          {orgName(branding ?? null, locale) ?? dict.common.appName}
        </span>
      </Link>

      {/* Desktop only. Below `md` these six links are the phone tab bar
          (components/layout/bottom-nav) — inline they measured ~276px of
          unshrinkable content, which is most of a 375px viewport. */}
      <nav className="hidden items-center gap-1 md:flex">
        {items.map((m) => {
          const Icon = m.icon;
          const active = m.id === activeId;
          return (
            <Link
              key={m.id}
              href={m.href}
              className={cn(
                "flex shrink-0 items-center gap-2 rounded-md px-2 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground xl:px-3",
                active && "bg-muted text-foreground",
              )}
            >
              <Icon className="size-4 shrink-0" />
              {/* `sr-only` rather than `hidden`: an icon-only link still needs
                  an accessible name, and `hidden` (display:none) takes the
                  label away from screen readers too. Words return at `xl` —
                  six labelled links plus the search field measure ~1105px, so
                  anything earlier put the header into horizontal scroll. */}
              <span className="sr-only xl:not-sr-only">{m.label[locale]}</span>
            </Link>
          );
        })}
      </nav>

      {/* gap-1, not gap-2: at wider spacing these read as loose buttons rather
          than one cluster. The search field leads — it is the one control here
          people reach for by eye rather than by habit. */}
      <div className="ms-auto flex shrink-0 items-center gap-1">
        <SearchTrigger />
        <ThemeToggle theme={theme} />
        <LanguageToggle />
        <UserMenu user={user} />
      </div>
    </header>
  );
}
