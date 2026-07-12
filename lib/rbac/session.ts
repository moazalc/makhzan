import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import type { Viewer } from "./access";

// The current request's user, enriched with a flattened permission set. Wrapped
// in React `cache()` so repeated reads within one request (layout, page,
// service) hit the session + DB exactly once.

export type CurrentUser = Viewer & {
  id: string;
  name: string;
  email: string;
};

export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return null;

  const record = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: {
      isSuperAdmin: true,
      disabled: true,
      roles: {
        select: {
          role: {
            select: {
              permissions: {
                select: { permission: { select: { key: true } } },
              },
            },
          },
        },
      },
    },
  });

  // A disabled account is treated as no session — the app layout redirects it
  // back to the login screen and its sessions are revoked on disable.
  if (record?.disabled) return null;

  const permissions = new Set<string>();
  for (const userRole of record?.roles ?? []) {
    for (const rolePermission of userRole.role.permissions) {
      permissions.add(rolePermission.permission.key);
    }
  }

  return {
    id: session.user.id,
    name: session.user.name,
    email: session.user.email,
    isSuperAdmin: record?.isSuperAdmin ?? false,
    permissions,
  };
});
