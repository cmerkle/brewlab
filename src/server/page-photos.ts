// Photos on a product page: for "Get photo from link" in the editors and the assistant's photo suggestions.
// The page and its pictures are fetched here, through the link importer's private-address guard, never by the
// browser (which would tell the shop who's looking) and never from an address a model wrote: a picture can only
// be fetched by the token its page gave out. Nothing is saved: the browser resizes the picked one and uploads it
// like any other photo.
import * as cheerio from "cheerio";
import crypto from "node:crypto";
import { imageKind } from "./auth.js";
import { BROWSER_UA, fetchShopifyProduct, guardedFollow } from "./imports.js";
import { httpUrl } from "../shared/url.js";

export const MAX_PAGE_PHOTOS = 6;
const IMAGE_BYTES = 12_000_000;
const KEEP_MS = 60 * 60_000;
const MAX_KEPT = 3000;

/** Pictures that are never of the product. */
const NOT_PRODUCT = /(?:^|[/_.-])(?:logo|favicon|sprite|placeholder|no-?image|spinner|blank|pixel)(?:[/_.-]|$)|\.(?:svg|gif|ico)$/i;

/** One picture's address without its size or cache-busting parts, so the same photo isn't offered twice. */
const sameAs = (u: URL) => `${u.hostname}${u.pathname.replace(/_(?:pico|icon|thumb|small|compact|medium|large|grande|master|\d+x\d*|x\d+)(?:_crop_\w+)?(?:@\dx)?(?=\.\w+$)/i, "")}`;

function picture(value: unknown, page: string): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const u = new URL(value.trim(), page);
    if (!httpUrl(u.href) || u.username || u.password || NOT_PRODUCT.test(u.pathname)) return null;
    // Shopify serves any width: a photo for a card and a large view doesn't need the original.
    if (/^cdn\.shopify\.com$/i.test(u.hostname) || u.pathname.includes("/cdn/shop/")) { u.searchParams.delete("height"); u.searchParams.delete("crop"); u.searchParams.set("width", "1200"); }
    return u.href;
  } catch { return null; }
}

function distinct(urls: (string | null)[]): string[] {
  const seen = new Set<string>(), out: string[] = [];
  for (const url of urls) {
    if (!url) continue;
    const key = sameAs(new URL(url));
    if (seen.has(key)) continue;
    seen.add(key); out.push(url);
  }
  return out.slice(0, MAX_PAGE_PHOTOS);
}

/** schema.org `image`: an address, an ImageObject, or a list of either. */
const imageValues = (x: any): unknown[] => (Array.isArray(x) ? x.flatMap(imageValues) : x && typeof x === "object" ? [x.contentUrl ?? x.url] : [x]);

/** The product's own pictures as the page states them (JSON-LD product, then Open Graph and Twitter cards), best first. */
export function imagesInHtml(html: string, page: string): string[] {
  const $ = cheerio.load(html);
  const found: unknown[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    let data: any;
    try { data = JSON.parse($(el).text()); } catch { return; }
    const walk = (x: any, depth = 0) => {
      if (!x || typeof x !== "object" || depth > 6) return;
      if (Array.isArray(x)) { for (const y of x) walk(y, depth + 1); return; }
      const types = ([] as unknown[]).concat(x["@type"] ?? []).map(String);
      if (types.some((t) => /^(Product|ProductGroup|IndividualProduct|ProductModel)$/i.test(t))) found.push(...imageValues(x.image));
      for (const k of ["@graph", "mainEntity", "hasVariant"]) if (x[k]) walk(x[k], depth + 1);
    };
    walk(data);
  });
  for (const k of ["og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src"])
    $(`meta[property="${k}"], meta[name="${k}"]`).each((_, el) => { found.push($(el).attr("content")); });
  return distinct(found.map((x) => picture(x, page)));
}

/** A Shopify product's pictures (its own JSON): every photo in the shop's gallery, the main one first. */
export const shopifyImages = (product: any, page: string): string[] =>
  !product ? [] : distinct([product.featured_image, ...(Array.isArray(product.images) ? product.images : [])].map((x) => picture(typeof x === "string" ? x : x?.src, page)));

const pages = new Map<string, { images: string[]; until: number }>();
const tokens = new Map<string, { url: string; uid: number; until: number }>();
const tidy = (m: Map<string, { until: number }>) => {
  const now = Date.now();
  for (const [k, v] of m) if (v.until < now) m.delete(k);
  while (m.size > MAX_KEPT) m.delete(m.keys().next().value as string);
};
/** The pictures of a page just read by the link importer. */
export function rememberPagePhotos(page: string, images: string[]) {
  const list = distinct(images);
  if (!list.length) return;
  pages.set(page, { images: list, until: Date.now() + KEEP_MS });
  tidy(pages);
}

/** `busy`: the site is limiting requests for now, so the same page may work later. */
export class PagePhotoError extends Error { constructor(message: string, readonly busy = false) { super(message); } }
const siteOf = (u: URL) => u.hostname.replace(/^www\./, "");

/** The pictures on a page, or the one picture when the link is to an image. */
async function readPage(url: string): Promise<string[]> {
  const kept = pages.get(url);
  if (kept && kept.until > Date.now()) return kept.images;
  let u: URL;
  try { u = new URL(url); if (!/^https?:$/.test(u.protocol) || u.username || u.password) throw new Error(); }
  catch { throw new PagePhotoError("That doesn't look like a web link (it should start with https://)."); }
  let page;
  try { page = await guardedFollow(u, { "User-Agent": BROWSER_UA, Accept: "text/html,application/xhtml+xml,image/*;q=0.8", "Accept-Language": "en-US,en;q=0.9" }); }
  catch (e: any) {
    if (e?.code === "EPRIVATE") throw new PagePhotoError("That link points to a private or local network address, which Brewlab doesn't fetch.");
    throw new PagePhotoError(`Couldn't open ${siteOf(u)}. Check the link and try again.`);
  }
  if ([429, 503].includes(page.res.status)) throw new PagePhotoError(`${siteOf(u)} is limiting requests right now. Try again in a few minutes.`, true);
  if ([401, 403].includes(page.res.status)) throw new PagePhotoError(`${siteOf(u)} blocks automatic requests. Try another shop's page.`);
  if (!page.res.ok) throw new PagePhotoError(`${siteOf(u)} has no page at that link.`);
  let images: string[];
  if (/^image\//i.test(page.res.headers.get("content-type") ?? "")) images = [page.url.href];
  else {
    images = imagesInHtml(await page.res.text(), page.url.href);
    // A Shopify page's own markup often names only one photo; its product data has the gallery.
    if (images.length < 3) images = distinct([...images, ...shopifyImages(await fetchShopifyProduct(page.url), page.url.href)]);
  }
  if (!images.length) throw new PagePhotoError(`No product photo was found on that page at ${siteOf(u)}.`);
  rememberPagePhotos(url, images);
  return images;
}

/** Tokens for the pictures on a page, for this person, for an hour. */
export async function pagePhotos(url: string, uid: number): Promise<{ site: string; photos: string[] }> {
  const images = await readPage(url), until = Date.now() + KEEP_MS;
  const photos = images.map((image) => { const token = crypto.randomBytes(18).toString("base64url"); tokens.set(token, { url: image, uid, until }); return token; });
  tidy(tokens);
  return { site: siteOf(new URL(url)), photos };
}

/** The picture a token stands for: a JPEG, PNG or WebP by its own bytes, whatever the site calls it. */
export async function pagePhoto(token: string, uid: number): Promise<{ data: Buffer; type: string } | null> {
  const t = tokens.get(token);
  if (!t || t.uid !== uid || t.until < Date.now()) return null;
  try {
    const { res } = await guardedFollow(new URL(t.url), { "User-Agent": BROWSER_UA, Accept: "image/jpeg,image/png,image/webp;q=0.9" }, { maxBytes: IMAGE_BYTES });
    const data = res.ok ? await res.bytes() : null, kind = data && imageKind(data);
    return data && kind ? { data, type: kind === "jpg" ? "image/jpeg" : `image/${kind}` } : null;
  } catch { return null; }
}
