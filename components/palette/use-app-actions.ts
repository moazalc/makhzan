"use client";

import { createElement, useMemo } from "react";
import { useRouter } from "next/navigation";
import { Languages, Moon, Plus, Sun } from "lucide-react";
import { useRegisterActions, type Action } from "kbar";
import { visibleModules } from "@/lib/navigation";
import { accessChecker, type AccessSnapshot } from "@/lib/rbac/access";
import { useCurrencies, useI18n } from "@/components/providers/i18n-provider";
import { setLocale } from "@/lib/i18n/actions";
import { setTheme } from "@/lib/theme/actions";
import { locales, localeLabels, type Locale } from "@/lib/i18n/config";
import { themes, type Theme } from "@/lib/theme/config";

/**
 * Everything the palette can do that isn't a record: go somewhere, start
 * something, or change the shell.
 *
 * The destinations come from the SAME nav descriptors the topbar and sidebar
 * render, filtered through the same `visibleModules(can)` call — so the palette
 * can never offer a page the rail deliberately hides. Re-listing the routes
 * here would have been a second registry, drifting from the first the day
 * someone adds a page.
 *
 * Create pages already live in those descriptors ("New Product",
 * `/products/new`, gated on `products:create`), so the quick-create actions
 * need no new configuration — they are the same entries, sorted into their own
 * section by the shape of their href.
 */
export function useAppActions(access: AccessSnapshot, theme: Theme): void {
  const router = useRouter();
  const { locale, dict } = useI18n();
  const t = dict.palette;
  const manyCurrencies = useCurrencies().length > 1;

  const actions = useMemo(() => {
    const modules = visibleModules(accessChecker(access), manyCurrencies);

    const navigation = modules.flatMap((module) => {
      const moduleName = module.label[locale];
      const icon = createElement(module.icon, { className: "size-4" });

      return [
        {
          id: `nav-${module.id}`,
          name: moduleName,
          keywords: `${moduleName} ${module.href}`,
          section: t.sections.navigation,
          icon,
          perform: () => router.push(module.href),
        } satisfies Action,
        ...module.pages.map((page) => {
          const pageName = page.label[locale];
          const create = page.href.endsWith("/new");
          return {
            id: `nav-${module.id}-${page.href}`,
            name: pageName,
            // The module name as subtitle because page labels are short and
            // repeat across modules — three modules have an "All".
            subtitle: moduleName,
            keywords: `${pageName} ${moduleName} ${page.href}`,
            section: create ? t.sections.create : t.sections.navigation,
            icon: create
              ? createElement(Plus, { className: "size-4" })
              : icon,
            perform: () => router.push(page.href),
          } satisfies Action;
        }),
      ];
    });

    const themeActions = themes
      .filter((value) => value !== theme)
      .map(
        (value): Action => ({
          id: `theme-${value}`,
          name: value === "dark" ? t.themeDark : t.themeLight,
          section: t.sections.shell,
          icon: createElement(value === "dark" ? Moon : Sun, {
            className: "size-4",
          }),
          perform: () => {
            void setTheme(value).then(() => router.refresh());
          },
        }),
      );

    const languageActions = locales
      .filter((value) => value !== locale)
      .map(
        (value: Locale): Action => ({
          id: `locale-${value}`,
          name: t.switchLanguage.replace("{language}", localeLabels[value]),
          // Both names as keywords: someone reading Arabic may well type
          // "english" to find the English switch.
          keywords: `${localeLabels[value]} ${value}`,
          section: t.sections.shell,
          icon: createElement(Languages, { className: "size-4" }),
          perform: () => {
            void setLocale(value).then(() => router.refresh());
          },
        }),
      );

    return [...navigation, ...themeActions, ...languageActions];
  }, [access, locale, router, t, theme]);

  // Registered rather than returned: see the comment on `Palette`. Both inputs
  // this memo reads — the locale every label is translated in, and the theme
  // that decides WHICH theme action is offered — change while the provider
  // stays mounted, and a provider-seeded action list would never hear about it.
  useRegisterActions(actions, [actions]);
}
