/**
 * Matching a broker's symbol spelling to a configured Forex pair. Pure and
 * client-safe. Brokers decorate symbols ("EURUSD.raw", "EUR/USD",
 * "GBPUSDm", "USDJPY+"); a row is matched only when exactly one configured,
 * active pair fits, otherwise it is skipped and listed — never guessed,
 * never created.
 */

const SEPARATORS = /[./_\-+#!:\s]/;

/** Canonical configured symbol for a raw file symbol, or null when none (or more than one) fits. */
export function resolveForexSymbol(raw: string | null | undefined, configured: readonly string[]): string | null {
  if (!raw) return null;
  const symbols = new Set(configured.map((s) => s.toUpperCase()));
  const upper = raw.trim().toUpperCase();
  if (!upper) return null;
  if (symbols.has(upper)) return upper;

  // "EUR/USD", "EUR_USD", "EUR-USD" → "EURUSD".
  const joined = upper.replace(/[^A-Z0-9]/g, "");
  if (/^[A-Z]{3}[./_\-\s][A-Z]{3}$/.test(upper) && symbols.has(joined)) return joined;

  // "EURUSD.raw", "EURUSD-ECN", "USDJPY+" → the part before the first separator.
  const head = upper.split(SEPARATORS)[0] ?? "";
  if (head && symbols.has(head)) return head;

  // "GBPUSDm", "EURUSDpro": a six-letter pair followed by a short broker suffix (at most 4 characters).
  const letters = joined.match(/^([A-Z]{6})([A-Z0-9]{1,4})$/);
  if (letters && symbols.has(letters[1])) return letters[1];

  return null;
}
