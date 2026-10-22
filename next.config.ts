import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Emit a self-contained server bundle (.next/standalone) so the Docker
  // runtime image can ship without the full node_modules tree.
  output: "standalone",
  // Keep the Postgres driver stack unbundled: `pg` uses dynamic requires that
  // Next's bundler can't follow, so bundling it leaves `require('pg')`
  // unresolved at runtime. Externalizing makes the file tracer copy the whole
  // package (with its subdeps) into .next/standalone/node_modules intact.
  serverExternalPackages: ["pg", "@prisma/adapter-pg", "puppeteer-core"],
  experimental: {
    // Enables `forbidden()` / `unauthorized()` and the `forbidden.tsx` file
    // convention, so a denied page read renders a real 403 instead of the
    // generic "something went wrong" boundary. Still flagged experimental by
    // Next (introduced in 15.1); the blast radius is limited to those two APIs.
    authInterrupts: true,
    // Ship source maps for the server bundle. Without this a production crash
    // logs `at ignore-listed frames` and a minified React error code, which is
    // unusable when the only place a bug reproduces is the VPS. With it, the
    // container log names the actual component and line.
    serverSourceMaps: true,
  },
};

export default nextConfig;
