// ---------------------------------------------------------------------------
// Audit action vocabulary — the SINGLE SOURCE OF TRUTH for what an audit row's
// `action` may say, in the same spirit as lib/rbac/permissions.ts.
//
// Shape: `<entity>.<verb>`, lowercase, dot-separated, verb last. `AuditAction`
// is a union of these keys, so `command({ audit: { action: … } })` cannot
// invent a name — a typo is a compile error rather than a row that no filter
// will ever match. Reports and the audit-log filters depend on this vocabulary
// being stable, so add to it; don't rename.
//
// Client-safe: no server-only imports. The audit columns and filter chips read
// the labels from here.
// ---------------------------------------------------------------------------

import type { Locale } from "@/lib/i18n/config";

type Label = Record<Locale, string>;

export const AUDIT_ACTIONS = {
  "report-view.create": { en: "Save view", ar: "حفظ عرض" },
  "report-view.delete": { en: "Delete view", ar: "حذف عرض" },

  "third-party.create": { en: "Create", ar: "إنشاء" },
  "third-party.update": { en: "Edit", ar: "تعديل" },
  "third-party.archive": { en: "Archive", ar: "أرشفة" },
  "third-party.restore": { en: "Restore", ar: "استعادة" },

  "product.create": { en: "Create", ar: "إنشاء" },
  "product.update": { en: "Edit", ar: "تعديل" },
  "product.archive": { en: "Archive", ar: "أرشفة" },
  "product.restore": { en: "Restore", ar: "استعادة" },
  // One row per reprice ACTION, not per product: applying a shipment's prices
  // is a single decision covering many parts, and a hundred audit rows would
  // bury the fact that it was one press of one button. The products and their
  // before/after prices ride in the row's meta.
  "product.reprice": { en: "Reprice", ar: "تسعير" },
  // One row per IMPORT, for the same reason as reprice above: a spreadsheet of
  // eight hundred parts is one decision by one person, and eight hundred audit
  // rows would bury every other thing that happened that day. The file name and
  // the counts ride in the row's meta.
  "product.import": { en: "Import", ar: "استيراد" },

  "product-category.create": { en: "Create", ar: "إنشاء" },
  "product-category.update": { en: "Edit", ar: "تعديل" },
  "product-category.delete": { en: "Delete", ar: "حذف" },

  "manufacturer.create": { en: "Create", ar: "إنشاء" },
  "manufacturer.update": { en: "Edit", ar: "تعديل" },
  "manufacturer.delete": { en: "Delete", ar: "حذف" },

  "warehouse.create": { en: "Create", ar: "إنشاء" },
  "warehouse.update": { en: "Edit", ar: "تعديل" },
  "warehouse.archive": { en: "Archive", ar: "أرشفة" },

  "stock.receive": { en: "Receive", ar: "استلام" },
  "stock.adjust": { en: "Adjust", ar: "تسوية" },
  "stock.transfer": { en: "Transfer", ar: "تحويل" },

  "bank-account.create": { en: "Create", ar: "إنشاء" },
  "bank-account.update": { en: "Edit", ar: "تعديل" },
  "bank-account.archive": { en: "Archive", ar: "أرشفة" },

  "transfer.create": { en: "Create", ar: "إنشاء" },

  "expense.create": { en: "Create", ar: "إنشاء" },
  "expense.pay": { en: "Pay", ar: "دفع" },

  "salary.pay": { en: "Pay salary", ar: "دفع راتب" },
  "salary.advance": { en: "Advance", ar: "سلفة" },
  "salary.advance-repay": { en: "Advance repayment", ar: "سداد سلفة" },
  "salary.payslip.create": { en: "Create payslip", ar: "إنشاء قسيمة" },

  "loan.create": { en: "Create", ar: "إنشاء" },
  "loan.repay": { en: "Repay", ar: "سداد" },

  "order.create": { en: "Create", ar: "إنشاء" },
  "order.update": { en: "Edit", ar: "تعديل" },
  "order.confirm": { en: "Confirm", ar: "تأكيد" },
  "order.cancel": { en: "Cancel", ar: "إلغاء" },
  "order.delete": { en: "Delete", ar: "حذف" },

  "invoice.create": { en: "Create", ar: "إنشاء" },
  "invoice.update": { en: "Edit", ar: "تعديل" },
  "invoice.validate": { en: "Validate", ar: "اعتماد" },
  "invoice.delete": { en: "Delete", ar: "حذف" },
  "invoice.credit-note.create": { en: "Create credit note", ar: "إنشاء إشعار دائن" },

  "delivery.create": { en: "Create", ar: "إنشاء" },

  "payment.register": { en: "Register", ar: "تسجيل" },
  "payment.refund": { en: "Refund", ar: "استرداد" },

  "role.create": { en: "Create", ar: "إنشاء" },
  "role.update": { en: "Edit", ar: "تعديل" },
  "role.delete": { en: "Delete", ar: "حذف" },

  "user.create": { en: "Create", ar: "إنشاء" },
  "user.update": { en: "Edit", ar: "تعديل" },
  "user.disable": { en: "Disable", ar: "تعطيل" },
  "user.enable": { en: "Enable", ar: "تفعيل" },
  "user.role.assign": { en: "Assign roles", ar: "إسناد الأدوار" },
  // Only the ADMIN path lands here. A user changing their own picture is not
  // audited — see modules/profile/profile-service.ts.
  "user.avatar.update": { en: "Change profile picture", ar: "تغيير الصورة الشخصية" },

  "exchange-rate.record": { en: "Record exchange rate", ar: "تسجيل سعر صرف" },
  "exchange-rate.daily": { en: "Enter today's rates", ar: "إدخال أسعار اليوم" },
  "exchange-rate.correct": { en: "Correct exchange rate", ar: "تصحيح سعر صرف" },

  // The file itself is never in `before`/`after` — the row records who attached
  // what to which record, and `meta` carries the name, size and sniffed type.
  // A deletion is the one that matters: an expense whose receipt quietly
  // disappeared is exactly the thing an owner wants to be able to ask about.
  "attachment.upload": { en: "Attach file", ar: "إرفاق ملف" },
  "attachment.delete": { en: "Delete file", ar: "حذف ملف" },
  "attachment.set-primary": { en: "Set main photo", ar: "تعيين الصورة الرئيسية" },

  "organization.update": { en: "Edit company profile", ar: "تعديل بيانات الشركة" },
  "organization.branding.update": { en: "Edit logo and stamp", ar: "تعديل الشعار والختم" },
  "setup.complete": { en: "Set up the company", ar: "إعداد الشركة" },
  "settings.update": { en: "Edit settings", ar: "تعديل الإعدادات" },
  "sequence.update": { en: "Edit numbering", ar: "تعديل الترقيم" },

  "profile.update": { en: "Edit profile", ar: "تعديل الملف الشخصي" },
  "profile.password.change": { en: "Change password", ar: "تغيير كلمة المرور" },

  "auth.login": { en: "Sign in", ar: "تسجيل الدخول" },
  "auth.login.failed": { en: "Failed sign-in", ar: "محاولة دخول فاشلة" },
  "auth.logout": { en: "Sign out", ar: "تسجيل الخروج" },
  "auth.password.reset.request": { en: "Password reset requested", ar: "طلب استعادة كلمة المرور" },
  "auth.password.reset": { en: "Password reset", ar: "استعادة كلمة المرور" },
  "auth.session.revoke": { en: "Session revoked", ar: "إلغاء جلسة" },

  // "Back up now" and a download. The download is the one that matters: a dump
  // is the whole company's books leaving the server, and who took one is
  // exactly what an owner will ask later. Scheduled runs are not audited — they
  // have no actor, and Settings → Backups already shows every one of them.
  "backup.request": { en: "Back up now", ar: "نسخ احتياطي الآن" },
  "backup.download": { en: "Download backup", ar: "تنزيل نسخة احتياطية" },

  "ledger-account.create": { en: "Create", ar: "إنشاء" },
  "ledger-account.update": { en: "Edit", ar: "تعديل" },
  "journal-entry.create": { en: "Post", ar: "ترحيل" },
  "journal-entry.reverse": { en: "Reverse", ar: "عكس" },
  "accounting-period.close": { en: "Close month", ar: "إغلاق الشهر" },
  "accounting-period.reopen": { en: "Reopen month", ar: "إعادة فتح الشهر" },

  "export.run": { en: "Export", ar: "تصدير" },
  "import.run": { en: "Import", ar: "استيراد" },
} as const satisfies Record<string, Label>;

export type AuditAction = keyof typeof AUDIT_ACTIONS;

export const AUDIT_ACTION_KEYS = Object.keys(AUDIT_ACTIONS) as AuditAction[];

/** The module an action belongs to — its first dot segment. Groups the filter. */
export function auditActionModule(action: string): string {
  return action.split(".")[0];
}

// Module headings for the filter chips and list column. Keyed by the prefix
// `auditActionModule` returns; an unknown prefix falls back to the raw key, so
// a new action shows up readably even before it gets a label here.
export const AUDIT_MODULE_LABELS: Record<string, Label> = {
  "third-party": { en: "Third party", ar: "طرف" },
  product: { en: "Product", ar: "منتج" },
  "product-category": { en: "Product category", ar: "فئة منتجات" },
  manufacturer: { en: "Manufacturer", ar: "الشركة الصانعة" },
  warehouse: { en: "Warehouse", ar: "مستودع" },
  stock: { en: "Stock", ar: "المخزون" },
  "bank-account": { en: "Bank account", ar: "حساب" },
  transfer: { en: "Transfer", ar: "تحويل" },
  expense: { en: "Expense", ar: "مصروف" },
  salary: { en: "Payroll", ar: "الرواتب" },
  loan: { en: "Loan", ar: "قرض" },
  order: { en: "Order", ar: "طلب" },
  invoice: { en: "Invoice", ar: "فاتورة" },
  delivery: { en: "Delivery", ar: "تسليم" },
  payment: { en: "Payment", ar: "دفعة" },
  role: { en: "Role", ar: "دور" },
  user: { en: "User", ar: "مستخدم" },
  "exchange-rate": { en: "Exchange rate", ar: "سعر الصرف" },
  attachment: { en: "Attachment", ar: "مرفق" },
  organization: { en: "Company", ar: "الشركة" },
  settings: { en: "Settings", ar: "الإعدادات" },
  sequence: { en: "Document numbering", ar: "ترقيم المستندات" },
  profile: { en: "Profile", ar: "الملف الشخصي" },
  auth: { en: "Authentication", ar: "الدخول" },
  backup: { en: "Backup", ar: "نسخة احتياطية" },
  "ledger-account": { en: "Ledger account", ar: "حساب دفتري" },
  "journal-entry": { en: "Journal entry", ar: "قيد يومية" },
  "accounting-period": { en: "Accounting period", ar: "فترة محاسبية" },
  export: { en: "Export", ar: "تصدير" },
  import: { en: "Import", ar: "استيراد" },
};

/** "Third party · Edit" — the label a filter chip and the list column show. */
export function auditActionLabel(action: string, locale: Locale): string {
  const own = (AUDIT_ACTIONS as Record<string, Label | undefined>)[action];
  const moduleKey = auditActionModule(action);
  const moduleLabel = AUDIT_MODULE_LABELS[moduleKey]?.[locale] ?? moduleKey;
  return own ? `${moduleLabel} · ${own[locale]}` : action;
}
