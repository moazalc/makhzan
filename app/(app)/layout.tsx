import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/rbac/session";
import { getTheme } from "@/lib/theme/theme";
import { accessChecker } from "@/lib/rbac/access";
import type { NavPage } from "@/lib/navigation";
import { listAccountOptions } from "@/modules/banking/service";
import { MY_ACCOUNTS_SECTION } from "@/modules/banking/nav";
import { Topbar } from "@/components/layout/topbar";
import { Sidebar } from "@/components/layout/sidebar";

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

  const theme = await getTheme();
  const account = { name: user.name, email: user.email };
  // Serializable access snapshot for the client nav (Sets don't cross the RSC
  // boundary). Security is enforced server-side; this only shapes the UI.
  const access = {
    isSuperAdmin: user.isSuperAdmin,
    permissions: [...user.permissions],
  };

  // Inject the user's active accounts as a "My accounts" quick-access list in the
  // banking sidebar (by name). Only fetched when they may read banking.
  let extraPages: Record<string, NavPage[]> | undefined;
  if (accessChecker(access)("banking:read")) {
    const accounts = await listAccountOptions();
    if (accounts.length) {
      extraPages = {
        banking: accounts.map((a) => ({
          label: { en: a.nameEn ?? a.name, ar: a.name },
          href: `/banking/${a.id}`,
          section: MY_ACCOUNTS_SECTION,
        })),
      };
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Topbar user={account} access={access} theme={theme} />
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* useSearchParams (filtered nav links) needs a Suspense boundary. */}
        <Suspense>
          <Sidebar access={access} extraPages={extraPages} />
        </Suspense>
        <main className="flex-1 overflow-auto p-6">{children}</main>
      </div>
    </div>
  );
}
