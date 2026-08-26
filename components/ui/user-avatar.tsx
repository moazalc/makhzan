import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// One person's face, everywhere a person is named.
//
// No `"use client"` and no hooks on purpose: the same component has to render
// inside a server page (the profile header, the user detail page) AND inside a
// client-side data-table cell (the users list, the audit log). A client-only
// avatar would mean two of these, which is how they drift.
//
// The name is always rendered as TEXT beside this, at every call site, so the
// image is `aria-hidden` — a screen reader that announced both would read every
// audit row's actor twice.
// ---------------------------------------------------------------------------

export type AvatarSize = "sm" | "md" | "lg";

const SIZE: Record<AvatarSize, string> = {
  sm: "size-6 text-[0.625rem]", // 24px — inside a dense list row
  md: "size-8 text-xs", // 32px — a menu label, a card line
  lg: "size-11 text-base", // 44px — a page header
};

/**
 * Up-to-two-letter initials from a display name. Lives here rather than on the
 * profile page, which is where it used to be: every fallback in the app now
 * comes from this one function, so "M. Alchayah" and "Moaz Alchayah" cannot
 * abbreviate differently in two places.
 */
export function initials(name: string | null): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/**
 * The avatar URL for a user, or null when there is nothing to request.
 *
 * The query token is the first 8 characters of the uuid `put()` gave the file,
 * not the whole path: the URL is stable per user, so freshness has to come from
 * something that changes when the picture does — and a uuid does, on every
 * replacement, which makes this effectively content-addressed and is what
 * justifies the route's hour of caching. The token rather than the path so a
 * storage layout is not published to every signed-in user.
 */
export function avatarUrl(id: string | null, imagePath: string | null): string | null {
  if (!id || !imagePath) return null;
  const file = imagePath.split("/").pop() ?? "";
  const token = file.replace(/\.[^.]+$/, "").slice(0, 8);
  return `/api/files/user/${encodeURIComponent(id)}/avatar?v=${encodeURIComponent(token)}`;
}

export type UserAvatarProps = {
  /** null for a deleted or absent actor: renders initials, requests nothing. */
  id: string | null;
  name: string | null;
  imagePath: string | null;
  size?: AvatarSize;
  className?: string;
};

export function UserAvatar({
  id,
  name,
  imagePath,
  size = "sm",
  className,
}: UserAvatarProps) {
  const src = avatarUrl(id, imagePath);
  const base = cn(
    "shrink-0 rounded-full object-cover",
    SIZE[size],
    className,
  );

  if (src) {
    return (
      // A plain <img>, not next/image: the file sits behind an auth-checked
      // route the optimizer cannot fetch, and it has no session of its own.
      // No onError swap to initials either — that needs client state, and a 404
      // already paints as an empty chip of exactly the right size.
      // eslint-disable-next-line @next/next/no-img-element -- private file behind an auth-checked route
      <img
        src={src}
        alt=""
        aria-hidden
        loading="lazy"
        className={cn(base, "bg-muted")}
      />
    );
  }

  return (
    <span
      aria-hidden
      className={cn(
        base,
        "grid place-items-center bg-primary/10 font-semibold text-primary",
      )}
    >
      {initials(name)}
    </span>
  );
}
