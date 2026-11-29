// ---------------------------------------------------------------------------
// A list price restated at a rate, to the cent — the ONE rounding the counter
// screen and the counter service share (Phase 1c).
//
// The server decides a counter line was priced from a USD list price at the
// bank rate by recomputing that price and comparing it to the line's. If the
// screen rounded with floats (`(14.35 * 7.5).toFixed(2)`) and the server with
// decimals, an honest line could miss by a cent and lose its bank rate
// difference. So both call this: exact decimal arithmetic on the strings, half
// away from zero, no float anywhere. Pure, no server-only — the builder imports it.
// ---------------------------------------------------------------------------

const DECIMAL = /^(-)?(\d*)(?:\.(\d*))?$/;

function parse(value: string): { digits: bigint; scale: number } | null {
  const m = DECIMAL.exec(value.trim());
  if (!m || (!m[2] && !m[3])) return null;
  const frac = m[3] ?? "";
  const digits = BigInt(`${m[2] || "0"}${frac}`);
  return { digits: m[1] ? -digits : digits, scale: frac.length };
}

// BigInt() calls rather than `10n` literals: the project targets ES2017.
const ZERO = BigInt(0);
const ONE = BigInt(1);
const TWO = BigInt(2);
const TEN = BigInt(10);
const pow10 = (n: number) => TEN ** BigInt(n);

/**
 * `amount × rate`, rounded half away from zero to 2 decimals, as a string
 * ("1076.25"). Null when either input is not a plain decimal number.
 */
export function priceAtRate(amount: string, rate: string): string | null {
  const a = parse(amount);
  const r = parse(rate);
  if (!a || !r) return null;
  let product = a.digits * r.digits;
  let scale = a.scale + r.scale;
  if (scale < 2) {
    product *= pow10(2 - scale);
    scale = 2;
  }
  const divisor = pow10(scale - 2);
  const negative = product < ZERO;
  const abs = negative ? -product : product;
  let cents = abs / divisor;
  if (divisor > ONE && (abs % divisor) * TWO >= divisor) cents += ONE;
  const text = cents.toString().padStart(3, "0");
  return `${negative && cents > ZERO ? "-" : ""}${text.slice(0, -2)}.${text.slice(-2)}`;
}
