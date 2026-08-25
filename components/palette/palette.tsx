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
 * Two sources of actions, registered differently on purpose: the static ones
 * (navigation, create, theme, language) are passed to the provider because they
 * are known before anyone types, and the record hits are registered by a hook
 * because they arrive from the server per query.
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
  const actions = useAppActions(access, theme);

  return (
    <KBarProvider actions={actions}>
      <PaletteDialog>{children}</PaletteDialog>
    </KBarProvider>
  );
}

function PaletteDialog({ children }: { children: React.ReactNode }) {
  const { dir, dict } = useI18n();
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
