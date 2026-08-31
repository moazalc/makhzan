"use client";

import { Package } from "lucide-react";
import type { OrgNames } from "@/lib/org-name";
import { cn } from "@/lib/utils";

/**
 * Whoever's identity the sign-in page is wearing: the company's uploaded logo
 * when `useCompanyBranding` is on and one exists, Makhzan's own mark otherwise.
 * Same rule and same fallback as the topbar (components/layout/topbar.tsx) — a
 * self-hosted ERP should look like the company's software from the first
 * screen, not from the second.
 *
 * The mark only. The NAME beside it is placed by each caller, because the hero
 * panel stacks the two and the phone header sets them side by side.
 */
export type LoginBrand = ({ logoPath: string | null } & OrgNames) | null;

export function BrandMark({
  brand,
  size = "lg",
  /** Inverted colours, for the hero panel — which is already `bg-primary`. */
  onPrimary = false,
  className,
}: {
  brand: LoginBrand;
  size?: "sm" | "lg";
  onPrimary?: boolean;
  className?: string;
}) {
  const large = size === "lg";

  if (brand?.logoPath) {
    return (
      // `<img>` rather than next/image, as in the topbar: the optimizer would
      // have to fetch this itself, and the path doubles as the cache-buster
      // because the URL is stable across replacements.
      // eslint-disable-next-line @next/next/no-img-element -- served by a route handler, not a static asset
      <img
        src={`/api/public/branding/logo?v=${encodeURIComponent(brand.logoPath)}`}
        alt=""
        className={cn(
          "w-auto object-contain",
          large ? "h-16 max-w-[15rem]" : "h-9 max-w-[9rem]",
          className,
        )}
      />
    );
  }

  return (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center rounded-xl",
        onPrimary
          ? "bg-primary-foreground text-primary"
          : "bg-primary text-primary-foreground",
        large ? "size-16 [&_svg]:size-9" : "size-9 [&_svg]:size-5",
        className,
      )}
    >
      <Package />
    </span>
  );
}
