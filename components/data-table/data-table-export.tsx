"use client";

import { useSearchParams } from "next/navigation";
import { Download, FileSpreadsheet, FileText } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

// The export menu (spec §5.5). Two plain `<a href>` links — no fetch, no
// client-side file assembly, no blob URL. The browser downloads the response
// because the endpoint sends `Content-Disposition: attachment`, which also
// means a large export never has to fit in a tab's memory.
//
// This is a Client Component solely for `useSearchParams`: the links carry the
// page's CURRENT query string, which is what makes the file match what the user
// is looking at, filters and sort included.

export type DataTableExportProps = {
  /** Registry key — the `/api/export/<resource>` segment. */
  resource: string;
  /**
   * Params the list needs but the URL doesn't carry, because they came from the
   * route path: an account's or a warehouse's id.
   */
  params?: Record<string, string>;
};

export function DataTableExport({ resource, params }: DataTableExportProps) {
  const t = useDict().dataTable.export;
  const searchParams = useSearchParams();

  const href = (format: "csv" | "xlsx") => {
    const query = new URLSearchParams(searchParams);
    for (const [name, value] of Object.entries(params ?? {})) {
      query.set(name, value);
    }
    // Paging is the screen's concern, never the file's.
    query.delete("page");
    query.delete("pageSize");
    query.set("format", format);
    return `/api/export/${resource}?${query.toString()}`;
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
      >
        <Download />
        {t.label}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuItem render={<a href={href("csv")} />} closeOnClick>
          <FileText />
          {t.csv}
        </DropdownMenuItem>
        <DropdownMenuItem render={<a href={href("xlsx")} />} closeOnClick>
          <FileSpreadsheet />
          {t.excel}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
