"use server";

import { cookies } from "next/headers";
import { isCalendar, CALENDAR_COOKIE, type Calendar } from "./config";

/** Persist the chosen calendar in a cookie. Callers should refresh afterwards. */
export async function setCalendar(calendar: Calendar) {
  if (!isCalendar(calendar)) return;

  const store = await cookies();
  store.set(CALENDAR_COOKIE, calendar, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365, // 1 year
    sameSite: "lax",
  });
}
