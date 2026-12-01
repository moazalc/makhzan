"use client";

import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// Revenue bars with a margin line — a shape components/reports/report-chart.tsx
// does not draw, so the dashboard has its own. The RTL rules are the same ones
// written down there: Recharts computes SVG coordinates, which CSS cannot flip,
// so the category axis is `reversed` and the value axis moves to the right.
//
// The last bar is the month so far and is drawn lighter: a half-finished month
// at full strength reads as a collapse. A null margin is a GAP in the line, not
// a dip to zero — "we do not know" is not "we earned nothing".
// ---------------------------------------------------------------------------

export type TrendChartPoint = {
  month: string;
  label: string;
  /** Null where the month has no dollar rate: a gap, not a zero bar. */
  revenue: number | null;
  margin: number | null;
};

export function TrendChart({
  points,
  labels,
  rtl,
  locale,
  showMargin = true,
}: {
  points: TrendChartPoint[];
  labels: { revenue: string; margin: string; soFar: string };
  rtl: boolean;
  locale: "en" | "ar";
  /** Off where margin is not the question — a party's purchases, say. */
  showMargin?: boolean;
}) {
  const tag = locale === "ar" ? "ar" : "en";
  const short = new Intl.NumberFormat(tag, {
    notation: "compact",
    maximumFractionDigits: 1,
  });
  const full = new Intl.NumberFormat(tag, { maximumFractionDigits: 0 });
  const last = points.length - 1;

  return (
    <div>
      <div className="h-56 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={points}
            margin={{ top: 8, right: 8, bottom: 0, left: 8 }}
          >
            <CartesianGrid vertical={false} stroke="var(--color-border)" />
            <XAxis
              dataKey="label"
              reversed={rtl}
              stroke="var(--color-muted-foreground)"
              fontSize={11}
              tickLine={false}
            />
            <YAxis
              orientation={rtl ? "right" : "left"}
              tickFormatter={(v: number) => short.format(v)}
              stroke="var(--color-muted-foreground)"
              fontSize={11}
              tickLine={false}
              axisLine={false}
              width={48}
            />
            <Tooltip
              formatter={(value, name) => [
                typeof value === "number" ? full.format(value) : "—",
                name === "revenue" ? labels.revenue : labels.margin,
              ]}
              contentStyle={{
                background: "var(--color-popover)",
                border: "1px solid var(--color-border)",
                borderRadius: 8,
                color: "var(--color-popover-foreground)",
                fontSize: 12,
                direction: rtl ? "rtl" : "ltr",
              }}
              cursor={{ fill: "var(--color-muted)", opacity: 0.5 }}
            />
            <Bar dataKey="revenue" radius={[3, 3, 0, 0]} maxBarSize={36}>
              {points.map((p, i) => (
                <Cell
                  key={p.month}
                  fill="var(--color-chart-1)"
                  fillOpacity={i === last ? 0.35 : 1}
                />
              ))}
            </Bar>
            {showMargin && (
              <Line
                dataKey="margin"
                stroke="var(--color-chart-2)"
                strokeWidth={2}
                dot={{ r: 2.5 }}
                connectNulls={false}
                isAnimationActive={false}
              />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-2 flex flex-wrap gap-4 text-xs text-muted-foreground">
        <Swatch className="bg-chart-1" label={labels.revenue} />
        {showMargin && (
          <Swatch className="h-0.5 bg-chart-2" label={labels.margin} />
        )}
        <Swatch className="bg-chart-1/35" label={labels.soFar} />
      </div>
    </div>
  );
}

function Swatch({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn("inline-block h-2.5 w-2.5 rounded-sm", className)} />
      {label}
    </span>
  );
}
