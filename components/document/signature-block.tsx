import type { DocumentOrg } from "./document-sheet";

/**
 * The lines somebody signs, and the company stamp beside them.
 *
 * This is the block that turns a printout into evidence: a delivery note nobody
 * signed proves nothing, and in this market a document without the round stamp
 * (ختم) is routinely refused outright. `Organization.stampPath` (§6.3) is why
 * this component exists rather than three `<div className="border-b" />`s
 * inlined per document.
 *
 * The stamp is rendered at low contrast on purpose — it sits BESIDE the
 * signature lines, not over them, so it can never obscure a handwritten name.
 * A wet stamp on top of the printed one is still the norm; this one is for the
 * copies that are emailed rather than carried.
 *
 * `mt-16` is the gap that makes the lines usable with a pen. Do not shrink it
 * to tidy up the screen preview — the screen is not the artefact.
 */
export function SignatureBlock({
  org,
  labels,
  stampLabel,
  compact,
}: {
  org: DocumentOrg | null;
  /** One line per signatory. Two on a delivery note, one on a receipt. */
  labels: string[];
  /** Named caption under the stamp, e.g. "Authorised signature". */
  stampLabel?: string;
  /** Tighter spacing for A5, where a 16mm gap eats a third of the sheet. */
  compact?: boolean;
}) {
  return (
    <section className={`${compact ? "mt-8" : "mt-16"} flex items-end gap-12 break-inside-avoid`}>
      {labels.map((label, index) => (
        <div key={index} className="flex-1">
          <div className={compact ? "h-6 border-b border-black" : "h-8 border-b border-black"} />
          <p className="pt-1 text-[8pt] uppercase tracking-wider text-neutral-500">{label}</p>
        </div>
      ))}
      {org?.stampPath && (
        <div className="shrink-0 text-center">
          {/* eslint-disable-next-line @next/next/no-img-element -- private file behind an auth-checked route */}
          <img
            src={`/api/files/org/stamp?v=${encodeURIComponent(org.stampPath)}`}
            alt=""
            className={`${compact ? "h-[22mm]" : "h-[28mm]"} w-auto object-contain opacity-80`}
          />
          {stampLabel && (
            <p className="pt-1 text-[8pt] uppercase tracking-wider text-neutral-500">
              {stampLabel}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
