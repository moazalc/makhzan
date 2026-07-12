"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import {
  activeModuleId,
  activePageHref,
  groupPages,
  visibleModules,
} from "@/lib/navigation";
import { accessChecker, type AccessSnapshot } from "@/lib/rbac/access";
import { useI18n } from "@/components/providers/i18n-provider";
import { cn } from "@/lib/utils";

export function Sidebar({ access }: { access: AccessSnapshot }) {
  const pathname = usePathname();
  const search = useSearchParams();
  const { locale } = useI18n();

  const items = visibleModules(accessChecker(access));
  const activeId = activeModuleId(pathname);
  const activeModule = items.find((m) => m.id === activeId) ?? items[0];
  const activeHref = activePageHref(pathname, search, activeModule.pages);
  const groups = groupPages(activeModule.pages);

  return (
    <aside className="w-56 shrink-0 overflow-y-auto border-e bg-sidebar text-sidebar-foreground">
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
                    className={cn(
                      "rounded-md px-3 py-2 text-sm text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                      active &&
                        "bg-sidebar-accent font-medium text-sidebar-accent-foreground",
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
    </aside>
  );
}
