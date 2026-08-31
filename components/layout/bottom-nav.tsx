"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Ellipsis } from "lucide-react";
import { activeModuleId, mobileNav, type ModuleNav } from "@/lib/navigation";
import { accessChecker, type AccessSnapshot } from "@/lib/rbac/access";
import { useI18n } from "@/components/providers/i18n-provider";
import { cn } from "@/lib/utils";

/**
 * Module navigation on phones.
 *
 * The topbar carries the modules as a row of links, which is right on a desktop
 * and impossible below it: six icon links plus the logo and the right-hand
 * control cluster measure ~600px of unshrinkable content, so the header — and
 * with it the whole document — used to scroll sideways on every phone. Below
 * `md` the topbar drops that row and this takes over.
 *
 * A bar rather than a second drawer because these are the app's six front
 * doors: they are worth a permanent, thumb-reachable landmark, and the
 * hamburger is already spoken for by the *pages* of whichever module you are
 * in. Two levels of nav, two separate controls.
 */
export function BottomNav({ access }: { access: AccessSnapshot }) {
  const pathname = usePathname();
  const { locale, dict } = useI18n();
  const [moreOpen, setMoreOpen] = useState(false);

  const { tabs, overflow } = mobileNav(accessChecker(access));
  const activeId = activeModuleId(pathname);
  // "More" lights up when the module you are in is one of the ones behind it,
  // so the bar never looks like nothing is selected.
  const activeInOverflow = overflow.some((m) => m.id === activeId);

  // The sheet is an overlay, so it follows the same dismissals as every other
  // one in the app: Escape, the backdrop, and navigating away.
  useEffect(() => {
    if (!moreOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMoreOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [moreOpen]);

  if (tabs.length <= 1 && overflow.length === 0) return null;

  return (
    <>
      <nav
        aria-label={dict.common.modules}
        className={cn(
          "fixed inset-x-0 bottom-0 z-40 flex border-t bg-background md:hidden",
          // The iPhone home indicator sits over the bottom ~34px of the
          // viewport. Without this the last row of tabs is under it.
          "pb-[env(safe-area-inset-bottom)]",
        )}
      >
        {tabs.map((m) => (
          <Tab
            key={m.id}
            module={m}
            active={m.id === activeId}
            label={m.label[locale]}
          />
        ))}

        {overflow.length > 0 && (
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            className={cn(TAB_CLASS, activeInOverflow && TAB_ACTIVE_CLASS)}
          >
            <Ellipsis className="size-5 shrink-0" aria-hidden />
            <span className="w-full truncate px-1 text-center">
              {dict.common.more}
            </span>
          </button>
        )}
      </nav>

      {moreOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <button
            type="button"
            aria-hidden
            tabIndex={-1}
            onClick={() => setMoreOpen(false)}
            className="absolute inset-0 bg-foreground/40 backdrop-blur-[2px]"
          />
          {/* Anchored to the bottom, where the control that opened it is —
              a sheet that flew in from the top would leave the thumb behind. */}
          <div
            role="dialog"
            aria-modal="true"
            aria-label={dict.common.modules}
            className="absolute inset-x-0 bottom-0 max-h-[75vh] overflow-y-auto rounded-t-2xl border-t bg-background pb-[env(safe-area-inset-bottom)] shadow-xl"
          >
            <div className="flex justify-center pt-2 pb-1">
              <span aria-hidden className="h-1 w-10 rounded-full bg-border" />
            </div>
            <p className="px-4 pb-1 text-sm font-semibold">
              {dict.common.modules}
            </p>
            <ul className="p-2">
              {overflow.map((m) => {
                const Icon = m.icon;
                const active = m.id === activeId;
                return (
                  <li key={m.id}>
                    {/* Following a link dismisses the sheet, matching the
                        sidebar drawer: it covers the content, so it must not
                        survive onto the page it opened. */}
                    <Link
                      href={m.href}
                      onClick={() => setMoreOpen(false)}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex min-h-12 items-center gap-3 rounded-md px-3 py-2 text-base transition-colors hover:bg-muted",
                        active && "bg-muted font-medium",
                      )}
                    >
                      <Icon className="size-5 shrink-0" aria-hidden />
                      <span className="min-w-0 truncate">{m.label[locale]}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * `min-w-0` + `flex-1` is what keeps the bar inside the viewport: without it a
 * long label ("الحسابات المصرفية") sets the tab's minimum width and five of
 * those push the bar wider than the phone — the exact failure this component
 * exists to fix, reintroduced one level down.
 *
 * `h-14` clears the 44px touch target with the label included.
 */
const TAB_CLASS =
  "flex h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-[0.65rem] font-medium text-muted-foreground transition-colors hover:text-foreground";

const TAB_ACTIVE_CLASS = "text-foreground";

function Tab({
  module: m,
  active,
  label,
}: {
  module: ModuleNav;
  active: boolean;
  label: string;
}) {
  const Icon = m.icon;
  return (
    <Link
      href={m.href}
      aria-current={active ? "page" : undefined}
      className={cn(
        TAB_CLASS,
        active && TAB_ACTIVE_CLASS,
        // The active mark rides the top edge rather than underlining the label:
        // at this size an underline reads as part of the text.
        active &&
          "relative before:absolute before:inset-x-3 before:top-0 before:h-[2px] before:rounded-b-full before:bg-primary",
      )}
    >
      <Icon className="size-5 shrink-0" aria-hidden />
      <span className="w-full truncate px-1 text-center">{label}</span>
    </Link>
  );
}
