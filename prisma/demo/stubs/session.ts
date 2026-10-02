// Stand-in for lib/rbac/session.ts while the demo seed runs (../register.mjs).
// Every command the seed issues is performed — and audited — as the seeded
// administrator, exactly as if they had done it in the app.
import { prisma } from "@/lib/prisma";
import type { CurrentUser } from "@/lib/rbac/session";

const ACTOR_EMAIL = "admin@makhzan.local";
let actor: CurrentUser | null = null;

export async function getCurrentUser(): Promise<CurrentUser | null> {
  if (actor) return actor;
  const user = await prisma.user.findUnique({ where: { email: ACTOR_EMAIL } });
  if (!user) throw new Error(`Run \`pnpm db:seed\` first: ${ACTOR_EMAIL} does not exist.`);
  actor = {
    id: user.id,
    name: user.name,
    email: user.email,
    imagePath: null,
    isSuperAdmin: true,
    permissions: new Set<string>(),
  };
  return actor;
}
