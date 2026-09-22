import type { LocalizedLabel } from "@/lib/navigation";
import type { PermissionKey } from "@/lib/rbac/permissions";

// ---------------------------------------------------------------------------
// What's new — the list of updates, kept in the code on purpose.
//
// An entry ships in the same deploy as the feature it describes, so the app
// can never announce something that is not live yet, and nobody has to keep a
// second copy in a table. Add the entry in the same change as the feature.
//
// NEWEST FIRST. An entry's `id` is permanent: it is what `User.lastSeenReleaseId`
// stores, so renaming one makes everybody see it again.
// ---------------------------------------------------------------------------

export type ReleaseItemKind = "new" | "improved" | "fixed";

export type ReleaseItem = {
  kind: ReleaseItemKind;
  text: LocalizedLabel;
  /** The page it is about, for an "Open" link. */
  href?: string;
  /** Hidden from anyone without it — the counter does not read about payroll. */
  permission?: PermissionKey;
};

export type Release = {
  id: string;
  /** Shown as "v1.0.1". Matches package.json for the newest entry (a test checks). */
  version: string;
  /** yyyy-mm-dd, the day it went live. */
  date: string;
  title: LocalizedLabel;
  items: ReleaseItem[];
};

export const RELEASES: Release[] = [
  {
    id: "2026-09-22-redesign",
    version: "1.0.1",
    date: "2026-09-22",
    title: {
      en: "A clearer look for sales, purchases, banking and more",
      ar: "واجهة أوضح للمبيعات والمشتريات والحسابات وغيرها",
    },
    items: [
      {
        kind: "new",
        text: {
          en: "Invoices now have a due date, from the customer's payment terms or the default in Settings. Late invoices are marked in red.",
          ar: "للفواتير الآن تاريخ استحقاق، من مدة سداد العميل أو المدة الافتراضية في الإعدادات. الفواتير المتأخرة تظهر بالأحمر.",
        },
        href: "/invoices?view=late",
        permission: "invoices:read",
      },
      {
        kind: "new",
        text: {
          en: "Quick buttons above the invoice and order lists: drafts, unpaid, late, to invoice — with how many are in each.",
          ar: "أزرار سريعة فوق قوائم الفواتير والطلبات: المسودات، غير المدفوعة، المتأخرة، بانتظار الفوترة — مع عدد كل منها.",
        },
        href: "/invoices",
        permission: "invoices:read",
      },
      {
        kind: "new",
        text: {
          en: "Every order and invoice shows how far it has got: ordered, invoiced, delivered or received, paid.",
          ar: "كل طلب وفاتورة يبيّن إلى أين وصل: الطلب، الفاتورة، التسليم أو الاستلام، الدفع.",
        },
        href: "/invoices/orders",
        permission: "invoices:read",
      },
      {
        kind: "improved",
        text: {
          en: "Purchase orders show what has been received and what is still to come, and which are waiting for the vendor's bill.",
          ar: "أوامر الشراء تبيّن ما استُلم وما بقي، وأيها ينتظر فاتورة المورّد.",
        },
        href: "/invoices/purchases/orders",
        permission: "invoices:read",
      },
      {
        kind: "improved",
        text: {
          en: "The accounts page opens on the cash you hold in each currency, and what came in and went out this month.",
          ar: "صفحة الحسابات تبدأ بالنقد المتوفر بكل عملة، وما دخل وما خرج هذا الشهر.",
        },
        href: "/banking",
        permission: "banking:read",
      },
      {
        kind: "improved",
        text: {
          en: "Expenses show what was spent this month and what is still to pay.",
          ar: "المصروفات تبيّن ما صُرف هذا الشهر وما بقي للدفع.",
        },
        href: "/banking/expenses",
        permission: "expenses:manage",
      },
      {
        kind: "improved",
        text: {
          en: "The customers and vendors list shows each one's balance, late invoices and last invoice.",
          ar: "قائمة العملاء والموردين تبيّن رصيد كل منهم وفواتيره المتأخرة وآخر فاتورة.",
        },
        href: "/third-parties",
        permission: "third-parties:read",
      },
      {
        kind: "improved",
        text: {
          en: "New look for the dashboard, customer pages, product pages and warehouses.",
          ar: "شكل جديد للوحة الرئيسية وصفحات العملاء والأصناف والمخازن.",
        },
        href: "/",
      },
      {
        kind: "fixed",
        text: {
          en: "Pricing: \"Apply\" now changes only the rows you changed.",
          ar: "التسعير: زر \"تطبيق\" يغيّر الآن الصفوف التي عدّلتها فقط.",
        },
        href: "/products/pricing",
        permission: "products:update",
      },
    ],
  },
];

/** The entry's items this reader may see. */
export function visibleItems(release: Release, can: (key: PermissionKey) => boolean): ReleaseItem[] {
  return release.items.filter((item) => !item.permission || can(item.permission));
}

/** Every entry with at least one item for this reader, newest first. */
export function visibleReleases(can: (key: PermissionKey) => boolean, releases = RELEASES) {
  return releases
    .map((release) => ({ ...release, items: visibleItems(release, can) }))
    .filter((release) => release.items.length > 0);
}

/**
 * The entries this person has not seen yet, newest first.
 *
 * Everything newer than the last one they saw — but never anything from before
 * their account existed: someone who started today has nothing that "changed",
 * everything is new to them. An id that is no longer in the list (a removed
 * entry) counts as having seen nothing, bounded the same way.
 */
export function unseenReleases(
  user: { lastSeenReleaseId: string | null; createdAt: Date },
  can: (key: PermissionKey) => boolean,
  releases = RELEASES,
) {
  const seenAt = user.lastSeenReleaseId ? releases.findIndex((r) => r.id === user.lastSeenReleaseId) : -1;
  const newer = seenAt === -1 ? releases : releases.slice(0, seenAt);
  return visibleReleases(can, newer).filter(
    (release) => new Date(`${release.date}T00:00:00.000Z`) > user.createdAt,
  );
}
