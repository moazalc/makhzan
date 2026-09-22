"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { toastManager } from "@/components/ui/toast";
import { markWhatsNewSeenAction } from "../actions";

// Ids already announced in this tab. Module-level, not a ref: React's dev-mode
// double effect, and the layout re-rendering, must not raise a second toast.
const announced = new Set<string>();

/**
 * Tells the person, once, that there is something new. Stays until they act:
 * "See what's new" opens the page, "Dismiss" closes it — either way the update
 * counts as seen and the toast does not come back.
 */
export function WhatsNewToast({
  releaseId,
  title,
  description,
  seeLabel,
  dismissLabel,
}: {
  releaseId: string;
  title: string;
  description?: string;
  seeLabel: string;
  dismissLabel: string;
}) {
  const router = useRouter();

  useEffect(() => {
    if (announced.has(releaseId)) return;
    announced.add(releaseId);
    const id = toastManager.add({
      title,
      description,
      timeout: 0,
      data: { closeLabel: dismissLabel },
      onClose: () => void markWhatsNewSeenAction(),
      actionProps: {
        children: seeLabel,
        onClick: () => {
          toastManager.close(id);
          router.push("/whats-new");
        },
      },
    });
  }, [releaseId, title, description, seeLabel, dismissLabel, router]);

  return null;
}
