// Brewlab items files: recipes, bags, gear and water recipes moved between Brewlab installs (or kept as a file).
// Pure: building the file, reading it and planning an import. The app sends each new item through the same API the
// editors use, so the server validates it like any other save. Unlike CoffeeJSON this keeps everything Brewlab
// knows about an item (grind category, ranges, water links …); unlike the full export it can be opened next to
// what's already there.

import { fromThirds } from "./grind.js";
import { filterFitsBrewer } from "./coffeefilter.js";
import { versionMatch } from "./variants.js";
import { fmtMoney } from "./money.js";
export const ITEMS_FORMAT = "brewlab-items";
export const ITEMS_VERSION = 1;
/** Largest file read (characters) and most items per kind. */
export const ITEMS_LIMITS = { chars: 5_000_000, perKind: 500 } as const;

export type ItemKind = "gear" | "filters" | "waters" | "bags" | "recipes";
/** Import order: what others link to comes first. */
export const ITEM_KINDS: ItemKind[] = ["gear", "filters", "waters", "bags", "recipes"];
export const ITEM_LABELS: Record<ItemKind, string> = { gear: "Gear", filters: "Filters", waters: "Water recipes", bags: "Coffees (bags)", recipes: "Recipes" };

type Row = Record<string, any>;
export interface ItemsFile { format: typeof ITEMS_FORMAT; version: number; app?: string; exportedAt?: string; personal?: boolean; /** What the bags' prices are in (ISO 4217); left out by versions before the currency setting, whose prices were USD. */ currency?: string; gear: Row[]; /** Coffee filters (an older Brewlab ignores them and opens the rest). */ filters: Row[]; waters: Row[]; bags: Row[]; recipes: Row[] }

/** What travels for each kind: the fields its editor saves, plus the id (to relink) and, for gear, its library id. */
export const FIELDS: Record<ItemKind, string[]> = {
  gear: ["id", "catalogId", "name", "type", "brand", "details", "units", "burrs", "variants", "grindRanges", "defaultMethod", "rangeInfo", "category", "automatic", "profiles", "filterFits", "baskets", "basketName", "coffeejsonId", "care", "kind", "url"],
  filters: ["id", "catalogId", "catalogSize", "name", "brand", "material", "color", "size", "fits", "packSize", "notes", "source"],
  waters: ["id", "catalogId", "name", "baseId", "baseName", "baseGh", "baseKh", "volume", "volumeUnit", "additives", "concentrate", "notes", "source"],
  bags: ["id", "name", "roaster", "origin", "processMethod", "decaffeination", "variety", "producer", "elevationLow", "elevationHigh", "species", "components", "roastLevel", "roastDate", "restWindow", "amountG", "url", "tastingNotes", "preGround", "grindSize"],
  recipes: ["id", "name", "brewerId", "brewerName", "method", "coffee", "doseG", "waterG", "tempC", "grinderId", "grinderName", "grindSetting", "grindSecondary", "preGround", "grindSize", "grindTimeSec", "steps", "notes", "favorite", "inventoryId", "waterId", "waterName", "roastLevel", "targetSec", "drink", "milkG", "milkType", "filters", "basket", "puckPrep", "accessories"],
};
/** A bag's own history and opinions: only with "Include personal details". Photos never travel (they're uploads). */
export const PERSONAL_BAG_FIELDS = ["purchaseDate", "openedDate", "finishedDate", "frozenPeriods", "price", "rating", "notes"];

export const PERSONAL_GEAR_FIELDS = ["acquiredDate", "price", "retiredDate"];

export const PERSONAL_FILTER_FIELDS = ["acquiredDate", "price"];

const pick = (r: Row, keys: string[]) => Object.fromEntries(keys.filter((k) => r[k] !== undefined).map((k) => [k, r[k]]));

/** The file for the items chosen (all of a kind when its pick is "all"). */
export function buildItemsFile(data: Record<ItemKind, Row[]>, chosen: Record<ItemKind, "all" | Set<number | string>>, opts: { personal: boolean; app?: string; now?: Date; currency?: string }): ItemsFile {
  const out = { format: ITEMS_FORMAT, version: ITEMS_VERSION, app: opts.app, exportedAt: (opts.now ?? new Date()).toISOString(), personal: opts.personal, ...(opts.personal && opts.currency ? { currency: opts.currency } : {}) } as ItemsFile;
  for (const k of ITEM_KINDS) {
    const c = chosen[k];
    const rows = (data[k] ?? []).filter((r) => c === "all" || c.has(r.id));
    out[k] = rows.map((r) => {
      const keep = k === "bags" && opts.personal ? [...FIELDS.bags, ...PERSONAL_BAG_FIELDS] : k === "gear" && opts.personal ? [...FIELDS.gear, ...PERSONAL_GEAR_FIELDS] : k === "filters" && opts.personal ? [...FIELDS.filters, ...PERSONAL_FILTER_FIELDS] : FIELDS[k];
      const o = pick(r, keep);
      // A water's lines carry only what its editor saves (a library additive's strength comes from the library).
      if (k === "waters") o.additives = (r.additives ?? []).map((l: Row) => pick(l, ["additiveId", "concentrateId", "name", "amount", "unit", "gh", "kh"]));
      if (k === "recipes") o.steps = (r.steps ?? []).map((s: Row) => pick(s, ["label", "detail", "targetWaterG", "atSec"]));
      // Its Aiden profile as settings only: the brew.link and the Aiden it's saved on stay with this install's account.
      if (k === "recipes" && r.aidenProfile?.profile) o.aiden = { profile: r.aidenProfile.oneOff ?? r.aidenProfile.profile };
      return o;
    });
  }
  return out;
}

/** Reads a file's text: the file, or why it can't be opened. Items are checked by the server when they're saved. */
export function readItemsFile(text: string): { ok: true; file: ItemsFile } | { ok: false; error: string } {
  if (text.length > ITEMS_LIMITS.chars) return { ok: false, error: "That file is too large to be a Brewlab items file." };
  let j: any;
  try { j = JSON.parse(text.replace(/^﻿/, "")); } catch { return { ok: false, error: "That file isn't JSON." }; }
  if (j?.kind === "brewlab-export" || j?.kind === "brewlab-personal-export") return { ok: false, error: "That's a full Brewlab export. It restores into an empty install (first-run setup → Restore), not here." };
  if (typeof j?.coffeejson === "string") return { ok: false, error: "That's a CoffeeJSON file. On Recipes or the Stash, tap + and choose Import from CoffeeJSON…" };
  if (j?.format !== ITEMS_FORMAT) return { ok: false, error: "That isn't a Brewlab items file." };
  if (typeof j.version !== "number" || j.version > ITEMS_VERSION) return { ok: false, error: "That file comes from a newer Brewlab. Update this one first." };
  const file = { ...j } as ItemsFile;
  for (const k of ITEM_KINDS) {
    const v = j[k] ?? [];
    if (!Array.isArray(v) || v.some((x) => !x || typeof x !== "object" || Array.isArray(x) || typeof x.name !== "string")) return { ok: false, error: `The file's ${ITEM_LABELS[k].toLowerCase()} aren't readable.` };
    if (v.length > ITEMS_LIMITS.perKind) return { ok: false, error: `At most ${ITEMS_LIMITS.perKind} ${ITEM_LABELS[k].toLowerCase()} can be imported at once.` };
    file[k] = v;
  }
  if (!ITEM_KINDS.some((k) => file[k].length)) return { ok: false, error: "That file has nothing in it." };
  // Written before 0.26: a dial in thirds had 5.1 for 5⅓ (its recipes too).
  const thirds = new Set(file.gear.filter((g) => g.grindRanges?.notation === "thirds").map((g) => g.id));
  if (thirds.size) {
    file.gear = file.gear.map((g) => {
      if (!thirds.has(g.id)) return g;
      const { notation: _n, ...ranges } = g.grindRanges;
      return { ...g, grindRanges: { ...ranges, step: 1 / 3, ...(typeof ranges.contactDial === "number" ? { contactDial: fromThirds(ranges.contactDial) } : {}) } };
    });
    file.recipes = file.recipes.map((r) => (thirds.has(r.grinderId) && typeof r.grindSetting === "number" ? { ...r, grindSetting: fromThirds(r.grindSetting) } : r));
  }
  return { ok: true, file };
}

const norm = (s: unknown) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");

export interface PlannedItem { kind: ItemKind; item: Row; label: string; existingId: number | string | null }

/**
 * What an import would do: each item is new, or one you already have (used for links and not added again).
 * Gear matches by library id, else type + name, but never a grinder that states another version (its dial differs: the
 * file's one is added as its own grinder); a filter by library id and size, else name; water by library id, else name; a bag by name + roaster (like Add
 * to Stash); a recipe by name + brewer.
 */
export function planImport(file: ItemsFile, have: Record<ItemKind, Row[]>): PlannedItem[] {
  const out: PlannedItem[] = [];
  for (const k of ITEM_KINDS) {
    // A concentrate before the waters that add it.
    const list = k === "waters" ? [...file[k]].sort((x, y) => Number(!!y.concentrate) - Number(!!x.concentrate)) : file[k];
    for (const item of list) {
      const hits = (have[k] ?? []).filter((h) => {
        if (k === "filters") return (item.catalogId && h.catalogId === item.catalogId && h.catalogSize === item.catalogSize) || norm(h.name) === norm(item.name);
        if (k === "gear") return (item.catalogId && h.catalogId === item.catalogId) || (h.type === item.type && norm(h.name) === norm(item.name));
        if (k === "waters") return (item.catalogId && h.catalogId === item.catalogId) || norm(h.name) === norm(item.name);
        if (k === "bags") return norm(h.name) === norm(item.name) && norm(h.roaster) === norm(item.roaster);
        return norm(h.name) === norm(item.name) && norm(h.brewerName) === norm(item.brewerName);
      });
      const version = (h: Row) => (k === "gear" && item.type === "grinder" ? versionMatch(item.variants, h.variants) : "same");
      const found = hits.find((h) => version(h) === "same") ?? hits.find((h) => version(h) === "unknown");
      if (hits.length && !found) {
        const v = item.variants.join(", ");
        // Not installed from the library again: that's the model you have, in the version you have.
        out.push({ kind: k, item: { ...item, catalogId: null }, label: norm(item.name).includes(norm(v)) ? String(item.name) : `${item.name} (${v})`, existingId: null });
        continue;
      }
      const label = k === "bags" && item.roaster ? `${item.name} · ${item.roaster}` : k === "recipes" && item.brewerName ? `${item.name} · ${item.brewerName}` : String(item.name);
      out.push({ kind: k, item, label, existingId: found ? found.id : null });
    }
  }
  return out;
}

/** The ids of the file's items here (existing or just added), by kind; a link to anything else is dropped. */
export type IdMap = Record<ItemKind, Map<string, number | string>>;
export const emptyIdMap = (): IdMap => ({ gear: new Map(), filters: new Map(), waters: new Map(), bags: new Map(), recipes: new Map() });
const look = (m: Map<string, number | string>, id: unknown) => (id == null ? null : m.get(String(id)) ?? null);

/**
 * The body to save a new item with: its fields, with links to the file's other items pointed at their copies here.
 * A link to something the file doesn't carry is dropped and its name kept, as when the linked item was deleted.
 */
export function bodyFor(kind: ItemKind, item: Row, ids: IdMap): Row {
  const { id: _id, catalogId: _c, catalogSize: _s, ...b } = item;
  if (kind === "waters") b.additives = (b.additives ?? []).map((l: Row) => (l.concentrateId != null ? { ...l, concentrateId: look(ids.waters, l.concentrateId) } : l)).filter((l: Row) => !("concentrateId" in l) || l.concentrateId != null);
  if (kind === "recipes") {
    b.brewerId = look(ids.gear, item.brewerId);
    b.grinderId = look(ids.gear, item.grinderId);
    b.waterId = look(ids.waters, item.waterId);
    b.inventoryId = look(ids.bags, item.inventoryId);
    if (Array.isArray(item.filters)) b.filters = item.filters.map((f: Row) => ({ ...f, id: look(ids.filters, f.id) }));
    // The basket is found again by name: its brewer here may be one of your own.
    if (item.basket) b.basket = { ...item.basket, id: null };
    if (Array.isArray(item.accessories)) b.accessories = item.accessories.map((x: Row) => ({ ...x, id: look(ids.gear, x.id) }));
    if (Array.isArray(item.puckPrep)) b.puckPrep = item.puckPrep.map((x: Row) => ({ ...x, id: look(ids.gear, x.id) }));
    // An unlinked grinder keeps its setting only with its name (the setting means nothing on another grinder).
    if (b.grinderId == null && item.grinderId != null && !b.grinderName) b.grindSetting = null;
    // An Aiden profile only rides with a brewer it links to.
    if (b.brewerId == null) delete b.aiden;
  }
  return b;
}

/** `note`: saved, but with something left out (a recipe's Aiden profile this install can't take), and why. */
export interface ImportOutcome { label: string; kind: ItemKind; ok: boolean; error?: string; note?: string }
type Call = <T = any>(method: "POST" | "PUT", url: string, body: unknown) => Promise<T>;

/**
 * Runs a planned import through the API (`call` is the app's fetch): items you already have are only linked to; new
 * ones (not in `skip`) are saved in order, and each saved item's id is noted so later items link to it. Library gear
 * is installed from the library first (it stays linked), then given the file's fields. One failure doesn't stop the rest.
 * `currency`: what the file's prices are in; the server converts them to the household's as it is now (`to`, what this page last knew,
 * may be out of date). With no exchange rate a bag is saved without its price.
 */
export async function runImport(plan: PlannedItem[], skip: Set<PlannedItem>, call: Call, currency?: { from: string; to: string }): Promise<ImportOutcome[]> {
  const ids = emptyIdMap();
  for (const p of plan) if (p.existingId != null && p.item.id != null) ids[p.kind].set(String(p.item.id), p.existingId);
  const out: ImportOutcome[] = [];
  const priced = currency ? plan.filter((p) => (p.kind === "bags" || p.kind === "gear" || p.kind === "filters") && p.existingId == null && !skip.has(p) && typeof p.item.price === "number") : [];
  const converted = new Map<PlannedItem, number | null>();
  let to = currency?.to ?? "";
  if (priced.length) {
    const r = await call<{ to?: string; prices: (number | null)[] }>("POST", "/api/import/prices", { from: currency!.from, amounts: priced.map((p) => p.item.price) }).catch(() => null);
    if (r?.to) to = r.to;
    if (currency!.from !== to) priced.forEach((p, i) => converted.set(p, r?.prices[i] ?? null));
  }
  for (const p of plan) {
    if (p.existingId != null || skip.has(p)) continue;
    let note: string | undefined;
    try {
      const body = bodyFor(p.kind, p.item, ids);
      if (converted.has(p)) {
        const price = converted.get(p)!, was = fmtMoney(p.item.price, currency!.from, { named: true });
        body.price = price;
        note = price == null ? `saved without its price (${was}; there's no exchange rate for it)` : `price converted from ${was} to ${fmtMoney(price, to, { named: true })}`;
      }
      if (p.kind === "recipes" && p.item.aiden && body.brewerId == null) note = "saved without its Aiden settings (the brewer wasn't imported or matched)";
      let saved: { id: number | string };
      if (p.kind === "gear") {
        const lib = p.item.catalogId ? await call<{ id: string }>("POST", "/api/gear/from-catalog", { catalogId: p.item.catalogId }).catch(() => null) : null;
        saved = lib ? await call("PUT", `/api/gear/${lib.id}`, body) : await call("POST", "/api/gear", body);
      } else if (p.kind === "filters") {
        const lib = p.item.catalogId ? await call<{ id: number }>("POST", "/api/filters/from-catalog", { catalogId: p.item.catalogId, size: p.item.catalogSize }).catch(() => null) : null;
        saved = lib ? await call("PUT", `/api/filters/${lib.id}`, body) : await call("POST", "/api/filters", body);
      } else {
        const url = p.kind === "waters" ? "/api/water" : p.kind === "bags" ? "/api/inventory" : "/api/recipes";
        try { saved = await call("POST", url, body); }
        catch (e: any) {
          // Only the profile's own problem (the brewer it links to here doesn't take Aiden profiles, or the profile isn't one
          // this version takes): the recipe is saved without it, and the result says so. Anything else fails the recipe.
          if (!(p.kind === "recipes" && body.aiden && (e?.body?.field === "aiden" || e?.field === "aiden"))) throw e;
          const { aiden: _a, ...rest } = body;
          saved = await call("POST", url, rest);
          note = `saved without its Aiden settings (${String(e?.message ?? e).replace(/\.$/, "")})`;
        }
      }
      if (p.item.id != null) ids[p.kind].set(String(p.item.id), saved.id);
      out.push({ label: p.label, kind: p.kind, ok: true, ...(note ? { note } : {}) });
    } catch (e: any) {
      out.push({ label: p.label, kind: p.kind, ok: false, error: e?.message ?? String(e) });
    }
  }
  return out;
}

/**
 * What one item's export carries (`buildItemsFile`'s choice): the item, a water's concentrates (it needs them), and with
 * `links` what a recipe uses (its brewer, grinder, filters, water and coffee) and the filters a brewer takes; a bag with `recipes` takes its recipes along
 * (and, with `links`, what they use).
 */
export function linkedChoice(data: Record<ItemKind, Row[]>, kind: ItemKind, id: number | string, o: { links: boolean; recipes?: boolean }): Record<ItemKind, Set<number | string>> {
  const c: Record<ItemKind, Set<number | string>> = { gear: new Set(), filters: new Set(), waters: new Set(), bags: new Set(), recipes: new Set() };
  const has = (k: ItemKind, x: unknown) => x != null && (data[k] ?? []).some((r) => r.id === x);
  const addWater = (wid: unknown) => {
    const w = has("waters", wid) ? data.waters.find((r) => r.id === wid)! : null;
    if (!w) return;
    c.waters.add(w.id);
    for (const l of w.additives ?? []) if (has("waters", l.concentrateId)) c.waters.add(l.concentrateId);
  };
  const addRecipe = (r: Row, withBag: boolean) => {
    c.recipes.add(r.id);
    if (!o.links) return;
    for (const g of [r.brewerId, r.grinderId]) if (has("gear", g)) c.gear.add(g);
    addWater(r.waterId);
    for (const f of r.filters ?? []) if (has("filters", f.id)) c.filters.add(f.id);
    for (const x of [...(r.puckPrep ?? []), ...(r.accessories ?? [])]) if (has("gear", x.id)) c.gear.add(x.id);
    if (withBag && has("bags", r.inventoryId)) c.bags.add(r.inventoryId);
  };
  if (kind === "filters" && has("filters", id)) c.filters.add(id);
  if (kind === "gear" && has("gear", id)) {
    c.gear.add(id);
    // A brewer takes the filters it brews with along (owner's choice 2026-12-26).
    const g = data.gear.find((r) => r.id === id)!;
    if (o.links && g.type === "brewer") for (const f of data.filters ?? []) if (filterFitsBrewer(f.fits ?? [], g) === true) c.filters.add(f.id);
  }
  if (kind === "waters") addWater(id);
  if (kind === "recipes") { const r = data.recipes.find((x) => x.id === id); if (r) addRecipe(r, true); }
  if (kind === "bags" && has("bags", id)) {
    c.bags.add(id);
    if (o.recipes) for (const r of data.recipes.filter((x) => x.inventoryId === id)) addRecipe(r, false);
  }
  return c;
}
