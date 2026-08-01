// Module registry — assembles each module's nav descriptor into the topbar +
// contextual sidebar (architecture §5). Labels are carried in the descriptor as
// { en, ar } so client components localize without a dictionary round-trip.
//
// The `permission` keys are live: `visibleModules(can)` filters the nav with a
// real predicate (topbar/sidebar pass `accessChecker(access)`), and the same
// keys back server-authoritative `enforce()` checks in each module's service.
// This filtering is presentation only — hiding UI, never the security boundary.

import type { LucideIcon } from "lucide-react";
import type { Locale } from "@/lib/i18n/config";
import { dashboardNav } from "@/modules/dashboard/nav";
import { thirdPartiesNav } from "@/modules/third-parties/nav";
import { productsNav } from "@/modules/products/nav";
import { bankingNav } from "@/modules/banking/nav";
import { invoicesNav } from "@/modules/invoices/nav";
import { settingsNav } from "@/modules/settings/nav";

export type LocalizedLabel = Record<Locale, string>;

export type NavPage = {
  label: LocalizedLabel;
  href: string;
  permission?: string;
  /**
   * Optional section heading this page sits under in the sidebar. Consecutive
   * pages sharing a section (matched by `en`) render beneath one heading;
   * pages with no section render ungrouped above the first heading.
   */
  section?: LocalizedLabel;
  /**
   * Card metadata for a module that renders its own pages as a hub (settings).
   * The sidebar ignores both; they exist so the hub is generated from this
   * descriptor rather than hand-written JSX that drifts from it.
   */
  icon?: LucideIcon;
  description?: LocalizedLabel;
  /** Hide from the hub grid (create/sub routes that a section card already covers). */
  hubHidden?: boolean;
};

export type NavSection = {
  section: LocalizedLabel | null;
  pages: NavPage[];
};

/**
 * Fold a flat page list into consecutive sections for the sidebar. Runs of
 * pages sharing a `section.en` collapse under one heading; leading pages with
 * no section form an initial unlabeled group.
 */
export function groupPages(pages: NavPage[]): NavSection[] {
  const groups: NavSection[] = [];
  for (const page of pages) {
    const last = groups[groups.length - 1];
    const sameSection =
      last && (last.section?.en ?? null) === (page.section?.en ?? null);
    if (sameSection) {
      last.pages.push(page);
    } else {
      groups.push({ section: page.section ?? null, pages: [page] });
    }
  }
  return groups;
}

export type ModuleNav = {
  id: string;
  label: LocalizedLabel;
  icon: LucideIcon;
  href: string;
  permission?: string;
  pages: NavPage[];
};

/** Registry order = topbar order. */
export const modules: ModuleNav[] = [
  dashboardNav,
  thirdPartiesNav,
  productsNav,
  bankingNav,
  invoicesNav,
  // Last: settings is administration, not daily work, so it sits at the end of
  // the topbar regardless of how many modules get added before it.
  settingsNav,
];

/**
 * Permission-filtered modules for the current user. Pass-through until RBAC is
 * wired — `can` defaults to allow-all.
 */
export function visibleModules(can: (key: string) => boolean = () => true) {
  return modules
    .filter((m) => !m.permission || can(m.permission))
    .map((m) => ({
      ...m,
      pages: m.pages.filter((p) => !p.permission || can(p.permission)),
    }));
}

/** The module that owns the current path (longest href match; dashboard is the fallback). */
export function activeModuleId(pathname: string): string {
  let bestId = modules[0].id;
  let bestScore = -1;
  for (const m of modules) {
    const matches =
      m.href === "/"
        ? pathname === "/"
        : pathname === m.href || pathname.startsWith(m.href + "/");
    if (matches && m.href.length > bestScore) {
      bestScore = m.href.length;
      bestId = m.id;
    }
  }
  return bestId;
}

/**
 * The href of the active page within a module. Query-bearing hrefs (e.g.
 * `?type=customer`) must match path + all their params and outrank plain hrefs,
 * so "All" and "Customers" don't both light up. Nested paths outrank ancestors.
 */
export function activePageHref(
  pathname: string,
  search: URLSearchParams,
  pages: NavPage[],
): string | null {
  let best: string | null = null;
  let bestScore = 0;
  for (const page of pages) {
    const score = scorePage(pathname, search, page.href);
    if (score > bestScore) {
      bestScore = score;
      best = page.href;
    }
  }
  return best;
}

/**
 * The nav-derived prefix of a page's breadcrumb trail: the owning module, then
 * the active sidebar page when it isn't the module landing page itself. Pages
 * append their own dynamic tail (a record's name) — see <PageHeader>.
 *
 * Derived from the same descriptors that build the topbar and sidebar, so a
 * trail can never drift from the nav the way hand-written crumbs would.
 */
export function navTrail(
  pathname: string,
  search: URLSearchParams,
  can: (key: string) => boolean = () => true,
): { label: LocalizedLabel; href: string }[] {
  const items = visibleModules(can);
  const activeId = activeModuleId(pathname);
  const activeModule = items.find((m) => m.id === activeId);
  if (!activeModule) return [];

  // The dashboard is the root, not a crumb of its own.
  const trail: { label: LocalizedLabel; href: string }[] =
    activeModule.href === "/"
      ? []
      : [{ label: activeModule.label, href: activeModule.href }];

  const href = activePageHref(pathname, search, activeModule.pages);
  const page = activeModule.pages.find((p) => p.href === href);
  if (page && page.href !== activeModule.href) {
    trail.push({ label: page.label, href: page.href });
  }
  return trail;
}

function scorePage(
  pathname: string,
  search: URLSearchParams,
  href: string,
): number {
  const [path, query] = href.split("?");

  if (query) {
    if (pathname !== path) return 0;
    const want = new URLSearchParams(query);
    for (const [key, value] of want) {
      if (search.get(key) !== value) return 0;
    }
    // Query matches are the most specific.
    return 1000 + path.length + query.length;
  }

  const matches = pathname === path || pathname.startsWith(path + "/");
  return matches ? path.length + 1 : 0;
}
