import { Skeleton } from "@/components/ui/skeleton";

// Mirrors the DataTable shell (search row → bordered table → pagination) so a
// list route can hold its exact shape while the query runs.
export function TableSkeleton({
  columns = 5,
  rows = 8,
}: {
  columns?: number;
  rows?: number;
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Skeleton className="h-8 w-full max-w-xs" />
      </div>

      <div className="overflow-hidden rounded-lg ring-1 ring-foreground/10">
        <div className="flex gap-4 bg-muted/50 px-3 py-2.5">
          {Array.from({ length: columns }).map((_, i) => (
            <Skeleton key={i} className="h-3.5 flex-1" />
          ))}
        </div>
        {Array.from({ length: rows }).map((_, r) => (
          <div key={r} className="flex gap-4 border-t border-foreground/5 px-3 py-3">
            {Array.from({ length: columns }).map((_, c) => (
              <Skeleton
                key={c}
                className="h-4 flex-1"
                // First column reads as a label, the rest a touch shorter so the
                // rows don't look mechanically identical.
                style={{ maxWidth: c === 0 ? undefined : `${70 - c * 6}%` }}
              />
            ))}
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between">
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-7 w-48" />
      </div>
    </div>
  );
}

// A title/subtitle heading followed by a table — the shape of nearly every list
// page in the app, used as the shell-wide loading fallback.
export function ListPageSkeleton({
  columns,
  rows,
}: {
  columns?: number;
  rows?: number;
}) {
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Skeleton className="h-7 w-52" />
        <Skeleton className="h-4 w-72" />
      </div>
      <TableSkeleton columns={columns} rows={rows} />
    </div>
  );
}

// A record page: back link, title row with a status chip, the stat strip, then
// the line table. Approximates the invoice/product/party detail layouts.
export function DetailPageSkeleton({ stats = 6 }: { stats?: number }) {
  return (
    <div className="space-y-6">
      <Skeleton className="h-4 w-16" />

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <div className="flex items-center gap-3">
            <Skeleton className="h-7 w-64" />
            <Skeleton className="h-5 w-20 rounded-full" />
          </div>
          <Skeleton className="h-3.5 w-40" />
        </div>
        <div className="flex items-center gap-2">
          <Skeleton className="h-7 w-24" />
          <Skeleton className="h-7 w-7" />
        </div>
      </div>

      <div className="flex flex-wrap gap-x-10 gap-y-3 rounded-lg ring-1 ring-foreground/10 p-4">
        {Array.from({ length: stats }).map((_, i) => (
          <div key={i} className="space-y-2">
            <Skeleton className="h-3 w-16" />
            <Skeleton className="h-5 w-24" />
          </div>
        ))}
      </div>

      <TableSkeleton columns={5} rows={5} />
    </div>
  );
}
