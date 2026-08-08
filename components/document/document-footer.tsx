import type { DocumentParty } from "./document-sheet";

/**
 * The foot of the sheet: how to reach whoever issued it, plus anything the
 * document wants to say for itself.
 *
 * `mt-auto` pins it to the bottom of the sheet rather than the bottom of the
 * content, so a half-page document still looks like a whole page.
 *
 * `AppSettings.invoiceFooter{Ar,En}` terms belong here (spec §6.2) once a
 * document other than the invoice needs them; today the invoice renders its own
 * and nothing would consume a second copy.
 */
export function DocumentFooter({
  org,
  note,
}: {
  org: Partial<DocumentParty> | null;
  note?: React.ReactNode;
}) {
  const contact = [org?.email, org?.phone, org?.website].filter(Boolean).join("  ·  ");
  return (
    <footer className="mt-auto pt-8 text-center text-[8pt] text-neutral-500">
      {note && <div className="mb-2">{note}</div>}
      <p>{contact}</p>
    </footer>
  );
}
