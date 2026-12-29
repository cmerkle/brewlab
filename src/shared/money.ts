// Money: one currency for the household (`settings.currency`, an ISO 4217 code). Bag prices are amounts in it; changing it
// changes the label, never the amounts. A price from elsewhere (a shop page, an AI draft) comes with its own currency and is
// converted by the server (src/server/rates.ts), or left out when there's no rate.
export const DEFAULT_CURRENCY = "USD";

/** Every currency code this runtime knows, sorted (a short list if it can't say). */
export function currencyCodes(): string[] {
  try { return [...(Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf("currency")].sort(); }
  catch { return ["AUD", "BRL", "CAD", "CHF", "CNY", "CZK", "DKK", "EUR", "GBP", "HKD", "HUF", "IDR", "ILS", "INR", "ISK", "JPY", "KRW", "MXN", "MYR", "NOK", "NZD", "PHP", "PLN", "RON", "SEK", "SGD", "THB", "TRY", "TWD", "USD", "ZAR"]; }
}
let known: Set<string> | null = null;
/** A currency code Brewlab can use ("gbp" and " GBP " read as GBP), else null. */
export function currencyCode(x: unknown): string | null {
  if (typeof x !== "string") return null;
  const c = x.trim().toUpperCase();
  return (known ??= new Set(currencyCodes())).has(c) ? c : null;
}
/** The currency's name in the reader's language ("British Pound"). */
export function currencyName(code: string, locale?: string): string {
  try { return new Intl.DisplayNames(locale, { type: "currency" }).of(code) ?? code; } catch { return code; }
}
/** Decimals the currency is written with (2; yen and won 0; dinars 3). */
export function currencyDecimals(code: string): number {
  try { return new Intl.NumberFormat("en", { style: "currency", currency: code }).resolvedOptions().maximumFractionDigits ?? 2; } catch { return 2; }
}
export const roundMoney = (n: number, code: string) => { const p = 10 ** currencyDecimals(code); return Math.round((n + Number.EPSILON) * p) / p; };

/**
 * An amount in a currency ("$18.50", "18,50 €", "¥1,900"), written the reader's way. `whole`: a whole amount drops its decimals ("$18").
 * `named`: the code's own symbol even where it's ambiguous ("CA$18"), for a price shown next to another currency.
 */
export function fmtMoney(n: number, code: string, o: { whole?: boolean; named?: boolean; locale?: string } = {}): string {
  const digits = currencyDecimals(code), plain = o.whole && Number.isInteger(roundMoney(n, code));
  try {
    return new Intl.NumberFormat(o.locale, { style: "currency", currency: code, currencyDisplay: o.named ? "symbol" : "narrowSymbol",
      minimumFractionDigits: plain ? 0 : digits, maximumFractionDigits: plain ? 0 : digits }).format(n);
  } catch { return `${code} ${n.toFixed(digits)}`; }
}

/** What a converted price came from: the amount as stated, its currency, and the rate used (1 of theirs = `rate` of yours) with its day. */
export interface PriceFrom { amount: number; currency: string; rate: number; date: string }
/** "US$22.00 at the European Central Bank's rate of 24 Dec 2026" */
export const priceFromWords = (f: PriceFrom, fmtDate: (d: string) => string = (d) => d) =>
  `${fmtMoney(f.amount, f.currency, { named: true })}, converted at the European Central Bank's rate for ${fmtDate(f.date)}`;

/** Whether a text says this amount ("$1,299", "1.299,00 €", "49,95", "1.2k"): commas and dots are read both ways, as the text doesn't say which it uses. */
export function saysAmount(text: string, amount: number): boolean {
  for (const [, digits, k] of text.matchAll(/(\d+(?:[.,'’\u00a0\u202f ]\d{3}(?!\d))*(?:[.,]\d+)?|[.,]\d+)\s?(k\b)?/gi)) {
    const t = digits.replace(/['’\s]/g, ""), last = Math.max(t.lastIndexOf("."), t.lastIndexOf(","));
    const reads = [Number(t.replace(/[.,]/g, "")), ...(last >= 0 ? [Number(`${t.slice(0, last).replace(/[.,]/g, "")}.${t.slice(last + 1)}`)] : [])];
    // "40 299" may be two numbers too.
    if (/\s/.test(digits)) reads.push(...digits.split(/\s/).map((x) => Number(x.replace(",", "."))));
    if (reads.some((n) => Math.abs(n * (k ? 1000 : 1) - amount) < 0.005)) return true;
  }
  return false;
}
