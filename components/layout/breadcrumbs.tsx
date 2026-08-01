"use client";

import { Suspense } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { ChevronRight, Home } from "lucide-react";
import { navTrail } from "@/lib/navigation";
import { useI18n } from "@/components/providers/i18n-provider";

/** A crumb a page appends itself — typically the record it is showing. */
export type Crumb = { label: string; href?: string };

/**
 * Wayfinding for the deep routes (invoices/purchases/orders/[id]/receive is five
 * levels down). The module + sidebar-page prefix is derived from the nav
 * descriptors via `navTrail`, so it stays in sync with the sidebar for free;
 * `tail` is where a page adds what only it knows — the record's own name.
 */
export function Breadcrumbs({ tail }: { tail?: Crumb[] }) {
  // useSearchParams needs a boundary, and every page renders this.
  return (
    <Suspense fallback={<div className="h-5" />}>
      <BreadcrumbsInner tail={tail} />
    </Suspense>
  );
}

function BreadcrumbsInner({ tail = [] }: { tail?: Crumb[] }) {
  const pathname = usePathname();
  const search = useSearchParams();
  const { locale, dict } = useI18n();

  const crumbs: Crumb[] = [
    ...navTrail(pathname, search).map((c) => ({
      label: c.label[locale],
      href: c.href,
    })),
    ...tail,
  ];

  if (crumbs.length === 0) return <div className="h-5" />;

  return (
    <nav aria-label={dict.common.breadcrumb}>
      <ol className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
        <li className="flex items-center gap-1">
          <Link
            href="/"
            className="flex items-center rounded-sm p-0.5 transition-colors hover:text-foreground"
          >
            <Home className="size-3.5" />
            <span className="sr-only">{dict.common.home}</span>
          </Link>
        </li>
        {crumbs.map((crumb, i) => {
          const last = i === crumbs.length - 1;
          return (
            <li key={`${crumb.href ?? crumb.label}-${i}`} className="flex items-center gap-1">
              <ChevronRight
                aria-hidden
                className="size-3.5 shrink-0 text-muted-foreground/50 rtl:rotate-180"
              />
              {last || !crumb.href ? (
                <span
                  aria-current={last ? "page" : undefined}
                  className={
                    last
                      ? "max-w-[24ch] truncate font-medium text-foreground sm:max-w-[40ch]"
                      : "max-w-[24ch] truncate"
                  }
                >
                  {crumb.label}
                </span>
              ) : (
                <Link
                  href={crumb.href}
                  className="max-w-[24ch] truncate rounded-sm transition-colors hover:text-foreground"
                >
                  {crumb.label}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
