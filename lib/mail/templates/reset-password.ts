import type { Locale } from "@/lib/i18n/config";
import { shell } from "../html";
import type { RenderedMail } from "../render";

// ---------------------------------------------------------------------------
// The password-reset email (spec §7.1).
//
// Copy lives here rather than in lib/i18n/dictionaries: those are shipped to the
// browser, and email copy is never rendered by the client. Both locales sit side
// by side in one file so a change to one is visibly a change to the other —
// the same guarantee `Dictionary = typeof en` gives the UI strings.
// ---------------------------------------------------------------------------

export type ResetPasswordData = {
  /** The Better Auth callback URL. Carries the single-use token. */
  url: string;
  userName: string;
  orgName: string;
  expiresInMinutes: number;
};

const COPY = {
  en: {
    subject: (org: string) => `Reset your ${org} password`,
    title: "Reset your password",
    greeting: (name: string) => `Hello ${name},`,
    intro: (org: string) =>
      `We received a request to reset the password for your ${org} account. Choose a new one using the button below.`,
    button: "Set a new password",
    fallback: "If the button doesn't work, copy this link into your browser:",
    expiry: (minutes: number) => `This link expires in ${minutes} minutes and can be used once.`,
    ignore:
      "If you didn't request this, you can ignore this email — your password stays as it is.",
    footer: (org: string) => `${org} — sent automatically, please don't reply.`,
  },
  ar: {
    subject: (org: string) => `إعادة تعيين كلمة المرور في ${org}`,
    title: "إعادة تعيين كلمة المرور",
    greeting: (name: string) => `مرحبًا ${name}،`,
    intro: (org: string) =>
      `وصلنا طلب لإعادة تعيين كلمة المرور لحسابك في ${org}. اختر كلمة مرور جديدة عبر الزر أدناه.`,
    button: "تعيين كلمة مرور جديدة",
    fallback: "إذا لم يعمل الزر، انسخ هذا الرابط إلى المتصفح:",
    expiry: (minutes: number) =>
      `تنتهي صلاحية هذا الرابط خلال ${minutes} دقيقة ويمكن استخدامه مرة واحدة فقط.`,
    ignore: "إذا لم تطلب ذلك، تجاهل هذه الرسالة — ستبقى كلمة المرور كما هي.",
    footer: (org: string) => `${org} — رسالة تلقائية، الرجاء عدم الرد عليها.`,
  },
} as const;

export function renderResetPassword(locale: Locale, data: ResetPasswordData): RenderedMail {
  const t = COPY[locale];

  const { html, text } = shell(locale, {
    title: t.title,
    blocks: [
      { kind: "text", value: t.greeting(data.userName) },
      { kind: "text", value: t.intro(data.orgName) },
      { kind: "button", label: t.button, url: data.url },
      { kind: "text", value: t.fallback },
      { kind: "url", value: data.url },
      { kind: "note", value: t.expiry(data.expiresInMinutes) },
      { kind: "note", value: t.ignore },
    ],
    footer: t.footer(data.orgName),
  });

  return { subject: t.subject(data.orgName), html, text };
}
