import "server-only";
import { getOrganization } from "./service";

// Read wrapper for Server Components (architecture §3).
export function getOrganizationProfile() {
  return getOrganization();
}
