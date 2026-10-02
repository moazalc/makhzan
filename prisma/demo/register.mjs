// Loaded with `tsx --import ./prisma/demo/register.mjs` (see `db:seed:demo`).
//
// The demo seed drives the REAL services, so stock, balances and the dashboard
// add up exactly as they would after someone clicked through the app. Two
// things stand between a plain script and those services, and both are swapped
// here, for this process only, without touching app code:
//
//   server-only           throws outside the "react-server" condition; a script
//                         has no client bundle to protect -> empty module.
//   @/lib/rbac/session    reads a Better Auth session from request headers;
//                         a script has none -> the seed's own actor (the
//                         seeded admin), the same move tests/setup.ts makes.
//
// `registerHooks` (synchronous, in-thread) rather than `register`: the project
// compiles to CommonJS, and only the synchronous hooks also see `require()`.
import { registerHooks } from "node:module";

const stub = (file) => new URL(`./stubs/${file}`, import.meta.url).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: stub("server-only.mjs"), shortCircuit: true };
    const resolved = nextResolve(specifier, context);
    // Matched on the RESOLVED file, not the specifier: tsx has already
    // rewritten the "@/" alias by the time the specifier gets here.
    if (resolved.url.endsWith("/lib/rbac/session.ts")) {
      return { url: stub("session.ts"), shortCircuit: true };
    }
    return resolved;
  },
});
