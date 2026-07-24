import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Emit a self-contained server bundle (.next/standalone) so the Docker
  // runtime image can ship without the full node_modules tree.
  output: "standalone",
  // Keep the Postgres driver stack unbundled: `pg` uses dynamic requires that
  // Next's bundler can't follow, so bundling it leaves `require('pg')`
  // unresolved at runtime. Externalizing makes the file tracer copy the whole
  // package (with its subdeps) into .next/standalone/node_modules intact.
  serverExternalPackages: ["pg", "@prisma/adapter-pg"],
};

export default nextConfig;
