import { getLocale } from "@/lib/i18n/locale";
import { getDictionary } from "@/lib/i18n/dictionaries";
import { decimalToString } from "@/lib/format";
import { getCustomerOptions, getSellableProducts } from "@/modules/invoices/queries";
import {
  OrderBuilder,
  type OrderProduct,
} from "@/modules/invoices/components/order-builder";

export default async function NewOrderPage() {
  const [customers, products] = await Promise.all([
    getCustomerOptions(),
    getSellableProducts(),
  ]);

  // Flatten Decimals to strings — they can't cross to the client component.
  const productData: OrderProduct[] = products.map((p) => ({
    id: p.id,
    ref: p.ref,
    label: p.label,
    unit: p.unit,
    oemNumber: p.oemNumber,
    alternativeNumber: p.alternativeNumber,
    carName: p.carName,
    manufacturer: p.manufacturer,
    currency: p.currency ?? "LYD",
    price: decimalToString(p.retailPrice ?? p.sellPrice ?? 0),
    taxRate: decimalToString(p.taxRate ?? 0),
    available: decimalToString(p.available),
    onHand: decimalToString(p.onHand),
    reserved: decimalToString(p.reserved),
  }));

  const customerData = customers.map((c) => ({
    id: c.id,
    code: c.code,
    name: c.name,
    currency: c.currency ?? "LYD",
  }));

  const locale = await getLocale();
  const t = (await getDictionary(locale)).invoices.form;

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1>
        <p className="text-sm text-muted-foreground">{t.subtitle}</p>
      </div>
      <OrderBuilder customers={customerData} products={productData} locale={locale} />
    </div>
  );
}
