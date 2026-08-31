"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { Ellipsis } from "lucide-react";
import type { ModuleNav } from "@/lib/navigation";
import { useI18n } from "@/components/providers/i18n-provider";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

/**
 * The module row in the header, on `md` and up. (Below `md` these modules are
 * the phone tab bar — components/layout/bottom-nav.)
 *
 * It used to be pure CSS: labels appeared at `xl`, a breakpoint picked from one
 * measurement of six English labels. That is a guess about two things CSS
 * cannot see — how many modules the signed-in user can reach, and how wide
 * their labels are in the current locale — and the guess was wrong on the
 * machines this is actually used on. Between about 1280 and 1400px the labelled
 * row plus the search field ran past the header's width, so the last links slid
 * under the search box; add a seventh module and the same collision reappears
 * ~150px further up, on every screen.
 *
 * So the row measures itself instead, and degrades in three steps:
 *
 *   1. icons + labels        — while the labelled row fits
 *   2. icons only            — when it doesn't, but the icons do
 *   3. icons + a "More" menu — when even those don't
 *
 * The numbers come from an invisible copy of the row rendered beside the real
 * one, so they are real rendered widths in the real font and the real language
 * rather than constants that go stale the next time a module is added.
 *
 * The nav is `flex-1 min-w-0`, so its width is whatever the brand and the
 * control cluster leave behind and never depends on what we decide to put
 * inside it. That is what keeps the measurement from oscillating: choosing a
 * narrower mode can't widen the box that the choice was made against.
 */
export function ModuleTabs({
  items,
  activeId,
}: {
  items: ModuleNav[];
  activeId: string;
}) {
  const { locale, dict } = useI18n();
  const navRef = useRef<HTMLElement>(null);
  const labelRowRef = useRef<HTMLDivElement>(null);
  const iconRowRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);

  /** `null` until the first measurement — see `labelClass` for that window. */
  const [fit, setFit] = useState<{ labels: boolean; count: number } | null>(null);

  const measure = useCallback(() => {
    const nav = navRef.current;
    const labelRow = labelRowRef.current;
    const iconRow = iconRowRef.current;
    const more = moreRef.current;
    if (!nav || !labelRow || !iconRow || !more) return;

    // 0 below `md`, where the row is `display:none` and the phone tab bar has
    // taken over. Nothing to decide there, and measuring would decide it wrong.
    const available = nav.clientWidth;
    if (available <= 0) return;

    const widthOf = (el: Element) => el.getBoundingClientRect().width;
    const labelW = Array.from(labelRow.children, widthOf);
    const iconW = Array.from(iconRow.children, widthOf);
    const moreW = widthOf(more);
    if (labelW.length === 0) return;

    const row = (w: number[]) =>
      w.reduce((sum, x) => sum + x, 0) + GAP * (w.length - 1);

    let next: { labels: boolean; count: number };
    if (row(labelW) <= available) {
      next = { labels: true, count: labelW.length };
    } else if (row(iconW) <= available) {
      next = { labels: false, count: iconW.length };
    } else {
      // Icons, minus however many have to move behind "More" — whose own width
      // is spoken for before the first icon is placed.
      let used = moreW;
      let count = 0;
      for (const w of iconW) {
        if (used + GAP + w > available) break;
        used += GAP + w;
        count++;
      }
      next = { labels: false, count };
    }

    setFit((prev) =>
      prev && prev.labels === next.labels && prev.count === next.count
        ? prev
        : next,
    );
  }, []);

  useLayoutEffect(() => {
    measure();
    const nav = navRef.current;
    if (!nav) return;
    const observer = new ResizeObserver(measure);
    observer.observe(nav);
    // A webfont landing after first paint changes every label's width, and the
    // row would otherwise keep the decision it made against the fallback face.
    document.fonts?.ready.then(measure).catch(() => {});
    return () => observer.disconnect();
    // The measured widths depend on the label text: locale and the module list.
  }, [measure, locale, items]);

  // Which modules stay in the row. The active one is never the one dropped —
  // not being able to see where you are is worse than a menu one item longer —
  // and the rest keep registry order rather than resorting around it.
  const kept = fit ? fit.count : items.length;
  const shownIds = new Set(items.slice(0, kept).map((m) => m.id));
  if (
    kept > 0 &&
    kept < items.length &&
    !shownIds.has(activeId) &&
    items.some((m) => m.id === activeId)
  ) {
    shownIds.delete(items[kept - 1].id);
    shownIds.add(activeId);
  }
  const shown = items.filter((m) => shownIds.has(m.id));
  const overflow = items.filter((m) => !shownIds.has(m.id));
  const activeInOverflow = overflow.some((m) => m.id === activeId);

  /**
   * Before the first measurement we keep the old breakpoint rule, so the
   * server-rendered row is already close to right and hydration doesn't visibly
   * re-lay-out the header on a wide screen.
   *
   * `sr-only` rather than `hidden` throughout: an icon-only link still needs an
   * accessible name, and `display:none` takes the label from screen readers too.
   */
  const labelClass = !fit ? "sr-only xl:not-sr-only" : fit.labels ? "" : "sr-only";

  return (
    <nav
      ref={navRef}
      aria-label={dict.common.modules}
      // `overflow-hidden` is the guarantee rather than the layout: whatever a
      // measurement gets wrong for one frame is clipped, not pushed through the
      // search field. `relative` anchors the ruler below.
      className="relative hidden min-w-0 flex-1 items-center gap-1 overflow-hidden md:flex"
    >
      {shown.map((m) => (
        <ModuleLink
          key={m.id}
          module={m}
          active={m.id === activeId}
          label={m.label[locale]}
          labelClass={labelClass}
        />
      ))}

      {overflow.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger
            className={cn(LINK_CLASS, activeInOverflow && LINK_ACTIVE_CLASS)}
            aria-label={dict.common.more}
            title={dict.common.more}
          >
            <Ellipsis className="size-4 shrink-0" aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-auto min-w-48">
            {overflow.map((m) => {
              const Icon = m.icon;
              return (
                <DropdownMenuItem key={m.id} render={<Link href={m.href} />}>
                  <Icon />
                  {m.label[locale]}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      {/* The ruler. Out of flow and `invisible`, so it costs a layout pass and
          nothing else — and it carries BOTH forms of every link, because the
          decision has to know what the row would measure in a mode it is not
          currently in. `aria-hidden` + `inert`: it duplicates the row beside
          it, and neither a screen reader nor the Tab key should meet it twice. */}
      <div
        aria-hidden
        inert
        className="pointer-events-none invisible absolute start-0 top-0 -z-10 w-max"
      >
        <div ref={labelRowRef} className="flex w-max items-center">
          {items.map((m) => (
            <ModuleLink
              key={m.id}
              module={m}
              active={false}
              label={m.label[locale]}
              labelClass=""
            />
          ))}
        </div>
        <div ref={iconRowRef} className="flex w-max items-center">
          {items.map((m) => (
            <ModuleLink
              key={m.id}
              module={m}
              active={false}
              label={m.label[locale]}
              labelClass="sr-only"
            />
          ))}
        </div>
        <div ref={moreRef} className={cn(LINK_CLASS, "w-max")}>
          <Ellipsis className="size-4 shrink-0" />
        </div>
      </div>
    </nav>
  );
}

/** `gap-1` between the links, in px — the ruler measures outside that flexbox. */
const GAP = 4;

const LINK_CLASS =
  "flex h-8 shrink-0 items-center gap-2 rounded-md px-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground";

const LINK_ACTIVE_CLASS = "bg-muted text-foreground";

function ModuleLink({
  module: m,
  active,
  label,
  labelClass,
}: {
  module: ModuleNav;
  active: boolean;
  label: string;
  labelClass: string;
}) {
  const Icon = m.icon;
  return (
    <Link
      href={m.href}
      aria-current={active ? "page" : undefined}
      // A native tooltip is the only name an icon-only link offers a sighted
      // user; where the word is already on screen it would only repeat it.
      title={labelClass ? label : undefined}
      className={cn(LINK_CLASS, active && LINK_ACTIVE_CLASS)}
    >
      <Icon className="size-4 shrink-0" aria-hidden />
      <span className={labelClass}>{label}</span>
    </Link>
  );
}
