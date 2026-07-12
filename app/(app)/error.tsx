"use client";

import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";

// Error boundary for the authenticated shell. Catches thrown errors from module
// pages — including a `ForbiddenError` bubbling up from a denied read — and
// offers a retry instead of the raw error overlay.
export default function AppError({ reset }: { error: Error; reset: () => void }) {
  const t = useDict().common;

  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center">
      <h1 className="text-xl font-semibold">{t.somethingWrong}</h1>
      <p className="text-sm text-muted-foreground">{t.somethingWrongBody}</p>
      <Button onClick={reset} variant="outline" size="sm">
        {t.retry}
      </Button>
    </div>
  );
}
