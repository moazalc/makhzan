"use client";

import {
  KBarAnimator,
  KBarPortal,
  KBarPositioner,
  KBarProvider,
  KBarSearch,
} from "kbar";
import { useI18n } from "@/components/providers/i18n-provider";
import type { AccessSnapshot } from "@/lib/rbac/access";
import type { Theme } from "@/lib/theme/config";
import { PaletteResults } from "./results";
import { useAppActions } from "./use-app-actions";
import { useRecordSearch } from "./use-record-search";

/**
 * The ⌘K command palette. Wraps the authenticated shell so the shortcut works
 * on every page and the trigger in the topbar can reach the store.
 *
 * BOTH sources of actions are registered from hooks INSIDE the provider, and
 * that is not a style choice. `KBarProvider` reads its `actions` prop exactly
 * once — `useStore` builds the ActionInterface in a `useMemo` with an empty
 * dependency array — so anything passed that way is frozen at mount. The shell
 * actions are translated and depend on the current theme, and both of those
 * change under a running provider: switching language left the palette naming
 * every page in the previous language until a full page load. `useRegisterActions`
 * is the only path kbar re-reads.
 */
export function Palette({
  access,
  theme,
  children,
}: {
  access: AccessSnapshot;
  theme: Theme;
  children: React.ReactNode;
}) {
  return (
    <KBarProvider>
      <PaletteDialog access={access} theme={theme}>
        {children}
      </PaletteDialog>
    </KBarProvider>
  );
}

function PaletteDialog({
  access,
  theme,
  children,
}: {
  access: AccessSnapshot;
  theme: Theme;
  children: React.ReactNode;
}) {
  const { dir, dict } = useI18n();
  useAppActions(access, theme);
  useRecordSearch();

  return (
    <>
      <KBarPortal>
        <KBarPositioner className="fixed inset-0 z-50 bg-background/70 p-4 pt-[15vh] backdrop-blur-sm">
          <KBarAnimator className="w-full max-w-xl overflow-hidden rounded-xl border bg-card text-card-foreground shadow-lg">
            <div className="border-b">
              <KBarSearch
                defaultPlaceholder={dict.palette.placeholder}
                className="w-full bg-transparent px-4 py-3.5 text-base outline-none placeholder:text-muted-foreground"
              />
            </div>
            {/* The portal escapes the <html dir> the rest of the app inherits,
                so direction is re-declared here — otherwise the Arabic palette
                renders left-aligned. */}
            <div className="max-h-[22rem] overflow-y-auto pb-2" dir={dir}>
              <PaletteResults />
            </div>
          </KBarAnimator>
        </KBarPositioner>
      </KBarPortal>
      {children}
    </>
  );
}
