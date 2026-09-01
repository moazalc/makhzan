import { BarChart3, TrendingUp } from "lucide-react";
import type { ModuleNav, NavPage } from "@/lib/navigation";
import en from "@/lib/i18n/dictionaries/en";
import ar from "@/lib/i18n/dictionaries/ar";
import { allReports } from "./catalogue";

// The reports module's nav, GENERATED from the registry rather than written out.
//
// Same arrangement settings uses, and for the same reason: a new report appears
// in the sidebar, on the hub and at its own route from one entry in REPORTS, so
// the three cannot drift. Hand-written nav entries are how a report ends up
// reachable by URL but invisible in the menu.
const reportPages = (): NavPage[] =>
  allReports().map((report) => ({
    label: report.title,
    description: report.description,
    icon: report.icon ?? TrendingUp,
    href: `/reports/${report.key}`,
    // The report's own subject key. The hub filters on every permission the
    // report needs; the sidebar filters on the one that names it, which is
    // enough to keep it out of the menu of someone who cannot open it.
    permission: report.permission,
    section: report.section,
  }));

export const reportsNav: ModuleNav = {
  id: "reports",
  label: { en: en.reports.title, ar: ar.reports.title },
  icon: BarChart3,
  href: "/reports",
  // The hub itself is open to anyone holding `reports:read`; it renders only
  // the cards the viewer can actually open, so the worst case is an empty grid
  // rather than a 403 from a page that denies nothing.
  permission: "reports:read",
  pages: reportPages(),
};
