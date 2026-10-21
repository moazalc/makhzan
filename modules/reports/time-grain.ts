// ---------------------------------------------------------------------------
// The bucket size of an "Over time" view.
//
// One tab, not three: Day / Week / Month beside a Period picker that also
// speaks in days, weeks and months read as the same control twice. The period
// says WHICH dates; the grain says how finely to cut them, and by default it
// follows the period — a month is read by day, a quarter by week, a year by
// month — so the reader rarely has to touch it.
//
// Client-safe: the toolbar switch, the drill-down and the query all read it.
// ---------------------------------------------------------------------------

export const GRAINS = ["auto", "day", "week", "month"] as const;
export type Grain = (typeof GRAINS)[number];
export type ConcreteGrain = Exclude<Grain, "auto">;

const DAY_MS = 86_400_000;

/** What "auto" means for a window of this length; a chosen grain stands. */
export function resolveGrain(grain: string | undefined, period: { from: Date; to: Date }): ConcreteGrain {
  if (grain === "day" || grain === "week" || grain === "month") return grain;
  const days = Math.round((period.to.getTime() - period.from.getTime()) / DAY_MS);
  if (days <= 31) return "day";
  if (days <= 190) return "week";
  return "month";
}

/** The dimension keys "Over time" replaced — still honoured in old links and saved views. */
export const LEGACY_TIME_KEYS: readonly ConcreteGrain[] = ["day", "week", "month"];
