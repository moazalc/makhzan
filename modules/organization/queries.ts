import "server-only";
import { getBrandingPaths, getOrganization } from "./service";

// Read wrapper for Server Components (architecture §3).
export function getOrganizationProfile() {
  return getOrganization();
}

/**
 * Logo and stamp paths for the print layer and the app shell. Unlike
 * `getOrganizationProfile` this carries no permission check — see
 * `getBrandingPaths` in the service for why.
 */
export function getOrganizationBranding() {
  return getBrandingPaths();
}
