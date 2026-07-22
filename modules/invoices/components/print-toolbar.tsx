"use client";

import { Printer, ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useDict } from "@/components/providers/i18n-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// Screen-only controls above the sheet — `no-print` keeps them off the paper.
// Printing is the browser's own dialog (Save as PDF included), so there's no
// server-side renderer to keep in step with this layout.
export function PrintToolbar({ backHref }: { backHref: string }) {
  const dict = useDict();
  const t = dict.invoices.print;

  return (
    <div className="no-print mx-auto mb-4 flex w-[210mm] max-w-full items-center justify-between gap-3">
      <Link href={backHref} className={cn(buttonVariants({ variant: "outline", size: "sm" }))}>
        <ArrowLeft className="size-4 rtl:rotate-180" />
        {t.back}
      </Link>
      <Button size="sm" onClick={() => window.print()}>
        <Printer className="size-4" />
        {t.print}
      </Button>
    </div>
  );
}
