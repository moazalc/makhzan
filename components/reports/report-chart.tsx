"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

// ---------------------------------------------------------------------------
// The chart layer, over Recharts.
//
// The design's first draft hand-rolled SVG to avoid a dependency. Three reasons
// were given; one was simply wrong about this library — Recharts emits SVG, not
// canvas, so it prints — and the price of the other two was no tooltips at all,
// which makes a chart you cannot read a value off.
//
// The real cost is RTL, and it is written down rather than discovered: shadcn's
// RTL support rewrites CSS logical properties, and Recharts positions its marks
// by computing SVG coordinates, which CSS cannot flip. So the flipping is done
// HERE, explicitly, in one place — `reversed` on the category axis and the value
// axis moved to the right — and every report inherits it. The upstream quirks
// misplace a label, never a number.
//
// The chart SHAPE is chosen by the dimension, not by the reader. "Profit by 200
// customers as a pie" is a legible-looking illegible chart, and a chart-type
// dropdown is how it gets made.
// ---------------------------------------------------------------------------

export type ChartSeries = { id: string; label: string };
export type ChartPoint = {
  id: string;
  label: string;
  /**
   * Null where the measure is not known — a margin blanked because its cost was
   * never recorded. Recharts leaves a gap for null, which is the honest
   * rendering: a bar at the baseline would claim we earned nothing, a different
   * and wrong statement from "we do not know".
   */
  [measure: string]: string | number | null;
};

const PALETTE = [
  "var(--color-chart-1)",
  "var(--color-chart-2)",
  "var(--color-chart-3)",
  "var(--color-chart-4)",
  "var(--color-chart-5)",
];

const AXIS = {
  stroke: "var(--color-muted-foreground)",
  fontSize: 11,
};

type ChartProps = {
  kind: "grouped-bar" | "stacked-bar" | "horizontal-bar" | "line" | "pie";
  points: ChartPoint[];
  series: ChartSeries[];
  rtl: boolean;
  /** Formats every value in the tooltip and on the value axis. */
  locale: "en" | "ar";
};

const compact = (locale: string) => (value: number) =>
  new Intl.NumberFormat(locale === "ar" ? "ar" : "en", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);

const full = (locale: string) => (value: number | string) =>
  typeof value === "number"
    ? new Intl.NumberFormat(locale === "ar" ? "ar" : "en", {
        maximumFractionDigits: 2,
      }).format(value)
    : value;

export function ReportChart({ kind, points, series, rtl, locale }: ChartProps) {
  if (points.length === 0 || series.length === 0) return null;

  const short = compact(locale);
  const long = full(locale);

  const tooltip = (
    <Tooltip
      formatter={(value) => long(value as number)}
      contentStyle={{
        background: "var(--color-popover)",
        border: "1px solid var(--color-border)",
        borderRadius: 8,
        color: "var(--color-popover-foreground)",
        fontSize: 12,
        // The tooltip is a DOM node, so unlike the marks it does respond to
        // direction — and left to itself it would render its label and value
        // in the wrong order under Arabic.
        direction: rtl ? "rtl" : "ltr",
      }}
      cursor={{ fill: "var(--color-muted)", opacity: 0.4 }}
    />
  );

  const legend =
    series.length > 1 ? (
      <Legend wrapperStyle={{ fontSize: 12, direction: rtl ? "rtl" : "ltr" }} />
    ) : null;

  if (kind === "pie") {
    // One measure only: a pie shows parts of ONE whole, and a second series
    // would be a second whole drawn on top of the first.
    const measure = series[0].id;
    return (
      <Frame>
        <PieChart>
          <Pie
            data={points}
            dataKey={measure}
            nameKey="label"
            outerRadius="80%"
            // No animation: the page is server-rendered and fully resolved, so
            // an entrance animation is a delay before the reader can read.
            isAnimationActive={false}
          >
            {points.map((point, index) => (
              <Cell key={point.id} fill={PALETTE[index % PALETTE.length]} />
            ))}
          </Pie>
          {tooltip}
          <Legend wrapperStyle={{ fontSize: 12, direction: rtl ? "rtl" : "ltr" }} />
        </PieChart>
      </Frame>
    );
  }

  if (kind === "line") {
    return (
      <Frame>
        <LineChart data={points} margin={{ top: 8, right: 8, bottom: 8, left: 8 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
          <XAxis dataKey="label" reversed={rtl} {...AXIS} />
          <YAxis orientation={rtl ? "right" : "left"} tickFormatter={short} {...AXIS} />
          {tooltip}
          {legend}
          {series.map((measure, index) => (
            <Line
              key={measure.id}
              type="monotone"
              dataKey={measure.id}
              name={measure.label}
              stroke={PALETTE[index % PALETTE.length]}
              strokeWidth={2}
              dot={false}
              // A gap, not a drop to zero, where the measure is unknown.
              connectNulls={false}
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </Frame>
    );
  }

  const horizontal = kind === "horizontal-bar";

  return (
    <Frame height={horizontal ? Math.max(200, points.length * 32 + 60) : 280}>
      <BarChart
        data={points}
        layout={horizontal ? "vertical" : "horizontal"}
        margin={{ top: 8, right: 8, bottom: 8, left: 8 }}
      >
        <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
        {horizontal ? (
          <>
            {/* A horizontal bar chart's value axis is the X one, and under RTL
                it has to grow from the right. `reversed` is what does that; the
                category axis then moves to the right-hand side. */}
            <XAxis type="number" tickFormatter={short} reversed={rtl} {...AXIS} />
            <YAxis
              type="category"
              dataKey="label"
              width={140}
              orientation={rtl ? "right" : "left"}
              {...AXIS}
            />
          </>
        ) : (
          <>
            <XAxis dataKey="label" reversed={rtl} {...AXIS} />
            <YAxis orientation={rtl ? "right" : "left"} tickFormatter={short} {...AXIS} />
          </>
        )}
        {tooltip}
        {legend}
        {series.map((measure, index) => (
          <Bar
            key={measure.id}
            dataKey={measure.id}
            name={measure.label}
            fill={PALETTE[index % PALETTE.length]}
            stackId={kind === "stacked-bar" ? "one" : undefined}
            radius={horizontal ? [0, 3, 3, 0] : [3, 3, 0, 0]}
            isAnimationActive={false}
          />
        ))}
      </BarChart>
    </Frame>
  );
}

function Frame({ height = 280, children }: { height?: number; children: React.ReactElement }) {
  return (
    <div
      className="w-full rounded-lg border bg-card p-4 print:hidden"
      style={{ height }}
      // The table carries the report's precision; the chart shows its shape.
      // Screen readers get the table, which is the better artefact anyway.
      aria-hidden
    >
      <ResponsiveContainer width="100%" height="100%">
        {children}
      </ResponsiveContainer>
    </div>
  );
}
