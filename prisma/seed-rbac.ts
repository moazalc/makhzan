import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../lib/generated/prisma/client";
import { PERMISSIONS } from "../lib/rbac/permissions";

// Reflects the code permission catalog into the `Permission` table (the table is
// a mirror, not the source of truth), seeds a system "Administrator" role that
// holds every permission, and marks the seeded admin account as super admin.
// Idempotent — safe to re-run after adding new permission keys.

const ADMIN_EMAIL = "admin@makhzan.local";
const ADMIN_ROLE = "Administrator";

async function main() {
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
  const prisma = new PrismaClient({ adapter });

  // 1. Sync permission rows to the catalog (upsert every key, prune the rest).
  const keys = Object.keys(PERMISSIONS) as (keyof typeof PERMISSIONS)[];
  for (const key of keys) {
    await prisma.permission.upsert({
      where: { key },
      update: { description: PERMISSIONS[key] },
      create: { key, description: PERMISSIONS[key] },
    });
  }
  await prisma.permission.deleteMany({ where: { key: { notIn: keys } } });
  console.log(`Synced ${keys.length} permissions.`);

  // 2. System Administrator role holding every permission.
  const permissions = await prisma.permission.findMany({ select: { id: true } });
  const role = await prisma.role.upsert({
    where: { name: ADMIN_ROLE },
    update: { isSystem: true },
    create: {
      name: ADMIN_ROLE,
      description: "Full access to every module.",
      isSystem: true,
    },
  });
  // Reset the role's grants to exactly the full catalog.
  await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
  await prisma.rolePermission.createMany({
    data: permissions.map((p) => ({ roleId: role.id, permissionId: p.id })),
  });
  console.log(`Seeded role "${ADMIN_ROLE}" with ${permissions.length} permissions.`);

  // 3. Promote the seeded admin to super admin (bypasses all checks) and give it
  //    the role too, so role-based paths have a member to exercise.
  const admin = await prisma.user.findUnique({ where: { email: ADMIN_EMAIL } });
  if (admin) {
    await prisma.user.update({
      where: { id: admin.id },
      data: { isSuperAdmin: true },
    });
    await prisma.userRole.upsert({
      where: { userId_roleId: { userId: admin.id, roleId: role.id } },
      update: {},
      create: { userId: admin.id, roleId: role.id },
    });
    console.log(`Promoted ${ADMIN_EMAIL} to super admin.`);
  } else {
    console.log(`Admin user ${ADMIN_EMAIL} not found — run prisma/seed.ts first.`);
  }

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
