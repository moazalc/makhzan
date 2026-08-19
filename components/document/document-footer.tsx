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
  const contact = [org?.email, org?.phone, org?.website].filter(Boolean);
  return (
    <footer className="mt-auto pt-6 text-center text-[8pt] text-neutral-500">
      {note && <div className="mb-1.5">{note}</div>}
      {contact.length > 0 && (
        // A hairline over the contact line, so the foot of the sheet reads as a
        // foot rather than as a paragraph that ran out of page. Only drawn when
        // there IS contact detail — a rule under nothing is a stray mark.
        <p className="mx-auto max-w-[120mm] border-t border-neutral-300 pt-1.5">
          {contact.map((item, index) => (
            <span key={index}>
              {index > 0 && <span className="mx-2 text-neutral-400">·</span>}
              <bdi>{item}</bdi>
            </span>
          ))}
        </p>
      )}
    </footer>
  );
}
