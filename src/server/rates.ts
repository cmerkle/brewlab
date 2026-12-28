// Exchange rates, for a price found in another currency (a shop page, an AI draft, an import). They come from the European
// Central Bank's public daily file (about 30 currencies against the euro), read only when a price needs converting and kept
// for a few hours. The request is for the whole file: nothing about the household, not even its currency, is in it.
// Without a rate nothing is guessed: the price stays as it was stated.
import { currencyCode, roundMoney, type PriceFrom } from "../shared/money.js";

export const RATES_URL = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml";
const KEEP_MS = 6 * 3600 * 1000, RETRY_MS = 5 * 60 * 1000;
/** Rates more than this many days old (the file stopped changing) aren't used. */
const MAX_AGE_DAYS = 14;

export interface Rates { date: string; perEuro: Record<string, number> }

/** The ECB file's rates, or null when it isn't one. */
export function parseRates(xml: string): Rates | null {
  const date = /<Cube\s+time=['"](\d{4}-\d{2}-\d{2})['"]/.exec(xml)?.[1];
  if (!date) return null;
  const perEuro: Record<string, number> = { EUR: 1 };
  for (const m of xml.matchAll(/<Cube\s+currency=['"]([A-Z]{3})['"]\s+rate=['"]([\d.]+)['"]/g)) { const r = Number(m[2]); if (r > 0 && Number.isFinite(r)) perEuro[m[1]] = r; }
  return Object.keys(perEuro).length > 1 ? { date, perEuro } : null;
}

let kept: { at: number; rates: Rates | null } | null = null;
let asking: Promise<Rates | null> | null = null;
export const forgetRates = () => { kept = null; };

export async function currentRates(fetchImpl: typeof fetch = fetch): Promise<Rates | null> {
  if (process.env.DEMO === "1") return null; // the online demo never calls out
  if (kept && Date.now() - kept.at < (kept.rates ? KEEP_MS : RETRY_MS)) return kept.rates;
  return (asking ??= (async () => {
    let rates: Rates | null = null;
    try {
      const res = await fetchImpl(process.env.RATES_URL || RATES_URL, { headers: { "User-Agent": "Brewlab" }, signal: AbortSignal.timeout(8000) });
      if (res.ok) rates = parseRates((await res.text()).slice(0, 200_000));
    } catch { /* no rates: the price is left as stated */ }
    if (rates && Date.now() - Date.parse(rates.date) > MAX_AGE_DAYS * 86400_000) rates = null;
    kept = { at: Date.now(), rates };
    return rates;
  })().finally(() => { asking = null; }));
}

/** An amount in another currency: the price in `to` and what it came from, or null without a rate. */
export async function convertPrice(amount: number, from: string, to: string, rates: () => Promise<Rates | null> = currentRates): Promise<{ price: number; priceFrom: PriceFrom } | null> {
  const a = currencyCode(from), b = currencyCode(to);
  if (!a || !b || !Number.isFinite(amount)) return null;
  const r = await rates();
  const x = r?.perEuro[a], y = r?.perEuro[b];
  if (!r || !x || !y) return null;
  const rate = y / x;
  return { price: roundMoney(amount * rate, b), priceFrom: { amount, currency: a, rate: Number(rate.toPrecision(6)), date: r.date } };
}

/**
 * A draft's price put in the household's currency (in place). Already in it: unchanged. Another one: converted, with `priceFrom`.
 * No currency stated, or no rate: left as stated, for the form to show and not fill in.
 */
export async function settlePrice<T extends { price?: number | null; priceCurrency?: string | null; priceFrom?: PriceFrom }>(d: T | undefined, to: string): Promise<void> {
  if (d?.price == null || !d.priceCurrency || d.priceCurrency === to) return;
  const c = await convertPrice(d.price, d.priceCurrency, to);
  if (c) Object.assign(d, { ...c, priceCurrency: to });
}
