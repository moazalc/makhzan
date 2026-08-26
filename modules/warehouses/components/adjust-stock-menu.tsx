"use client";

import { useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { AdjustStockDialog } from "./adjust-stock-dialog";

export type AdjustableWarehouse = {
  id: string;
  name: string;
  /** On-hand quantity as a RAW decimal string — the dialog does arithmetic. */
  quantity: string;
};

/**
 * The Adjust entry point on a PRODUCT's Warehouses tab.
 *
 * A correction is always to one product in one warehouse, and here only the
 * product is fixed by context — so the warehouse has to be chosen. With a
 * single warehouse on file there is nothing to choose and the button opens the
 * dialog directly; with several it opens a menu first. Every active warehouse
 * is offered, including ones holding none of this product: an opening count is
 * a correction to a warehouse that has no row yet.
 */
export function AdjustStockMenu({
  productId,
  productLabel,
  label,
  chooseLabel,
  warehouses,
}: {
  productId: string;
  productLabel: string;
  label: string;
  chooseLabel: string;
  warehouses: AdjustableWarehouse[];
}) {
  const [picked, setPicked] = useState<AdjustableWarehouse | null>(null);
  const [open, setOpen] = useState(false);

  if (warehouses.length === 0) return null;

  const start = (warehouse: AdjustableWarehouse) => {
    setPicked(warehouse);
    setOpen(true);
  };

  const trigger = (
    <>
      <SlidersHorizontal />
      {label}
    </>
  );

  return (
    <>
      {warehouses.length === 1 ? (
        <Button variant="outline" size="sm" onClick={() => start(warehouses[0])}>
          {trigger}
        </Button>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button variant="outline" size="sm" />}
          >
            {trigger}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel>{chooseLabel}</DropdownMenuLabel>
            {warehouses.map((w) => (
              <DropdownMenuItem key={w.id} onClick={() => start(w)}>
                <span className="flex-1">{w.name}</span>
                <span className="tabular-nums text-xs text-muted-foreground">
                  {w.quantity}
                </span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      {picked && (
        <AdjustStockDialog
          // Remounted per warehouse: the dialog holds the direction and amount
          // in state, and carrying either across a change of warehouse is the
          // kind of stale value this whole control exists to prevent.
          key={picked.id}
          productId={productId}
          warehouseId={picked.id}
          productLabel={`${productLabel} · ${picked.name}`}
          currentQty={picked.quantity}
          open={open}
          onOpenChange={setOpen}
        />
      )}
    </>
  );
}
