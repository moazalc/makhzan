/**
 * The right-aligned money summary at the foot of a document: subtotal,
 * discount, tax, total, paid, balance due.
 *
 * Every figure arrives already formatted. The block deliberately does no
 * arithmetic and knows nothing about currency — a `Decimal` must never reach
 * the client, and the one place that knows how a document's totals reconcile is
 * the document, which computes them from the same lines it printed.
 *
 * `strong` draws the rule above a row and sets it bold: it marks a figure the
 * reader is meant to act on (the total, the balance due), not merely the last
 * row. More than two per block and none of them reads as the answer.
 *
 * NOT used by the statement of account, on purpose: its totals are the last
 * rows of the table body so they stay aligned to its columns and paginate with
 * them. See `statement-document.tsx`.
 */
export type TotalRow = {
  label: string;
  value: string;
  strong?: boolean;
};

export function TotalsBlock({
  rows,
  width = "75mm",
}: {
  /** `false`/`null` entries are dropped, so callers can inline their conditions. */
  rows: (TotalRow | false | null | undefined)[];
  width?: string;
}) {
  const visible = rows.filter((row): row is TotalRow => Boolean(row));
  if (visible.length === 0) return null;

  return (
    <section className="mt-4 flex justify-end break-inside-avoid">
      <table className="text-[9.5pt]" style={{ width }}>
        <tbody>
          {visible.map((row, index) => (
            <tr key={index} className={row.strong ? "border-t border-black" : undefined}>
              <td
                className={
                  row.strong
                    ? "py-1.5 text-[10.5pt] font-bold"
                    : "py-1 text-neutral-600"
                }
              >
                {row.label}
              </td>
              <td
                className={`doc-num py-1${row.strong ? " text-[10.5pt] font-bold" : ""}`}
              >
                {row.value}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
