"use client";

import { useTableUrl } from "@/components/data-table/use-table-url";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

// Two month pickers that write ?from=&to= to the URL (books 3a, plan Decision
// 15). The server parses and corrects them (parseMonthRange), so this only
// reports what was picked and puts the list back on page one.
export function MonthRange({ from, to, labels }: { from: string; to: string; labels: { from: string; to: string } }) {
  const setUrl = useTableUrl();
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="space-y-1">
        <Label htmlFor="range-from">{labels.from}</Label>
        <Input
          id="range-from"
          type="month"
          defaultValue={from}
          className="w-44"
          onChange={(e) => e.target.value && setUrl({ from: e.target.value, page: null })}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="range-to">{labels.to}</Label>
        <Input
          id="range-to"
          type="month"
          defaultValue={to}
          className="w-44"
          onChange={(e) => e.target.value && setUrl({ to: e.target.value, page: null })}
        />
      </div>
    </div>
  );
}
