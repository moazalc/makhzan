"use client";

import { Undo2 } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/ui/confirm-action";
import { reverseTransferAction } from "../actions";

// Only rendered for transfers that haven't been reversed and aren't themselves a
// reversal (the server enforces the same). Posts a mirrored transfer to undo it.
export function TransferReverseButton({ transferId }: { transferId: string }) {
  const t = useDict().banking.transfer.detail;

  return (
    <ConfirmAction
      title={t.reverse}
      body={t.reverseConfirm}
      tone="destructive"
      confirmLabel={t.reverse}
      action={reverseTransferAction.bind(null, transferId)}
    >
      <Button type="button" variant="destructive" size="sm">
        <Undo2 className="rtl:-scale-x-100" />
        {t.reverse}
      </Button>
    </ConfirmAction>
  );
}
