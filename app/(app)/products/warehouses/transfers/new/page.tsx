import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { decimalToString } from "@/lib/format";
import {
  getWarehouseOptions,
  getProductsForTransfer,
} from "@/modules/warehouses/queries";
import {
  TransferBuilder,
  type TransferProduct,
} from "@/modules/warehouses/components/transfer-builder";
import { Page } from "@/components/layout/page";
import { guardPage } from "@/lib/rbac/guard";

export default async function NewTransferPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await guardPage("stock:transfer");
  // Preselected source when arriving from a warehouse's page (`?from=`).
  const { from } = await searchParams;
  const [warehouses, products] = await Promise.all([
    getWarehouseOptions(),
    getProductsForTransfer(),
  ]);

  // Flatten each product's per-warehouse stock into a plain {warehouseId: qty}
  // map of strings (Decimals can't cross to the client component).
  const productData: TransferProduct[] = products.map((p) => ({
    id: p.id,
    ref: p.ref,
    label: p.label,
    unit: p.unit,
    oemNumber: p.oemNumber,
    alternativeNumber: p.alternativeNumber,
    carName: p.carName,
    manufacturer: p.manufacturer?.name ?? null,
    price: decimalToString(p.retailPrice ?? p.sellPrice ?? 0),
    currency: p.currency ?? "LYD",
    stock: Object.fromEntries(
      p.stockLevels.map((s) => [s.warehouseId, decimalToString(s.quantity)]),
    ),
  }));

  const locale = await getLocale();
  const t = (await getDictionary(locale)).warehouses.transfer;

  return (
    <Page>
      <TransferBuilder
        heading={{ title: t.title, subtitle: t.subtitle }}
        warehouses={warehouses}
        products={productData}
        locale={locale}
        initialFromId={typeof from === "string" ? from : undefined}
      />
    </Page>
  );
}
