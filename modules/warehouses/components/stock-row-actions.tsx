"use client";

import { useState } from "react";
import { MoreHorizontal, SlidersHorizontal, ArrowLeftRight } from "lucide-react";
import { useDict } from "@/components/providers/i18n-provider";
import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { AdjustStockDialog } from "./adjust-stock-dialog";
import { TransferStockDialog } from "./transfer-stock-dialog";
import type { WarehousePickOption } from "../stock-columns";

// Row-level stock actions on the warehouse Stock tab: a "⋯" menu opening the
// Adjust or Transfer dialog. The product + source warehouse are fixed by context.
// (Adjust's behaviour will change once purchases/sales drive stock.)
export function StockRowActions({
  canAdjust,
  productId,
  warehouseId,
  warehouseName,
  productLabel,
  currentQty,
  availableQty,
  warehouses,
}: {
  canAdjust: boolean;
  productId: string;
  warehouseId: string;
  warehouseName: string;
  productLabel: string;
  currentQty: string;
  availableQty: string;
  warehouses: WarehousePickOption[];
}) {
  const t = useDict().warehouses;
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);

  // No other warehouse to move to → hide Transfer.
  const canTransfer = warehouses.some((w) => w.id !== warehouseId);
  // Neither action available → no "⋯" at all, rather than an empty menu.
  if (!canAdjust && !canTransfer) return null;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          className={cn(buttonVariants({ variant: "ghost", size: "icon-sm" }))}
          aria-label={t.stock.columns.actions}
        >
          <MoreHorizontal className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-40">
          {canAdjust && (
            <DropdownMenuItem onClick={() => setAdjustOpen(true)}>
              <SlidersHorizontal />
              {t.actions.adjust}
            </DropdownMenuItem>
          )}
          {canTransfer && (
            <DropdownMenuItem onClick={() => setTransferOpen(true)}>
              <ArrowLeftRight />
              {t.actions.transfer}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {canAdjust && (
      <AdjustStockDialog
        productId={productId}
        warehouseId={warehouseId}
        productLabel={productLabel}
        // The RAW decimal, not the formatted one: the dialog previews the
        // resulting quantity and cannot do arithmetic on "1,204.5".
        currentQty={availableQty}
        open={adjustOpen}
        onOpenChange={setAdjustOpen}
      />
      )}

      {canTransfer && (
        <TransferStockDialog
          productId={productId}
          productLabel={productLabel}
          fromWarehouseId={warehouseId}
          fromWarehouseName={warehouseName}
          currentQty={currentQty}
          availableQty={availableQty}
          warehouses={warehouses}
          open={transferOpen}
          onOpenChange={setTransferOpen}
        />
      )}
    </>
  );
}
