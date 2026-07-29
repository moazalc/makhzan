import "server-only";
import { getSettings } from "./service";

// Read wrapper for Server Components (architecture §3).
//
// Note this is the *same* function the service-layer guards call. There is no
// gated variant: getSettings carries no enforce() by design (see service.ts),
// and the pages that show it call guardPage("settings:read") themselves.
export function getAppSettings() {
  return getSettings();
}
