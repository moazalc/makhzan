// For text built as a string, where there is no <bdi> to put around a part.
// The marks are invisible.

/** Keeps its own direction: a Latin number beside an Arabic date otherwise reads "2026/12/PB0003 · 29". */
export const isolate = (text: string) => `\u2068${text}\u2069`;

/** Always left to right: "1 USD = 7.4 LYD" in an Arabic sentence otherwise reads "USD = 7.4 LYD 1". */
export const isolateLtr = (text: string) => `\u2066${text}\u2069`;
