"use client";

import { useEffect } from "react";
import { markWhatsNewSeenAction } from "../actions";

/** Opening the What's new page counts as having seen it. */
export function MarkWhatsNewSeen() {
  useEffect(() => {
    void markWhatsNewSeenAction();
  }, []);
  return null;
}
