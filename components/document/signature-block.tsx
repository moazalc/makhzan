import { getBrandingPaths } from "@/modules/organization/service";

/**
 * The signature lines at the foot of a document somebody has to sign — a
 * delivery note, a goods receipt, a payment receipt.
 *
 * The STAMP is why this stops being decorative. In this market a document
 * without the company stamp is not a document: a delivery note comes back
 * stamped or the customer says it never arrived. Printing the stamp beside the
 * issuer's line means the paper leaves the printer already carrying the mark
 * that makes it count, rather than waiting on somebody finding the rubber one.
 *
 * It renders only where `Organization.stampPath` is set, so a business that
 * stamps by hand is unaffected — the line is simply blank, as before.
 *
 * Like `DocumentHeader`, this reads branding itself: `getBrandingPaths()` is
 * `cache()`d and unenforced on purpose (§6.3 finding 10), so the twenty callers
 * that would otherwise thread the same path through their props don't have to.
 */
export async function SignatureBlock({
  lines,
  stampOn,
}: {
  /** One label per line, in reading order. */
  lines: readonly string[];
  /**
   * Which line the company stamp belongs over — the issuer's, never the
   * counterparty's. Omit it and no stamp is printed: on a delivery note the
   * signature that matters is the customer's, and pre-stamping their line would
   * be forging the thing the document exists to prove.
   */
  stampOn?: string;
}) {
  const { stamp } = await getBrandingPaths();

  return (
    <section className="mt-16 flex gap-12 break-inside-avoid">
      {lines.map((label) => (
        <div key={label} className="relative flex-1">
          {/* Sits above the rule and out of the flow, so a stamped line and an
              unstamped one keep the same baseline across the row. */}
          {stamp && label === stampOn && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src="/api/files/org/stamp"
              alt=""
              className="absolute -top-10 start-0 max-h-[22mm] w-auto max-w-[35mm] object-contain opacity-90 [print-color-adjust:exact]"
            />
          )}
          <div className="h-8 border-b border-black" />
          <p className="pt-1 text-[8pt] uppercase tracking-wider text-neutral-500">
            {label}
          </p>
        </div>
      ))}
    </section>
  );
}
