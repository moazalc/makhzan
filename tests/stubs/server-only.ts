// Stub for the `server-only` marker package (aliased in vitest.config.ts).
//
// The real module throws on import unless the bundler resolves the
// "react-server" export condition. In the test runner there is no RSC boundary
// to protect, so importing it is a no-op. This does NOT weaken the guarantee in
// the app itself — Next still resolves the real package there.
export {};
