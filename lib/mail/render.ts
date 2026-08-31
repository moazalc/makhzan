import type { Locale } from "@/lib/i18n/config";
import { renderResetPassword, type ResetPasswordData } from "./templates/reset-password";

// ---------------------------------------------------------------------------
// The template registry (spec §7.1). One entry per template, keyed by name, with
// the data each one needs declared beside it — so `renderTemplate("reset-password", …)`
// type-checks its payload and an unknown name doesn't compile.
// ---------------------------------------------------------------------------

export type RenderedMail = { subject: string; html: string; text: string };

/** Every template's payload, keyed by template name. Add a template → add a line. */
export type TemplateData = {
  "reset-password": ResetPasswordData;
};

export type TemplateName = keyof TemplateData;

const TEMPLATES: { [N in TemplateName]: (locale: Locale, data: TemplateData[N]) => RenderedMail } = {
  "reset-password": renderResetPassword,
};

export function renderTemplate<N extends TemplateName>(
  name: N,
  locale: Locale,
  data: TemplateData[N],
): RenderedMail {
  return TEMPLATES[name](locale, data);
}
