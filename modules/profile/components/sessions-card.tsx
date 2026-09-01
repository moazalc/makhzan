"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Monitor } from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { formatDate } from "@/lib/format";
import { useDict, useI18n } from "@/components/providers/i18n-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import type { MySession } from "../profile-service";

// Signed-in devices, with per-row and bulk revocation.
//
// Revocation goes through Better Auth's own endpoints rather than deleting
// Session rows: it owns session state (and its caches), and those endpoints are
// already in lib/auth.ts's BEFORE_ACTIONS list, so each revoke lands in the
// audit log as `auth.session.revoke`. Deleting rows here would be invisible to
// both.
export function SessionsCard({ sessions }: { sessions: MySession[] }) {
  const dict = useDict();
  const { locale, calendar } = useI18n();
  const t = dict.profile.sessions;
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);

  const when = (at: Date) => formatDate(at, { locale, calendar, timeStyle: "short" });

  function run(work: () => Promise<unknown>, id: string, message: string) {
    setBusy(id);
    startTransition(async () => {
      try {
        await work();
        toast.success(message);
        router.refresh();
      } catch {
        toast.error(t.failed);
      } finally {
        setBusy(null);
      }
    });
  }

  const others = sessions.filter((s) => !s.current).length;

  return (
    <div className="space-y-4">
      <ul className="divide-y divide-foreground/5">
        {sessions.map((session) => (
          <li
            key={session.id}
            className="flex items-center justify-between gap-4 py-3"
          >
            <div className="flex min-w-0 items-start gap-3">
              <Monitor
                aria-hidden
                className="mt-0.5 size-4 shrink-0 text-muted-foreground"
              />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate text-sm font-medium">
                    {describe(session.userAgent) ?? t.unknownDevice}
                  </span>
                  {session.current && (
                    <Badge variant="secondary">{t.thisDevice}</Badge>
                  )}
                </div>
                <p className="truncate text-xs text-muted-foreground">
                  {session.ipAddress ?? t.unknownIp} · {when(session.createdAt)}
                </p>
              </div>
            </div>

            {/* The current session is deliberately not revocable here: that is
                what "sign out" is, and offering both invites confusion. */}
            {!session.current && (
              <Button
                variant="ghost"
                size="sm"
                disabled={pending}
                onClick={() =>
                  run(
                    () => authClient.revokeSession({ token: session.token }),
                    session.id,
                    t.revoked,
                  )
                }
              >
                {busy === session.id ? dict.common.signingOut : t.revoke}
              </Button>
            )}
          </li>
        ))}
      </ul>

      {others > 0 && (
        <Button
          variant="outline"
          size="sm"
          disabled={pending}
          onClick={() =>
            run(() => authClient.revokeOtherSessions(), "all", t.revokedAll)
          }
        >
          {t.revokeOthers}
        </Button>
      )}
    </div>
  );
}

/**
 * A readable device name from the user agent. Deliberately crude: the goal is
 * "is that one mine?", not analytics, and a full UA parser is a dependency and
 * a fingerprinting surface for a line of text.
 */
function describe(userAgent: string | null): string | null {
  if (!userAgent) return null;

  const browser =
    /Edg\//.test(userAgent) ? "Edge"
    : /OPR\//.test(userAgent) ? "Opera"
    : /Chrome\//.test(userAgent) ? "Chrome"
    : /Safari\//.test(userAgent) ? "Safari"
    : /Firefox\//.test(userAgent) ? "Firefox"
    : null;

  const os =
    /Windows/.test(userAgent) ? "Windows"
    : /Android/.test(userAgent) ? "Android"
    : /(iPhone|iPad|iOS)/.test(userAgent) ? "iOS"
    : /Mac OS X/.test(userAgent) ? "macOS"
    : /Linux/.test(userAgent) ? "Linux"
    : null;

  if (!browser && !os) return null;
  return [browser, os].filter(Boolean).join(" · ");
}
