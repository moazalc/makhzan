"use client";

import { useEffect } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { X } from "lucide-react";
import {
  activeModuleId,
  activePageHref,
  groupPages,
  visibleModules,
  type NavPage,
} from "@/lib/navigation";
import { accessChecker, type AccessSnapshot } from "@/lib/rbac/access";
import type { Locale } from "@/lib/i18n/config";
import { useCurrencies, useI18n } from "@/components/providers/i18n-provider";
import { useNav } from "@/components/layout/nav-state";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function Sidebar({
  access,
  extraPages,
}: {
  access: AccessSnapshot;
  // Dynamic pages appended to a module by id (e.g. the banking accounts list).
  extraPages?: Record<string, NavPage[]>;
}) {
  const pathname = usePathname();
  const search = useSearchParams();
  const { locale, dict } = useI18n();
  const { collapsed, mobileOpen, setMobileOpen } = useNav();

  const items = visibleModules(accessChecker(access), useCurrencies().length > 1);
  const activeId = activeModuleId(pathname);
  const activeModule = items.find((m) => m.id === activeId) ?? items[0];
  const pages = [...(extraPages?.[activeModule.id] ?? []), ...activeModule.pages];
  const activeHref = activePageHref(pathname, search, pages);

  // Escape closes the drawer, the convention every overlay in the app follows.
  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen, setMobileOpen]);

  // A module with no sub-pages (the dashboard) gets no rail at all rather than
  // an empty 224px column.
  if (pages.length === 0) return null;

  return (
    <>
      <aside
        className={cn(
          "hidden w-56 shrink-0 overflow-y-auto border-e bg-sidebar text-sidebar-foreground md:block",
          collapsed && "md:hidden",
        )}
      >
        <NavList pages={pages} activeHref={activeHref} locale={locale} />
      </aside>

      {/* Small screens: the same nav as a drawer over the content. */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <button
            type="button"
            aria-hidden
            tabIndex={-1}
            onClick={() => setMobileOpen(false)}
            className="absolute inset-0 bg-foreground/40 backdrop-blur-[2px]"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label={activeModule.label[locale]}
            className="absolute inset-y-0 start-0 flex w-64 max-w-[85vw] flex-col overflow-y-auto border-e bg-sidebar text-sidebar-foreground shadow-xl"
          >
            <div className="flex items-center justify-between border-b px-3 py-2">
              <span className="text-sm font-semibold">
                {activeModule.label[locale]}
              </span>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => setMobileOpen(false)}
                aria-label={dict.common.cancel}
              >
                <X className="size-4" />
              </Button>
            </div>
            {/* Following a link is the drawer's implicit dismiss — it covers
                the content, so it must not survive onto the page it opened. */}
            <NavList
              pages={pages}
              activeHref={activeHref}
              locale={locale}
              onNavigate={() => setMobileOpen(false)}
            />
          </div>
        </div>
      )}
    </>
  );
}

function NavList({
  pages,
  activeHref,
  locale,
  onNavigate,
}: {
  pages: NavPage[];
  activeHref: string | null;
  locale: Locale;
  onNavigate?: () => void;
}) {
  const groups = groupPages(pages);

  return (
    <nav className="flex flex-col gap-0.5 p-2">
      {groups.map((group, i) => (
        <div key={group.section?.en ?? `_${i}`} className={cn(i > 0 && "mt-4")}>
          {group.section && (
            <p className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wider text-sidebar-foreground/50">
              {group.section[locale]}
            </p>
          )}
          <div className="flex flex-col gap-0.5">
            {group.pages.map((page) => {
              const active = page.href === activeHref;
              return (
                <Link
                  key={page.href}
                  href={page.href}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "relative rounded-md px-3 py-2 text-sm text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                    active &&
                      "bg-sidebar-accent font-medium text-sidebar-accent-foreground before:absolute before:inset-y-1.5 before:start-0 before:w-[3px] before:rounded-e-full before:bg-primary",
                  )}
                >
                  {page.label[locale]}
                </Link>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );
}
