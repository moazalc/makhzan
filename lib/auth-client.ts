"use client";

import { createAuthClient } from "better-auth/react";

// Same-origin: baseURL is inferred from the browser location.
export const authClient = createAuthClient();

export const { signIn, signOut, useSession, requestPasswordReset, resetPassword } = authClient;
