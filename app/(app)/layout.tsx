import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/rbac/session";
import { getTheme } from "@/lib/theme/theme";
import { getSidebarState } from "@/lib/nav/sidebar";
import { Topbar } from "@/components/layout/topbar";
import { Sidebar } from "@/components/layout/sidebar";
import { BottomNav } from "@/components/layout/bottom-nav";
import { NavProvider } from "@/components/layout/nav-state";
import { Palette } from "@/components/palette/palette";
import { getBrandingPaths, getOrganizationName } from "@/modules/organization/service";
import { getSettings } from "@/modules/settings/service";
import { getWhatsNew } from "@/modules/whats-new/service";
import { WhatsNewToast } from "@/modules/whats-new/components/whats-new-toast";
import { can } from "@/lib/rbac/access";
import { getBaseCurrency } from "@/lib/fx";
import { latestDailyRates, missingDailyRates } from "@/modules/money/daily";
import { DailyRatePrompt } from "@/modules/money/components/daily-rate-prompt";
import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { fill } from "@/components/dashboard/format";

// The authenticated shell. proxy.ts does the cheap optimistic redirect; this is
// the authoritative session check. Renders the persistent topbar + contextual
// sidebar around every module page, filtered to what the user may see.
export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentUser();

  if (!user) {
    redirect("/login");
  }

  const [theme, sidebarState, branding, org, settings, whatsNew, locale] = await Promise.all([
    getTheme(),
    getSidebarState(),
    // Ungated, like every other branding read (§6.3 finding 10): the shell is
    // rendered for everyone, and gating it on `organization:read` would leave
    // most users looking at somebody else's brand.
    getBrandingPaths(),
    getOrganizationName(),
    // Ungated and cache()d, like the branding read beside it.
    getSettings(),
    getWhatsNew(),
    getLocale(),
  ]);
  // Only those who can enter a rate are asked for one.
  const [dailyMissing, dailyLatest, baseCurrency] = can(user, "settings:manage")
    ? await Promise.all([missingDailyRates(), latestDailyRates(), getBaseCurrency()])
    : [null, null, null];
  // One toast however many updates were missed: the newest, or a count.
  const wn = (await getDictionary(locale)).whatsNew;
  const newest = whatsNew.unseen[0];
  const announcement = newest
    ? {
        releaseId: newest.id,
        title:
          whatsNew.unseen.length === 1
            ? fill(wn.toastOne, { version: newest.version, title: newest.title[locale] })
            : fill(wn.toastMany, { n: String(whatsNew.unseen.length), version: newest.version }),
        description: whatsNew.unseen.length === 1 ? undefined : newest.title[locale],
      }
    : null;
  // The switch (§6.3): off means the shell wears Makhzan's own mark even when a
  // logo has been uploaded. Documents are unaffected — see settings.prisma.
  const brand = settings.useCompanyBranding
    ? { logoPath: branding.logo, name: org.name, nameAr: org.nameAr }
    : null;
  const account = {
    id: user.id,
    name: user.name,
    email: user.email,
    imagePath: user.imagePath,
    hasNews: whatsNew.unseen.length > 0,
  };
  // Serializable access snapshot for the client nav (Sets don't cross the RSC
  // boundary). Security is enforced server-side; this only shapes the UI.
  const access = {
    isSuperAdmin: user.isSuperAdmin,
    permissions: [...user.permissions],
  };

  return (
    // useSearchParams (filtered nav links, drawer auto-close) needs a Suspense
    // boundary, and NavProvider shares the sidebar's open/collapsed state
    // between the topbar controls and the sidebar itself.
    <Suspense>
      {/* Outside NavProvider so ⌘K works whether or not the current module has
          a sidebar, and so the topbar's trigger can reach the palette store. */}
      <Palette access={access} theme={theme}>
        <NavProvider initialState={sidebarState}>
          {announcement && (
            <WhatsNewToast {...announcement} seeLabel={wn.see} dismissLabel={wn.dismiss} />
          )}
          {dailyMissing && dailyLatest && baseCurrency && (dailyMissing.cash || dailyMissing.bank) && (
            <DailyRatePrompt missing={dailyMissing} latest={dailyLatest} baseCurrency={baseCurrency} />
          )}
          <div className="flex min-h-0 flex-1 flex-col">
            <Topbar
              user={account}
              access={access}
              theme={theme}
              branding={brand}
            />
            <div className="flex min-h-0 flex-1 overflow-hidden">
              <Sidebar access={access} />
              {/* `min-w-0` is load-bearing, not defensive: a flex child's
                  automatic minimum size is its content's, so without it a wide
                  table would set `main`'s width and scroll the whole document
                  sideways instead of scrolling inside its own frame. */}
              <main className="min-w-0 flex-1 overflow-auto p-4 sm:p-6">
                {children}
                {/* Clears the fixed phone tab bar, which would otherwise cover
                    the last row of every page. A spacer rather than padding on
                    `main`: `sm:p-6` sits in a media query and would win over a
                    base `pb-*`, leaving the 640–768px band overlapped. */}
                <div
                  aria-hidden
                  className="h-[calc(3.5rem+env(safe-area-inset-bottom))] md:hidden"
                />
              </main>
            </div>
            <BottomNav access={access} />
          </div>
        </NavProvider>
      </Palette>
    </Suspense>
  );
}
