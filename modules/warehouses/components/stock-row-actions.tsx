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
  productId,
  warehouseId,
  warehouseName,
  productLabel,
  currentQty,
  availableQty,
  warehouses,
}: {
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
          <DropdownMenuItem onClick={() => setAdjustOpen(true)}>
            <SlidersHorizontal />
            {t.actions.adjust}
          </DropdownMenuItem>
          {canTransfer && (
            <DropdownMenuItem onClick={() => setTransferOpen(true)}>
              <ArrowLeftRight />
              {t.actions.transfer}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <AdjustStockDialog
        productId={productId}
        warehouseId={warehouseId}
        productLabel={productLabel}
        currentQty={currentQty}
        open={adjustOpen}
        onOpenChange={setAdjustOpen}
      />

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
