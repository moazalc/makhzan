"use client";

import Link from "next/link";
import { Megaphone } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { useDict } from "@/components/providers/i18n-provider";
import { cn } from "@/lib/utils";

/**
 * The header's way into What's new, beside the theme switch. A dot on it until
 * the newest update has been seen.
 */
export function WhatsNewButton({ hasNews }: { hasNews: boolean }) {
  const dict = useDict();
  const label = hasNews ? `${dict.whatsNew.title} (${dict.whatsNew.unseen})` : dict.whatsNew.title;
  return (
    <Link
      href="/whats-new"
      aria-label={label}
      title={label}
      className={cn(buttonVariants({ variant: "ghost", size: "icon-sm" }), "relative")}
    >
      <Megaphone className="size-4" />
      {hasNews && (
        <span
          aria-hidden
          className="absolute end-1 top-1 size-2 rounded-full bg-primary ring-2 ring-background"
        />
      )}
    </Link>
  );
}
