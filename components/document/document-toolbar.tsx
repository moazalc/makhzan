"use client";

import { ArrowLeft, Printer } from "lucide-react";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { sheetWidth, type SheetSize } from "./document-sheet";

/**
 * The screen-only bar above a printable sheet — `no-print` keeps it off paper.
 *
 * Printing is the browser's own dialog (Save as PDF included), so there is no
 * server-side renderer to keep in step with this layout.
 *
 * Labels come in as props rather than out of `useDict`: this is the one control
 * every document shares, and each document names its own back-link. That also
 * keeps it free of any one module's dictionary branch.
 */
export function DocumentToolbar({
  backHref,
  labels,
  size = "A4",
}: {
  backHref: string;
  labels: { back: string; print: string };
  /** Match the sheet below, so the bar and the paper share an edge. */
  size?: SheetSize;
}) {
  return (
    <div
      style={{ width: sheetWidth(size) }}
      className="no-print mx-auto mb-4 flex max-w-full items-center justify-between gap-3"
    >
      <Link href={backHref} className={cn(buttonVariants({ variant: "outline", size: "sm" }))}>
        <ArrowLeft className="size-4 rtl:rotate-180" />
        {labels.back}
      </Link>
      <Button size="sm" onClick={() => window.print()}>
        <Printer className="size-4" />
        {labels.print}
      </Button>
    </div>
  );
}
