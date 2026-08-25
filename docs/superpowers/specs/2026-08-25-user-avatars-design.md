# User avatars

**Date:** 2026-08-25
**Status:** Approved design, not yet implemented
**Modules:** `profile`, `rbac`, `audit`, `attachments`, `money`, `banking`, `storage`

---

## 1. Why

The app names people constantly — the header menu, the users list, the audit
log, "uploaded by" on every attachment — and every one of those places renders a
string. A name is an identifier; a face is what someone actually recognizes when
scanning twenty audit rows for the entry a colleague made.

Nothing here is new infrastructure. `User.image` has sat unused on the schema
since Better Auth was installed, `lib/storage` already validates and stores
image uploads, `lib/storage/downscale.ts` already exports `makeThumbnail()` — a
256px centre-cropped square, which is the exact shape of an avatar — and the
company logo/stamp feature (`modules/organization`, `/api/files/org/[slot]`) is
a working end-to-end precedent for "an image in a column, served behind an
auth-checked route". This feature is mostly the act of pointing those at a
second subject.

---

## 2. Decisions taken

| # | Decision |
|---|---|
| D1 | Avatars appear **everywhere a user is named**, including the two history surfaces that store frozen name snapshots. See §4. |
| D2 | On those history surfaces the avatar is a **live join**, not a snapshot: the frozen name is a fact of the record, the face is a recognition aid. See §3. |
| D3 | A new `User.imagePath` column. Better Auth's `image` is left alone. See §5.1. |
| D4 | A new `avatar` storage namespace, capped at 512 KB. See §5.2. |
| D5 | Bytes are served from `GET /api/files/user/[id]/avatar` — session required, **no permission check**, for the same reason the branding route has none. See §5.3. |
| D6 | The URL carries a version token derived from `imagePath`, which makes it effectively content-addressed and safe to cache for an hour. See §5.4. |
| D7 | One `<UserAvatar>` component, usable from server and client components, with an initials fallback. See §6. |
| D8 | Two write paths: self-service (ungated, unaudited) and admin-for-anyone (`users:manage`, audited). See §7. |
| D9 | Avatar files are **not** swept by `prisma/storage-sweep.ts`, exactly as branding is not. Replacement and deletion drop the old bytes inline. See §7.3. |

---

## 3. The one real design question

Two of the target surfaces deliberately **snapshot** the actor's name rather
than joining it:

- `AuditLog.userName` / `userEmail` — `prisma/schema/audit.prisma:22-27`:
  *"userId is nullable + SetNull so deleting a user never deletes history;
  userEmail/userName are denormalized snapshots that survive it."*
- `Attachment.uploadedByName` — `prisma/schema/attachments.prisma:80-82`, same
  `SetNull` shape, and `auth.prisma:38` states the intent: *"the vendor's
  invoice scan outlives the clerk who uploaded it."*

An avatar has no snapshot, so it has to come from somewhere. Three options were
considered:

**Live join (chosen).** Both tables retain a nullable `userId` with a real
relation, so the current avatar can be joined and rendered beside the frozen
name. The frozen name is preserved byte-for-byte; only the picture is live.

Why this is coherent rather than a compromise: the name is frozen because it is
*evidence* — "who did this, as they were known at the time" is part of the
record. A face is not evidence, it is a lookup aid for a human scanning a list.
Showing today's photo next to the name recorded in 2024 misrepresents nothing,
because the name is what the record asserts.

Degradation is already built in. `userId` is `SetNull`, so a deleted user's rows
carry `userId = null` — those render initials from the snapshot name, and a row
with no actor at all (a failed sign-in against an unknown address, handled today
at `modules/audit/columns.tsx:88`) renders the existing anonymous treatment with
a neutral chip. No new failure mode.

Cost: one extra join on two paginated queries at 25 rows a page. Negligible.

**Rejected — photos only on live-user surfaces.** Preserves the snapshot design
with zero compromise, but the audit log and the attachments card are the two
densest lists in the app and the ones where recognition helps most. Rejecting
the feature exactly where it pays best is the wrong trade.

**Rejected — snapshot the avatar path too.** Faithful to "the log shows what was
true then", but it copies a storage reference into a history row, which dangles
the moment the user replaces their picture. `prisma/storage-sweep.ts:36`
deliberately does not sweep column-held files, so nothing would ever reclaim
them, and nothing would ever repair the broken reference. It buys fidelity
nobody asked for and creates a permanently broken image class.

---

## 4. Surface inventory

Every place a user is named today, and what changes:

| Surface | File | Actor is | Change |
|---|---|---|---|
| Header menu trigger + label | `components/layout/user-menu.tsx:36,44` | live, self | Trigger becomes the avatar; label gains one beside name/email |
| Profile page header | `app/(app)/profile/page.tsx:66` | live, self | Replace the ad-hoc initials chip with `<UserAvatar>` |
| Profile page | `app/(app)/profile/page.tsx` | live, self | **New** "Picture" card |
| Users list, name cell | `modules/rbac/users-columns.tsx:24` | live | Avatar before the name |
| User detail page | `app/(app)/settings/users/[id]/page.tsx` | live | Header avatar + **new** admin picture card |
| Audit log, actor cell | `modules/audit/columns.tsx:80` | **frozen** | Avatar before the name; live join per §3 |
| Audit detail / activity card | `modules/audit/components/*.tsx` | **frozen** | Avatar beside the actor line |
| Attachment "uploaded by" | `modules/attachments/components/attachments-card.tsx:159` | **frozen** | Avatar before the name; live join per §3 |
| Exchange rate "entered by" | `modules/money/columns.tsx:41` | live relation | Avatar before the name |
| Employees list | `modules/banking/service.ts:1011` | live relation | Avatar before the name |

The `null` actor cases keep their existing copy (`dict.anonymous`,
`rates.systemEntry`) and get no chip — an initials bubble reading "?" beside
"System entry" is noise.

---

## 5. Storage and serving

### 5.1 Schema

```prisma
// auth.prisma, on model User
/// The avatar's path under the storage root. Separate from `image` above:
/// `image` belongs to Better Auth and means "a URL" — a social provider may
/// write one there. A storage-relative path is not a URL, and one column
/// holding both is a bug waiting for the day someone enables Google sign-in.
imagePath String?
```

Migration: `prisma/migrations/20260825140000_user_avatar/`. One nullable column,
no backfill, no default.

### 5.2 Namespace

```ts
// lib/storage/config.ts
export const NAMESPACES = ["attachment", "thumb", "org", "avatar"] as const;

// in NAMESPACE_RULES:
// The profile picture. 512 KB for the same reason `thumb` has it: the browser
// sends a 256px square through makeThumbnail() long before the server sees the
// file, so this cap exists to refuse a full-size photo posted at the endpoint
// directly, not to second-guess one browser's encoder against another's.
avatar: { maxBytes: 512 * 1024, mimes: IMAGE_MIMES },
```

`IMAGE_MIMES` — PNG/JPEG/WebP. SVG stays excluded for the reason already
documented in that file: an SVG is a scriptable document and serving one from
our own origin is an XSS in whatever renders it.

### 5.3 The route

`app/api/files/user/[id]/avatar/route.ts`, modelled on
`app/api/files/org/[slot]/route.ts` including its reasoning:

- **Session required, permission not.** An avatar renders inside an attachments
  card that a warehouse clerk with `stock:read` can see. Gating this on
  `users:read` would blank the picture for most of the company. The header
  comment on the branding route makes the identical argument; this one restates
  it for its own subject rather than cross-referencing.
- Resolves `imagePath` **by user id from the database**, never from a path in
  the URL. The traversal defence is that no user-supplied string ever reaches
  the filesystem.
- `404` when the user does not exist or has no avatar; `410` when the row points
  at bytes that are gone (a database restore without the storage volume), same
  as branding.
- MIME derived from the stored extension, which was written from the *sniffed*
  type in `put()` — trustworthy in a way a client filename never is.
- Headers: `X-Content-Type-Options: nosniff`,
  `Content-Security-Policy: default-src 'none'; sandbox`, matching the two
  existing file routes.

A disabled user's avatar still serves. `getCurrentUser` already treats a
disabled account as no session, so a disabled user cannot *request* one; their
picture still needs to render beside their name in the users list and in
history.

### 5.4 Caching

The URL is stable per user, so freshness comes from a version token:

```
/api/files/user/<id>/avatar?v=<first 8 chars of the imagePath uuid>
```

`put()` names every file `<uuid>.<ext>`, so replacing an avatar always changes
the token. That makes the URL content-addressed in practice, which is what
justifies `Cache-Control: private, max-age=3600` — an hour of caching on a
picture that appears twenty-five times on an audit page is worth having, and the
token guarantees a replacement is visible immediately.

The token, not the full path, so a storage layout is not published to every
signed-in user. (Branding passes the whole path as `?v=`; that is harmless but
there is no reason to copy it.)

---

## 6. The component

`components/ui/user-avatar.tsx` — no `"use client"`, no hooks, so it renders in
both server pages and the client-side data-table cells.

```ts
type UserAvatarProps = {
  /** null for a deleted or absent actor: renders initials, requests nothing. */
  id: string | null;
  name: string | null;
  imagePath: string | null;
  size?: "sm" | "md" | "lg";   // 24 / 32 / 44 px
  className?: string;
};
```

- A plain `<img>`, not `next/image`: the file sits behind an auth-checked route
  the optimizer cannot reach. Both existing call sites carry this comment
  (`topbar.tsx:83`, `attachments-card.tsx:98`); this one gets it too.
- Fallback is the initials chip, with `initials()` **moved here** from
  `app/(app)/profile/page.tsx:29` and no longer duplicated — the same styling
  the profile page uses today (`bg-primary/10 text-primary`, rounded-full grid).
- `aria-hidden` on the image with the name rendered as text beside it at every
  call site, so a screen reader hears the name once rather than twice.
- No `onError` swap-to-initials: that needs client state, and a 404 already
  paints as an empty chip of the right size.

---

## 7. Writing

### 7.1 Self-service

`modules/profile/profile-service.ts` gains `updateMyAvatar(file)` and
`clearMyAvatar()`, resolving the actor from the session like everything else in
that module — there is no id to spoof.

Not wrapped in `command()`, matching `updateMyPreferences` and for the reason
its comment gives: there is no permission to enforce, because a user always owns
their own account, and an audit row per profile-picture change is noise in a log
whose value is being readable.

`modules/profile/profile-actions.ts` gains `updateAvatarAction` /
`clearAvatarAction` returning the existing `ProfileFormState` shape, and calls
`revalidatePath("/", "layout")` — the header renders the avatar, so revalidating
only `/profile` would leave the old face in the topbar until the next full load.

### 7.2 Admin-for-anyone

`modules/rbac/users-service.ts` gains `setUserAvatar({ userId, file })` and
`clearUserAvatar(userId)` through the command envelope:

```ts
command({
  permission: "users:manage",
  audit: { action: "user.avatar.update", entityType: "User" },
  ...
})
```

Audited, unlike the self-service path, because this is an act on **someone
else's** account and "who put that picture on my profile" deserves an answer.
`user.avatar.update` is a new key in `lib/audit-actions.ts` with both
translations, sitting with the other `user.*` actions at lines 89-93.

### 7.3 The put/commit/remove dance

Both paths copy `updateBranding` (`modules/organization/service.ts:168-183`)
exactly, because it already solves the two failure modes:

- Handler stores the new file and returns the path the column *used* to hold.
- On throw, the transaction rolled back and the row still points at the old
  file — so the **new** bytes are removed.
- On commit, nothing references the previous file — so the **old** bytes are
  removed.

Clearing is row-first, bytes-second, as `clearBranding` and `deleteAttachment`
already do.

Avatar files are not added to `prisma/storage-sweep.ts`. That script sweeps only
`attachment/` and `thumb/`, the two namespaces an `Attachment` row can point at,
and skips `org/` because branding lives in columns. `avatar/` is a column for
the same reason and gets the same treatment; the inline removal above is what
keeps it clean.

**Known gap, accepted:** deleting a `User` row leaves their avatar bytes on
disk. This is already true of nothing else, because users are disabled rather
than deleted in this app (`UserRowActions` offers disable, not delete). If hard
deletion is ever added, it removes the file in the same command.

---

## 8. Client-side preparation

The picture card calls `makeThumbnail()` from `lib/storage/downscale.ts` before
submitting — **not** `downscaleImage()`, which the branding card uses.
`makeThumbnail` centre-crops to a 256px square at q0.7, and its existing comment
explains why the crop rather than a letterbox: *"every place this is shown is a
square well: a letterboxed thumbnail would put grey bars inside"*. That is
precisely an avatar's situation.

Consequence: a 4 MB phone photo leaves the browser at roughly 12-15 KB, and the
512 KB server cap is never approached by the real UI.

No cropping UI. The user picks a file, the centre of it becomes the avatar. A
drag-to-position cropper is a real feature with real value and is out of scope
here; §11 records it.

---

## 9. UI components

`components/settings/avatar-card.tsx` — one client component serving both write
paths, modelled on `BrandingSlotEditor`:

- Round preview (or initials) at `lg`, file input, upload button, and a
  `ConfirmAction`-wrapped remove button that only appears when a picture is set.
- Takes its two actions as props, so the profile page passes the self-service
  pair and the user detail page passes the admin pair. Same component, same
  copy, different verbs underneath.
- `preparing` state while `makeThumbnail` runs, exactly as the branding card
  does — on a slow phone the crop is not instant and a dead button is worse than
  a labelled one.

Copy lives at `profile.avatar.*` in both dictionaries (`title`, `description`,
`upload`, `preparing`, `none`, `remove.title`, `remove.body`, `hint`, `errors`),
with the users page reusing it. `errors` maps the `StorageError` codes
(`FILE_REQUIRED`, `FILE_TOO_LARGE`, `FILE_TYPE_NOT_ALLOWED`, `FILE_UNREADABLE`)
to localized strings, the same shape `organization.branding.errors` uses.

---

## 10. Read plumbing

Each surface adds `imagePath` to a select it already runs. No new queries except
the two joins in §3.

| Where | Change |
|---|---|
| `lib/rbac/session.ts` | Add `imagePath` to the existing `findUnique` select and to `CurrentUser`; `app/(app)/layout.tsx:43` passes it into `Topbar` |
| `modules/profile/profile-service.ts` | `getMyProfile` select |
| `modules/rbac/users-service.ts` | `UserRow` type + list select + detail read |
| `modules/audit/service.ts` | `AuditRow` gains `userImagePath` via the `user` relation (nullable) |
| `modules/attachments/service.ts` | Row type gains `uploadedByImagePath` via the `uploadedBy` relation (nullable) |
| `modules/money/service.ts:90` | `user: { select: { name: true, imagePath: true } }` |
| `modules/banking/service.ts:1011` | `employeeInclude`'s user select |

`getCurrentUser` is already React-`cache()`d, so the header costs nothing extra.

---

## 11. Non-goals

- A cropping / repositioning UI. Centre-crop only.
- Gravatar or any external avatar lookup — this app deploys one container per
  client on a single VPS and does not call out to third parties for user data.
- Syncing Better Auth's `image` from a social provider. No social provider is
  configured; when one is, `image` is where it lands and a decision gets made
  then about precedence.
- Avatars on printed documents. Invoices carry the company's identity, not the
  clerk's.
- Bulk avatar import.

---

## 12. Testing

Vitest, mirroring the existing `tests/` layout.

**`tests/profile/avatar.test.ts`** (new directory)
- Self-upload writes `imagePath` and the bytes land under `avatar/`.
- Replacing removes the previous file from disk and points the column at the new one.
- Clearing nulls the column and removes the bytes.
- A handler throw rolls back the row **and** removes the newly written bytes.

**`tests/profile/avatar-route.test.ts`** — modelled on
`tests/attachments/files-route.test.ts` and `tests/organization/login-branding-route.test.ts`
- Unauthenticated → 401.
- Signed in, target user has no avatar → 404.
- Signed in, unknown user id → 404.
- Signed in with **no** `users:read` permission, target has an avatar → 200. This
  is the D5 decision under test; if someone later "tightens" the route, this
  fails and says why.
- Response carries the right MIME, `nosniff`, and the sandbox CSP.

**`tests/rbac/user-avatar.test.ts`**
- `users:manage` can set another user's avatar; an audit row with action
  `user.avatar.update` and the target's id is written.
- Without `users:manage` → `ForbiddenError`, no file written.

**`tests/storage/`** (extend existing)
- The `avatar` namespace rejects `application/pdf` and accepts PNG/JPEG/WebP.
- A file over 512 KB is refused.

**Audit-join regression** — one test asserting that an audit row whose `userId`
has been nulled still renders its snapshot name and does not throw. This is the
§3 degradation path and it is the thing most likely to be broken by a later
refactor.
