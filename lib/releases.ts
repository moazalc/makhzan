import type { LocalizedLabel } from "@/lib/navigation";
import type { PermissionKey } from "@/lib/rbac/permissions";

// ---------------------------------------------------------------------------
// What's new — the list of updates, kept in the code on purpose.
//
// An entry ships in the same deploy as the feature it describes, so the app
// can never announce something that is not live yet, and nobody has to keep a
// second copy in a table. Add the entry in the same change as the feature.
//
// NEWEST FIRST. An entry's `id` is permanent: it is what `User.lastSeenReleaseId`
// stores, so renaming one makes everybody see it again.
// ---------------------------------------------------------------------------

export type ReleaseItemKind = "new" | "improved" | "fixed";

export type ReleaseItem = {
  kind: ReleaseItemKind;
  text: LocalizedLabel;
  /** The page it is about, for an "Open" link. */
  href?: string;
  /** Hidden from anyone without it — the counter does not read about payroll. */
  permission?: PermissionKey;
};

export type Release = {
  id: string;
  /** Shown as "v1.0.1". Matches package.json for the newest entry (a test checks). */
  version: string;
  /** yyyy-mm-dd, the day it went live. */
  date: string;
  title: LocalizedLabel;
  items: ReleaseItem[];
};

export const RELEASES: Release[] = [
  {
    id: "2026-12-30-daily-rates",
    version: "1.0.9",
    date: "2026-12-30",
    title: { en: "Today's rates, and receipts in dinars", ar: "أسعار اليوم، والإيصال بالدينار" },
    items: [
      {
        kind: "new",
        text: {
          en: "Each day the app asks for the cash and bank rates again. The last ones are already filled in, so an unchanged day is one press.",
          ar: "عاد التطبيق يسأل كل يوم عن سعر الكاش وسعر المصرف. آخر الأسعار معبّأة مسبقًا، فاليوم الذي لم يتغيّر فيه شيء يكفيه ضغطة واحدة.",
        },
        permission: "settings:manage",
      },
      {
        kind: "new",
        text: {
          en: "A sale paid in dinars can be printed in dinars or dollars: choose the currency on the print screen.",
          ar: "البيع المدفوع بالدينار يُطبع بالدينار أو بالدولار: اختر العملة من شاشة الطباعة.",
        },
        permission: "invoices:read",
      },
      {
        kind: "improved",
        text: {
          en: "Counter sale has two buttons: Sell opens the invoice, Sell & print opens the receipt.",
          ar: "البيع النقدي صار بزرّين: «بيع» يفتح الفاتورة، و«بيع وطباعة» يفتح الإيصال.",
        },
        href: "/invoices/counter",
        permission: "invoices:create",
      },
      {
        kind: "fixed",
        text: {
          en: "Arabic names on a printed document are joined correctly when the app is in English, and part numbers read the same way everywhere.",
          ar: "الأسماء العربية في المستندات المطبوعة تظهر متصلة الحروف حتى والتطبيق بالإنجليزية، وأرقام القطع تُقرأ بالاتجاه نفسه في كل مكان.",
        },
      },
    ],
  },
  {
    id: "2026-12-29-one-screen",
    version: "1.0.8",
    date: "2026-12-29",
    title: { en: "One screen for selling and buying", ar: "شاشة واحدة للبيع والشراء" },
    items: [
      {
        kind: "new",
        text: {
          en: "Counter sale, sales orders and purchase orders now use the same screen, with the cash and bank rates always in view.",
          ar: "البيع النقدي وطلبات البيع وأوامر الشراء صارت بشاشة واحدة، وسعر الكاش وسعر المصرف ظاهران دائمًا.",
        },
        href: "/invoices/counter",
        permission: "invoices:read",
      },
      {
        kind: "improved",
        text: {
          en: "Tap + once to add a part. Type a quantity first only if you need more than one.",
          ar: "اضغط + مرة واحدة لإضافة قطعة. أدخل الكمية أولًا فقط إذا احتجت أكثر من واحدة.",
        },
        permission: "invoices:read",
      },
      {
        kind: "improved",
        text: {
          en: "Paying an invoice, an expense, a salary, an advance or a loan now uses the same form, and the save button stays in reach on a phone.",
          ar: "دفع فاتورة أو مصروف أو راتب أو سلفة أو قرض صار بنموذج واحد، وزر الحفظ يبقى ظاهرًا على الهاتف.",
        },
        permission: "banking:read",
      },
      {
        kind: "fixed",
        text: {
          en: "Pressing a button twice no longer records a payment or an invoice twice, and the page updates right after each action.",
          ar: "الضغط على الزر مرتين لم يعد يسجّل الدفعة أو الفاتورة مرتين، والصفحة تتحدّث مباشرة بعد كل عملية.",
        },
      },
      {
        kind: "fixed",
        text: {
          en: "A supplier invoice now shows as settled after a return, when nothing is left to pay.",
          ar: "فاتورة المورد تظهر مسدّدة بعد المرتجع عندما لا يبقى شيء للدفع.",
        },
        permission: "invoices:read",
      },
      {
        kind: "fixed",
        text: {
          en: "The trial balance can now be printed.",
          ar: "يمكن الآن طباعة ميزان المراجعة.",
        },
        href: "/books/trial-balance",
        permission: "books:read",
      },
    ],
  },
  {
    id: "2026-12-29-two-rates",
    version: "1.0.7",
    date: "2026-12-29",
    title: { en: "Cash and bank rates", ar: "سعر الكاش وسعر المصرف" },
    items: [
      {
        kind: "new",
        text: {
          en: "The cash rate and the bank rate are back. Every rate box shows both: tap one, or type your own. Each payment remembers which one it used.",
          ar: "عاد سعر الكاش وسعر المصرف. كل خانة سعر تعرض الاثنين: اختر أحدهما أو اكتب سعرك. وكل دفعة تحفظ السعر الذي استُخدم فيها.",
        },
        href: "/settings/exchange-rates",
        permission: "settings:read",
      },
      {
        kind: "improved",
        text: {
          en: "Purchases and what you owe suppliers are saved in your main currency. You can still enter a rate and see the amount in dinars.",
          ar: "المشتريات وما عليك للموردين تُحفظ بعملتك الرئيسية. وما زال بإمكانك إدخال سعر ورؤية المبلغ بالدينار.",
        },
        href: "/invoices/purchases/orders",
        permission: "invoices:read",
      },
      {
        kind: "new",
        text: {
          en: "A customer paid more than the invoice? Tick the box and the extra stays as credit on their account.",
          ar: "دفع الزبون أكثر من قيمة الفاتورة؟ فعّل الخيار ويبقى الزائد رصيدًا له في حسابه.",
        },
        permission: "banking:read",
      },
      {
        kind: "improved",
        text: {
          en: "Exchange gain or loss now shows before you save an exchange, on the exchange itself and on the dashboard.",
          ar: "ربح أو خسارة الصرف يظهر الآن قبل حفظ عملية الصرف، وفي صفحة العملية نفسها، وفي لوحة التحكم.",
        },
        permission: "banking:read",
      },
      {
        kind: "fixed",
        text: {
          en: "Setting off what a customer owes you against what you owe them now closes the invoices it covers.",
          ar: "المقاصة بين ما لك على الزبون وما له عليك تُقفل الآن الفواتير التي تغطيها.",
        },
        permission: "banking:read",
      },
      {
        kind: "fixed",
        text: {
          en: "An account that has been used keeps its currency, and one that still holds money cannot be archived.",
          ar: "الحساب الذي سُجّلت عليه حركات يحتفظ بعملته، والحساب الذي ما زال فيه رصيد لا يمكن أرشفته.",
        },
        href: "/banking",
        permission: "banking:read",
      },
      {
        kind: "fixed",
        text: {
          en: "A sale made just after midnight now gets the right date, and an invoice printed after a return shows what is really left to pay.",
          ar: "البيع بعد منتصف الليل مباشرة يأخذ الآن التاريخ الصحيح، والفاتورة المطبوعة بعد المرتجع تعرض المتبقي الفعلي.",
        },
        permission: "invoices:read",
      },
    ],
  },
  {
    id: "2026-12-29-main-currency",
    version: "1.0.6",
    date: "2026-12-29",
    title: { en: "One main currency", ar: "عملة رئيسية واحدة" },
    items: [
      {
        kind: "improved",
        text: {
          en: "Every cost, price, profit, total and report is now in your company's main currency. Other currencies show only where that money really moved: an account, a payment, an expense, a salary or an old debt.",
          ar: "كل تكلفة وسعر وربح وإجمالي وتقرير أصبح بالعملة الرئيسية لشركتك. تظهر العملات الأخرى فقط حيث تحركت فعلًا: في حساب أو دفعة أو مصروف أو راتب أو دين قديم.",
        },
        href: "/",
        permission: "invoices:read",
      },
      {
        kind: "improved",
        text: {
          en: "At the counter the price stays in the main currency. If the customer pays in another one, choose it, check the rate, and the screen shows the amount to collect.",
          ar: "في البيع المباشر يبقى السعر بالعملة الرئيسية. إذا دفع الزبون بعملة أخرى فاخترها وراجع السعر، وستعرض الشاشة المبلغ المطلوب تحصيله.",
        },
        href: "/invoices/counter",
        permission: "invoices:create",
      },
      {
        kind: "new",
        text: {
          en: "Exchange gain or loss is worked out for you when money in another currency is exchanged or spent.",
          ar: "يُحسب ربح أو خسارة الصرف تلقائيًا عند تحويل أو صرف مبلغ بعملة أخرى.",
        },
        permission: "banking:read",
      },
      {
        kind: "improved",
        text: {
          en: "Products still priced in another currency need a new price. Open Pricing to see them.",
          ar: "الأصناف التي ما زالت مسعّرة بعملة أخرى تحتاج إلى سعر جديد. افتح التسعير لعرضها.",
        },
        href: "/products/pricing",
        permission: "products:update",
      },
      {
        kind: "new",
        text: {
          en: "Choose the other currencies you use in Preferences. Euro, pound, riyal, lira and yuan are now available.",
          ar: "اختر العملات الأخرى التي تستخدمها من التفضيلات. اليورو والجنيه والريال والليرة واليوان متاحة الآن.",
        },
        href: "/settings/preferences",
        permission: "settings:read",
      },
    ],
  },
  {
    id: "2026-10-27-rates",
    version: "1.0.5",
    date: "2026-10-27",
    title: { en: "Exchange rates through the day", ar: "أسعار الصرف خلال اليوم" },
    items: [
      {
        kind: "improved",
        text: {
          en: "You can now enter a new rate any time, as many times a day as it changes. A new document takes the rate in force at that moment.",
          ar: "يمكنك الآن إدخال سعر جديد في أي وقت، وكلما تغيّر خلال اليوم. المستند الجديد يأخذ السعر الساري في تلك اللحظة.",
        },
        href: "/settings/exchange-rates",
        permission: "settings:read",
      },
      {
        kind: "new",
        text: {
          en: "Typed a rate wrong? “Correct” next to it shows every document that used it and fixes them: drafts move to the right rate, and posted sales get their dollar rate fixed. Posted dollar invoices stay as issued.",
          ar: "أدخلت سعرًا خطأ؟ زر «تصحيح» بجانبه يعرض كل مستند استخدمه ويصححها: المسودات تنتقل إلى السعر الصحيح، والمبيعات المرحّلة يُصحَّح سعر دولارها. فواتير الدولار المرحّلة تبقى كما صدرت.",
        },
        href: "/settings/exchange-rates",
        permission: "settings:manage",
      },
      {
        kind: "improved",
        text: {
          en: "Every sale and purchase now remembers what a dollar was worth when it was made, dinar sales included. This is the groundwork for seeing profit in dollars.",
          ar: "كل عملية بيع وشراء تحفظ الآن قيمة الدولار وقت إنشائها، بما فيها المبيعات بالدينار. هذا هو الأساس لعرض الأرباح بالدولار.",
        },
        permission: "invoices:read",
      },
    ],
  },
  {
    id: "2026-10-25-statements",
    version: "1.0.4",
    date: "2026-10-25",
    title: { en: "One-table statements", ar: "كشف الحساب في جدول واحد" },
    items: [
      {
        kind: "improved",
        text: {
          en: "A statement is now one table per currency, with Debit and Credit columns and one balance that says who owes whom — for example “12,806 you owe”. An advance you paid a supplier and their bills now sit in the same table. To go back to separate “owes you” and “you owe” tables, change “Statement layout” in Settings → Preferences.",
          ar: "أصبح كشف الحساب جدولًا واحدًا لكل عملة، بعمودي مدين ودائن ورصيد واحد يوضح لمن المبلغ — مثل «12,806 علينا». الدفعة المقدمة لمورد وفواتيره تظهر الآن في الجدول نفسه. للعودة إلى جدولين منفصلين «مستحق لنا» و«مستحق علينا» غيّر «شكل كشف الحساب» من الإعدادات ← التفضيلات.",
        },
        permission: "banking:read",
      },
      {
        kind: "new",
        text: {
          en: "“Show notes” in the statement's View menu shows the note typed on each payment or document under its line, on screen and on the printout.",
          ar: "خيار «إظهار الملاحظات» في قائمة العرض بكشف الحساب يُظهر الملاحظة المكتوبة على كل دفعة أو مستند تحت سطره، على الشاشة وفي الطباعة.",
        },
        permission: "banking:read",
      },
      {
        kind: "new",
        text: {
          en: "Receive a payment that isn't for an invoice, even when the customer has open invoices: tick the box and it is kept as credit on their account. The same works for an advance paid to a supplier.",
          ar: "استلم دفعة غير مرتبطة بفاتورة حتى لو كانت على الزبون فواتير مفتوحة: فعّل الخيار وتُحفظ رصيدًا دائنًا في حسابه. ويعمل الأمر نفسه مع الدفعة المقدمة للمورد.",
        },
        permission: "banking:manual-entry",
      },
    ],
  },
  {
    id: "2026-10-22-transfer-printing",
    version: "1.0.3",
    date: "2026-10-22",
    title: { en: "Late discounts and printed transfers", ar: "الخصم اللاحق وطباعة التحويلات" },
    items: [
      {
        kind: "new",
        text: {
          en: "Give a discount after an invoice is issued. When a customer pays, tick “The rest is a discount” (on the invoice, or per invoice on the Receive payment screen), or use “Give discount” on the invoice page. It comes off what they owe, shows on their statement, lowers that invoice's profit, and can be undone.",
          ar: "أعطِ خصمًا بعد إصدار الفاتورة. عند تسجيل الدفعة اختر «الباقي خصم» (في الفاتورة، أو لكل فاتورة في شاشة استلام دفعة)، أو استخدم «إعطاء خصم» في صفحة الفاتورة. يُخصم مما على الزبون، ويظهر في كشف حسابه، ويُنقص ربح تلك الفاتورة، ويمكن التراجع عنه.",
        },
        href: "/invoices",
        permission: "invoices:discount",
      },
      {
        kind: "new",
        text: {
          en: "Stock transfers print now. Click a transfer's number (T0001) in a warehouse's movements to open its transfer note: both warehouses, the products, the total quantity, and lines for whoever hands the goods over and whoever receives them.",
          ar: "أصبحت التحويلات المخزنية تُطبع. اضغط رقم التحويل (T0001) في حركات المخزن لفتح إذن التحويل: المخزنان، والمنتجات، وإجمالي الكمية، وخانتا توقيع للمُسلِّم والمستلم.",
        },
        href: "/products/warehouses/movements",
        permission: "stock:read",
      },
      {
        kind: "fixed",
        text: {
          en: "Part numbers such as 4-02-DT-0062-N print in their real order on Arabic documents.",
          ar: "أرقام القطع مثل 4-02-DT-0062-N تُطبع بترتيبها الصحيح في المستندات العربية.",
        },
      },
    ],
  },
  {
    id: "2026-10-21-reports-and-payments",
    version: "1.0.2",
    date: "2026-10-21",
    title: {
      en: "Clearer reports, bank references, and faster orders",
      ar: "تقارير أوضح، مراجع المصرف، وطلبات أسرع",
    },
    items: [
      {
        kind: "improved",
        text: {
          en: "Printing is new. Every Print button opens a print screen with the real PDF beside it: pick the columns, A4 or A5, Arabic or English, and whether prices, notes, the signature, the terms or a “Copy” stamp print. The pages come out the same in every browser, numbered, with the table header on each page. Your choices are remembered.",
          ar: "الطباعة جديدة. كل زر طباعة يفتح شاشة طباعة وبجانبها ملف PDF الفعلي: اختر الأعمدة، وA4 أو A5، والعربية أو الإنجليزية، وهل تُطبع الأسعار والملاحظات والتوقيع والشروط وختم «نسخة». تخرج الصفحات نفسها في كل متصفح، مرقّمة، ورأس الجدول في كل صفحة. ويتذكّر البرنامج اختياراتك.",
        },
      },
      {
        kind: "new",
        text: {
          en: "Settings → Preferences has a page footer line for every printed page, beside the terms printed at the end of invoices, orders and delivery notes.",
          ar: "في الإعدادات ← التفضيلات سطر تذييل يُطبع أسفل كل صفحة، إلى جانب الشروط التي تُطبع في نهاية الفواتير والطلبيات وأذونات التسليم.",
        },
        href: "/settings/preferences",
        permission: "settings:read",
      },
      {
        kind: "improved",
        text: {
          en: "Returns are one screen now: pick the quantities, choose what happens to the money, confirm. The goods go back to stock by default, and the screen shows exactly how much comes off what's owed and how much goes back in cash.",
          ar: "المرتجع أصبح شاشة واحدة: اختر الكميات، وحدد ما يحصل بالمال، ثم أكّد. تعود البضاعة إلى المخزن تلقائيًا، وتُظهر الشاشة بالضبط كم يُخصم من المستحق وكم يُعاد نقدًا.",
        },
        href: "/invoices/credit-notes",
        permission: "invoices:create",
      },
      {
        kind: "new",
        text: {
          en: "Each invoice lists its returns, with whether the money was refunded or kept as credit, and you can refund from there.",
          ar: "كل فاتورة تعرض مرتجعاتها، وهل أُعيد المال أو بقي رصيدًا، ويمكنك الاسترداد من هناك.",
        },
        permission: "invoices:read",
      },
      {
        kind: "new",
        text: {
          en: "Sales & margin opens on each invoice with its own profit. Returns show as their own rows.",
          ar: "تقرير المبيعات والهامش يبدأ بكل فاتورة وربحها. المرتجعات تظهر كصفوف مستقلة.",
        },
        href: "/reports/sales-margin",
        permission: "reports:sales",
      },
      {
        kind: "new",
        text: {
          en: "Reports have a new layout: period menu, figures first, tabs (Invoices, Customers, Products, Brands, Over time) and a full table with search, filters, columns and export.",
          ar: "للتقارير شكل جديد: قائمة للفترة، الأرقام أولًا، تبويبات (الفواتير، العملاء، الأصناف، الشركات، عبر الزمن) وجدول كامل بالبحث والفلاتر والأعمدة والتصدير.",
        },
        href: "/reports/sales-margin",
        permission: "reports:sales",
      },
      {
        kind: "new",
        text: {
          en: "Filter sales & margin by customer, product, brand, car, payment status, or counter sales only.",
          ar: "فلترة المبيعات والهامش حسب العميل أو الصنف أو الشركة أو السيارة أو حالة الدفع أو مبيعات الكاونتر فقط.",
        },
        href: "/reports/sales-margin",
        permission: "reports:sales",
      },
      {
        kind: "new",
        text: {
          en: "Report periods now include today, yesterday, this week, last week and last 7 days. Choose the first day of the week in Settings (Sunday by default).",
          ar: "فترات التقارير تشمل الآن اليوم، أمس، هذا الأسبوع، الأسبوع الماضي، آخر 7 أيام. اختر أول يوم في الأسبوع من الإعدادات (الأحد افتراضيًا).",
        },
        href: "/reports/sales-margin",
        permission: "reports:sales",
      },
      {
        kind: "new",
        text: {
          en: "Every payment form has a Bank ref / SWIFT field and a place for the bank slip. The bank account page shows a paperclip to open it.",
          ar: "كل نموذج دفع فيه حقل مرجع المصرف / SWIFT ومكان لإيصال المصرف. صفحة الحساب المصرفي تُظهر مشبكًا لفتحه.",
        },
        href: "/banking",
        permission: "banking:read",
      },
      {
        kind: "new",
        text: {
          en: "Invoices have a fourth card that opens the payment voucher in one click.",
          ar: "للفاتورة بطاقة رابعة تفتح سند الدفع بنقرة واحدة.",
        },
        href: "/invoices",
        permission: "invoices:read",
      },
      {
        kind: "new",
        text: {
          en: "New orders and counter sales show the potential profit and margin under the total, and so does the order page.",
          ar: "الطلبات الجديدة والبيع النقدي تعرض الربح المتوقع والهامش تحت الإجمالي، وكذلك صفحة الطلب.",
        },
        href: "/invoices/orders/new",
        permission: "invoices:create",
      },
      {
        kind: "new",
        text: {
          en: "Customers and vendors are picked by typing their code or name, on orders, payments, settlements and loans.",
          ar: "اختيار العميل أو المورد بكتابة رمزه أو اسمه، في الطلبات والدفعات والتسويات والقروض.",
        },
        href: "/invoices/orders/new",
        permission: "invoices:create",
      },
      {
        kind: "new",
        text: {
          en: "Tables: show or hide columns, export only what you see, and a totals row. Long filter lists have a search box.",
          ar: "الجداول: إظهار وإخفاء الأعمدة، تصدير ما تراه فقط، وصف للإجماليات. قوائم الفلاتر الطويلة فيها خانة بحث.",
        },
        href: "/invoices",
        permission: "invoices:read",
      },
      {
        kind: "new",
        text: {
          en: "Invoices list: a \"Paid to\" column with voucher buttons, filters by account and returns, and a counter-sales button.",
          ar: "قائمة الفواتير: عمود \"دُفع إلى\" مع أزرار السندات، فلاتر حسب الحساب والمرتجعات، وزر لمبيعات الكاونتر.",
        },
        href: "/invoices",
        permission: "invoices:read",
      },
      {
        kind: "new",
        text: {
          en: "Invoice and order items show OEM and alternative numbers, with filters, sorting, totals and export.",
          ar: "بنود الفواتير والطلبات تعرض رقم OEM والرقم البديل، مع الفلاتر والترتيب والإجماليات والتصدير.",
        },
        href: "/invoices",
        permission: "invoices:read",
      },
      {
        kind: "new",
        text: {
          en: "Products: filter and sort by available stock.",
          ar: "الأصناف: فلترة وترتيب حسب الكمية المتاحة.",
        },
        href: "/products",
        permission: "products:read",
      },
      {
        kind: "new",
        text: {
          en: "Bank account page: filters and money in / out totals. Export follows the filters.",
          ar: "صفحة الحساب المصرفي: فلاتر وإجمالي الداخل والخارج. التصدير يتبع الفلاتر.",
        },
        href: "/banking",
        permission: "banking:read",
      },
      {
        kind: "improved",
        text: {
          en: "The new order page works on phones and smaller screens: no more sideways scrolling.",
          ar: "صفحة الطلب الجديد تعمل على الهاتف والشاشات الصغيرة بدون تمرير جانبي.",
        },
        href: "/invoices/orders/new",
        permission: "invoices:create",
      },
      {
        kind: "improved",
        text: {
          en: "Profit counts from the day the invoice is issued, even before it is paid, and returns take it back.",
          ar: "الربح يُحتسب من يوم إصدار الفاتورة حتى قبل الدفع، والمرتجعات تخصمه.",
        },
        href: "/reports/sales-margin",
        permission: "reports:sales",
      },
      {
        kind: "fixed",
        text: {
          en: "Transfers: the from / to accounts no longer reset after an error.",
          ar: "التحويلات: حسابا \"من\" و\"إلى\" لم يعودا يُمسحان بعد الخطأ.",
        },
        href: "/banking/transfers",
        permission: "banking:read",
      },
      {
        kind: "fixed",
        text: {
          en: "The page of a party that is both customer and vendor no longer crashes.",
          ar: "صفحة الجهة التي هي عميل ومورد معًا لم تعد تتعطل.",
        },
        href: "/third-parties",
        permission: "third-parties:read",
      },
      {
        kind: "fixed",
        text: {
          en: "Payment screens showed USD payments in LYD.",
          ar: "شاشات الدفع كانت تعرض دفعات الدولار بالدينار.",
        },
        permission: "invoices:read",
      },
      {
        kind: "fixed",
        text: {
          en: "Some products showed \"1\" as their Arabic name.",
          ar: "بعض الأصناف كانت تظهر باسم عربي \"1\".",
        },
        href: "/products",
        permission: "products:read",
      },
      {
        kind: "fixed",
        text: {
          en: "Tall dialogs (like paying landed costs) no longer run off the screen.",
          ar: "النوافذ الطويلة (مثل دفع تكاليف الاستيراد) لم تعد تخرج عن الشاشة.",
        },
      },
      {
        kind: "fixed",
        text: {
          en: "Warehouse stock export now respects the Low / Out of stock button.",
          ar: "تصدير مخزون المخزن يحترم الآن زر \"منخفض / نافد\".",
        },
        href: "/products/warehouses",
        permission: "products:read",
      },
    ],
  },
  {
    id: "2026-09-22-redesign",
    version: "1.0.1",
    date: "2026-09-22",
    title: {
      en: "A clearer look for sales, purchases, banking and more",
      ar: "واجهة أوضح للمبيعات والمشتريات والحسابات وغيرها",
    },
    items: [
      {
        kind: "new",
        text: {
          en: "Invoices now have a due date, from the customer's payment terms or the default in Settings. Late invoices are marked in red.",
          ar: "للفواتير الآن تاريخ استحقاق، من مدة سداد العميل أو المدة الافتراضية في الإعدادات. الفواتير المتأخرة تظهر بالأحمر.",
        },
        href: "/invoices?view=late",
        permission: "invoices:read",
      },
      {
        kind: "new",
        text: {
          en: "Quick buttons above the invoice and order lists: drafts, unpaid, late, to invoice — with how many are in each.",
          ar: "أزرار سريعة فوق قوائم الفواتير والطلبات: المسودات، غير المدفوعة، المتأخرة، بانتظار الفوترة — مع عدد كل منها.",
        },
        href: "/invoices",
        permission: "invoices:read",
      },
      {
        kind: "new",
        text: {
          en: "Every order and invoice shows how far it has got: ordered, invoiced, delivered or received, paid.",
          ar: "كل طلب وفاتورة يبيّن إلى أين وصل: الطلب، الفاتورة، التسليم أو الاستلام، الدفع.",
        },
        href: "/invoices/orders",
        permission: "invoices:read",
      },
      {
        kind: "improved",
        text: {
          en: "Purchase orders show what has been received and what is still to come, and which are waiting for the vendor's bill.",
          ar: "أوامر الشراء تبيّن ما استُلم وما بقي، وأيها ينتظر فاتورة المورّد.",
        },
        href: "/invoices/purchases/orders",
        permission: "invoices:read",
      },
      {
        kind: "improved",
        text: {
          en: "The accounts page opens on the cash you hold in each currency, and what came in and went out this month.",
          ar: "صفحة الحسابات تبدأ بالنقد المتوفر بكل عملة، وما دخل وما خرج هذا الشهر.",
        },
        href: "/banking",
        permission: "banking:read",
      },
      {
        kind: "improved",
        text: {
          en: "Expenses show what was spent this month and what is still to pay.",
          ar: "المصروفات تبيّن ما صُرف هذا الشهر وما بقي للدفع.",
        },
        href: "/banking/expenses",
        permission: "expenses:manage",
      },
      {
        kind: "improved",
        text: {
          en: "The customers and vendors list shows each one's balance, late invoices and last invoice.",
          ar: "قائمة العملاء والموردين تبيّن رصيد كل منهم وفواتيره المتأخرة وآخر فاتورة.",
        },
        href: "/third-parties",
        permission: "third-parties:read",
      },
      {
        kind: "improved",
        text: {
          en: "New look for the dashboard, customer pages, product pages and warehouses.",
          ar: "شكل جديد للوحة الرئيسية وصفحات العملاء والأصناف والمخازن.",
        },
        href: "/",
      },
      {
        kind: "fixed",
        text: {
          en: "Pricing: \"Apply\" now changes only the rows you changed.",
          ar: "التسعير: زر \"تطبيق\" يغيّر الآن الصفوف التي عدّلتها فقط.",
        },
        href: "/products/pricing",
        permission: "products:update",
      },
    ],
  },
];

/** The entry's items this reader may see. */
export function visibleItems(release: Release, can: (key: PermissionKey) => boolean): ReleaseItem[] {
  return release.items.filter((item) => !item.permission || can(item.permission));
}

/** Every entry with at least one item for this reader, newest first. */
export function visibleReleases(can: (key: PermissionKey) => boolean, releases = RELEASES) {
  return releases
    .map((release) => ({ ...release, items: visibleItems(release, can) }))
    .filter((release) => release.items.length > 0);
}

/**
 * The entries this person has not seen yet, newest first.
 *
 * Everything newer than the last one they saw — but never anything from before
 * their account existed: someone who started today has nothing that "changed",
 * everything is new to them. An id that is no longer in the list (a removed
 * entry) counts as having seen nothing, bounded the same way.
 */
export function unseenReleases(
  user: { lastSeenReleaseId: string | null; createdAt: Date },
  can: (key: PermissionKey) => boolean,
  releases = RELEASES,
) {
  const seenAt = user.lastSeenReleaseId ? releases.findIndex((r) => r.id === user.lastSeenReleaseId) : -1;
  const newer = seenAt === -1 ? releases : releases.slice(0, seenAt);
  return visibleReleases(can, newer).filter(
    (release) => new Date(`${release.date}T00:00:00.000Z`) > user.createdAt,
  );
}
