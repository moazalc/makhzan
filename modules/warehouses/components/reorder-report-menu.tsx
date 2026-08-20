"use client";

import Link from "next/link";
import { ChevronDown, FileSpreadsheet, FileText, Printer } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

/**
 * The reorder report's three shapes, behind one button.
 *
 * It was print-only, and print is the wrong default for what this report is
 * for: the sheet is carried to a supplier and then re-typed into a purchase
 * order, and the re-typing is where a part number goes wrong. The spreadsheet
 * is the same rows with the same part numbers, already in a column somebody can
 * paste from.
 *
 * The report takes no filters — it is every product under its threshold — so
 * unlike `DataTableExport` these links carry no query string of their own.
 */
export function ReorderReportMenu() {
  const t = useDict();
  const label = t.warehouses.reorderReport.action;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
      >
        <Printer />
        {label}
        <ChevronDown className="opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        {/* New tab — a printout should not cost the user the list they were
            looking at. The download links stay on the page by their nature. */}
        <DropdownMenuItem
          render={<Link href="/products/warehouses/reorder" target="_blank" />}
          closeOnClick
        >
          <Printer />
          {t.invoices.print.print}
        </DropdownMenuItem>
        {/* Plain `<a>`, like the data-table export menu: the endpoint answers
            with `Content-Disposition: attachment`, and a client-side navigation
            would try to render the workbook as a page instead of saving it. */}
        <DropdownMenuItem
          // eslint-disable-next-line @next/next/no-html-link-for-pages -- a file download, not a navigation
          render={<a href="/api/export/reorder-report?format=xlsx" />}
          closeOnClick
        >
          <FileSpreadsheet />
          {t.dataTable.export.excel}
        </DropdownMenuItem>
        <DropdownMenuItem
          // eslint-disable-next-line @next/next/no-html-link-for-pages -- a file download, not a navigation
          render={<a href="/api/export/reorder-report?format=csv" />}
          closeOnClick
        >
          <FileText />
          {t.dataTable.export.csv}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
