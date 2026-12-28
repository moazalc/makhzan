import { Prisma } from "@/lib/generated/prisma/client";
import { invertRate } from "@/lib/measure";

/** "1 USD = 7 LYD" as the rate a dinar row stores: perMain(7) = 1/7. */
export const perMain = (perOneMain: string | number | Prisma.Decimal) => invertRate(new Prisma.Decimal(perOneMain));
