// CoffeeJSON (src/shared/coffeejson.ts, docs/COFFEEJSON.md): open what someone sent, share a recipe or a bag.
// All of it only reads: opening returns drafts for the bag and recipe editors (nothing is saved until the person saves),
// sharing returns the document and its link. Nothing here calls out, so the online demo can use them too.
import { accessoryWords } from "../shared/accessories.js";
import { inUse } from "../shared/gear.js";
import type { UsedFilter } from "../shared/coffeefilter.js";
import { versionMatch } from "../shared/variants.js";
import { loadBrewVocab } from "./catalog.js";
import express, { type Request, type Response } from "express";
import zlib from "node:zlib";
import { type DB, todayLocal } from "./db.js";
import { uidOf } from "./auth.js";
import { visibleRows, visibleRow, recipeScope } from "./sharing.js";
import { gearRow, recipeRow, inventoryRow, carriedOf } from "./routes-brew.js";
import { loadCatalog, gearFromCatalog, loadVocab, loadCoffeeJsonGear, loadCoffeeJsonSchema } from "./catalog.js";
import { sameCoffee } from "./rules.js";
import { realDate, validateSchema } from "../shared/jsonschema.js";
import { VERSION } from "./about.js";
import {
  CoffeeJsonError, readCoffeeJson, nfc, COFFEEJSON_VERSION, recipeElement, beanElement, shareable, bagToCoffeeJson, coffeeJsonFileName, isMethod,
  COFFEEJSON_SHARE, FILE_MAX_BYTES, LINK_MAX_BYTES, MAX_DOCUMENT_RECIPES, bagBase, type BagBase, type Grinder, type CjVocab, type ReadContext,
} from "../shared/coffeejson.js";

/** ASCII whitespace (the format removes it from a payload: links get wrapped by mail and chat apps). */
const ASCII_WS = /[\t\n\f\r ]/g;

/**
 * The CoffeeJSON document in what someone pasted or opened: a file's text, or a share link from any http(s) site
 * (`…?d=<Base64 of the JSON, or of zlib-compressed JSON>`), decoded the way the format specifies (docs/transport.md).
 * Throws a CoffeeJsonError with the format's failure kind.
 */
export function decodeCoffeeJsonInput(input: string): unknown {
  const s = input.replace(/^﻿/, "").trim();
  if (!s) throw new CoffeeJsonError("no_payload", "Paste a CoffeeJSON link, or choose a file.");
  if (s.startsWith("{") || s.startsWith("[")) {
    if (Buffer.byteLength(s) > FILE_MAX_BYTES) throw new CoffeeJsonError("too_large", "That file is too big for Brewlab to open.");
    return parse(s);
  }
  let url: URL;
  try { url = new URL(s); } catch { throw new CoffeeJsonError("not_a_url"); }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new CoffeeJsonError("not_http");
  const d = url.searchParams.get("d"); // form-decoded: %2B is "+", a bare "+" is a space
  if (!d) throw new CoffeeJsonError("no_payload");
  const b64 = d.replace(ASCII_WS, "").replace(/=+$/, "");
  if (!b64) throw new CoffeeJsonError("no_payload");
  if (!/^[A-Za-z0-9+/_-]+$/.test(b64)) throw new CoffeeJsonError("malformed_base64");
  const bytes = Buffer.from(b64.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  let json: Buffer;
  if (bytes[0] === 0x7b) json = bytes; // "{": plain JSON
  else if (bytes.length > 1 && (bytes[0] & 0x0f) === 8 && ((bytes[0] << 8) | bytes[1]) % 31 === 0 && (bytes[1] & 0x20) === 0) {
    // zlib, inflated with its output bounded (never inflated first and measured after).
    try { json = zlib.inflateSync(bytes, { maxOutputLength: LINK_MAX_BYTES }); }
    catch (e: any) { throw new CoffeeJsonError(e?.code === "ERR_BUFFER_TOO_LARGE" || e instanceof RangeError ? "too_large" : "damaged_compression"); }
  } else throw new CoffeeJsonError("unrecognized_encoding");
  if (json.length > LINK_MAX_BYTES) throw new CoffeeJsonError("too_large");
  let textOf: string;
  try { textOf = new TextDecoder("utf-8", { fatal: true }).decode(json); } catch { throw new CoffeeJsonError("not_utf8"); }
  return parse(textOf);
}
function parse(s: string): unknown {
  try { return JSON.parse(s); } catch { throw new CoffeeJsonError("not_json"); }
}

/** A share link for a document: zlib-compressed, base64url without padding; null when the document is past the link cap. */
export function coffeeJsonLink(doc: unknown): string | null {
  const json = Buffer.from(JSON.stringify(doc));
  if (json.length > LINK_MAX_BYTES) return null; // too long for a link: the file still works
  return `${COFFEEJSON_SHARE}?d=${zlib.deflateSync(json, { level: 9 }).toString("base64url")}`;
}

/** CoffeeJSON's gear registry as a lookup: an id (or a former id) → its current id and label. */
export function registryLookup() {
  const reg = loadCoffeeJsonGear();
  return (id: string) => {
    const e = reg.byId.get(id) ?? reg.byId.get(reg.alias.get(id) ?? "");
    return e ? { id: e.id, label: e.label } : null;
  };
}
/** The coffee words and how they map to CoffeeJSON's. */
export function cjVocab(): CjVocab {
  const v = loadVocab().vocab;
  return { roastLevels: v.roastLevels, species: v.species, map: v.coffeejson };
}
let regionNames: Intl.DisplayNames | null = null;
const countryName = (code: string) => {
  try { regionNames ??= new Intl.DisplayNames(["en"], { type: "region" }); return regionNames.of(code) ?? null; } catch { return null; }
};
const LANG = /^[A-Za-z]{1,8}(-[A-Za-z0-9]{1,8})*$/;

export function coffeeJsonRouter(db: DB) {
  const r = express.Router();
  const bad = (res: Response, msg: string, code = 400, kind?: string) => res.status(code).json({ error: msg, ...(kind ? { kind } : {}) });
  /** Your gear; one no longer used is still named in what you share, but nothing opened is matched to it. */
  const myGear = (req: Request, retired = true): Grinder[] => visibleRows(db, uidOf(req), "gear", { order: "name" }).filter((g: any) => retired || inUse(g)).map(gearRow);
  /** The library's grinder for a CoffeeJSON id: the version the sender names, else the first (whose version is then said). */
  const libraryGrinder = (id: string, variant: string | null): Grinder | null => {
    const all = loadCatalog().gear.filter((g) => g.type === "grinder" && g.coffeejsonId === id);
    const c = all.find((g) => versionMatch(variant ? [variant] : [], g.variants) === "same") ?? all[0];
    return c ? gearRow(gearFromCatalog(c)) : null;
  };
  const shareError = (res: Response) => bad(res, "Brewlab couldn't make a valid CoffeeJSON share from the saved details.", 422);
  const validShare = (schema: object | null, doc: unknown) => schema != null && validateSchema(schema, doc).length === 0;
  const generator = () => ({ name: "Brewlab", version: VERSION });

  /**
   * Open a CoffeeJSON file's text or a share link: its coffees as bag drafts (each with a bag of yours by the same name and
   * roaster, if there is one) and its recipes as drafts with your gear. `langs`: the languages you read, for a document
   * with its publisher's translations. Nothing is saved.
   */
  r.post("/coffeejson/read", (req, res) => {
    const input = typeof req.body?.text === "string" ? req.body.text : "";
    const langs = Array.isArray(req.body?.langs) ? req.body.langs.filter((l: unknown) => typeof l === "string" && l.length <= 35 && LANG.test(l)).slice(0, 10) : [];
    const uid = uidOf(req);
    try {
      const registry = registryLookup();
      const today = realDate(req.body?.today) ? req.body.today : todayLocal(); // the device's local day, else the server's
      const ctx: ReadContext = { gear: myGear(req, false), filters: visibleRows(db, uid, "filters", { cols: "id, name", order: "id" }) as { id: number; name: string }[], libraryGrinder: (id, variant) => libraryGrinder(registry(id)?.id ?? id, variant), registry, langs, vocab: cjVocab(), countryName, today,
        milkTypes: (loadBrewVocab().vocab.milkTypes ?? []).map((m) => m.label), drinks: (loadBrewVocab().vocab.drinks ?? []).map((d) => d.label), drinkMethods: loadBrewVocab().vocab.drinkMethods };
      const out = readCoffeeJson(decodeCoffeeJsonInput(input), ctx);
      // The Stash's own rule for the same coffee: name + roaster, among bags not finished.
      const open = visibleRows(db, uid, "stash", { where: "finishedDate IS NULL", cols: "id, name, roaster" }) as { id: number; name: string; roaster: string | null }[];
      for (const b of out.beans) {
        const hit = open.find((x) => sameCoffee({ name: b.draft.name, roaster: b.draft.roaster }, x));
        b.existing = hit ? { id: hit.id, name: hit.name } : null;
      }
      for (const x of out.recipes) {
        const bag = x.bean != null ? out.beans[x.bean].existing : null;
        if (bag) { x.draft.inventoryId = bag.id; x.draft.coffee = null; }
      }
      res.json(out);
    } catch (e) {
      if (e instanceof CoffeeJsonError) return bad(res, e.message, 400, e.kind);
      throw e;
    }
  });

  const materialOf = (id: number) => (db.prepare("SELECT material FROM coffee_filters WHERE id=?").get(id) as { material: string } | undefined)?.material ?? null;
  const recipeOut = (rec: any) => ({
    name: rec.name, method: isMethod(rec.method) ? rec.method : null, doseG: rec.doseG, waterG: rec.waterG, tempC: rec.tempC ?? null,
    grindSetting: rec.grindSetting ?? null, grindSize: rec.grindSize ?? null, grindTimeSec: rec.grindTimeSec ?? null, steps: rec.steps ?? [], notes: rec.notes ?? null,
    brewerId: rec.brewerId, brewerName: rec.brewerName, grinderId: rec.grinderId, grinderName: rec.grinderName, targetSec: rec.targetSec ?? null,
    drink: rec.drink ?? null, milkG: rec.milkG ?? null, milkType: rec.milkType ?? null, basket: rec.basket ?? null, puckPrep: rec.puckPrep ?? null,
    filters: (rec.filters ?? null)?.map((f: UsedFilter) => ({ ...f, material: f.id != null ? materialOf(f.id) : null })) ?? null,
  });
  /** What a recipe says that CoffeeJSON has no place for. */
  const unsaid = (rec: any): string[] => [rec.preGround && "that it's for pre-ground coffee", rec.waterName && `its water recipe (${rec.waterName})`, rec.grindSecondary && "the secondary grind setting", accessoryWords(rec.accessories) && `the accessories (${accessoryWords(rec.accessories)})`, rec.roastLevel && "the roast level it's for"].filter(Boolean);
  const gearFor = (gear: Grinder[], rec: any) => {
    // Gear you can't see goes by its name only.
    const brewer = gear.find((g) => g.id === rec.brewerId) ?? null, grinder = gear.find((g) => g.id === rec.grinderId) ?? null;
    return { brewer, brewerName: rec.brewerName ?? null, grinder, grinderName: rec.grinderName ?? null };
  };

  /** A recipe you can see, as CoffeeJSON: the document, its file name and its share link (null when it's too long for one). */
  r.get("/recipes/:id/coffeejson", (req, res) => {
    const sc = recipeScope(db, uidOf(req));
    const row = db.prepare(`SELECT r.* FROM recipes r WHERE r.id=? AND ${sc.sql}`).get(Number(req.params.id), ...sc.args) as any;
    if (!row) return bad(res, "Recipe not found", 404);
    const rec = recipeRow(row);
    const gear = gearFor(myGear(req), rec), ctx = { registry: registryLookup() };
    // Checked against the format before it goes out: a bad value carried from the sender's file is left out (and said).
    const schema = loadCoffeeJsonSchema();
    const checked = shareable(schema, "recipes", recipeElement(recipeOut(rec), gear, ctx, carriedOf(row)), () => recipeElement(recipeOut(rec), gear, ctx, null));
    if (!checked) return shareError(res);
    const doc = nfc({ coffeejson: COFFEEJSON_VERSION, generator: generator(), recipes: [checked.el] });
    if (!validShare(schema, doc)) return shareError(res);
    res.json({ document: doc, filename: coffeeJsonFileName(rec.name), link: coffeeJsonLink(doc), fromCoffeeJson: rec.fromCoffeeJson && !checked.rewritten, leftOut: [...checked.notes, ...unsaid(rec)] });
  });

  /**
   * A bag you can see, as a CoffeeJSON coffee: never its size, price, dates you bought or opened it, ratings or notes.
   * `?recipes=1` adds your recipes for it (linked by being in the same file); `?notes=1` sends its tasting notes as the
   * roaster's (only when asked: they might be the person's own).
   */
  r.get("/inventory/:id/coffeejson", (req, res) => {
    const uid = uidOf(req);
    const row = visibleRow(db, uid, "stash", Number(req.params.id));
    if (!row) return bad(res, "Bag not found", 404);
    const bag = inventoryRow(db, row, uid);
    const roasterNotes = req.query.notes === "1", schema = loadCoffeeJsonSchema();
    const built = beanElement(bag, cjVocab(), { roasterNotes }, carriedOf(row));
    const leftOut = built.leftOut;
    const checked = shareable(schema, "beans", built.bean, () => beanElement(bag, cjVocab(), { roasterNotes }, null).bean);
    if (!checked) return shareError(res);
    const bean = checked.el;
    leftOut.push(...checked.notes);
    // Only the person's own recipes go with a bag: a household member's (even shared ones) aren't theirs to send on.
    const rows = db.prepare(`SELECT r.* FROM recipes r WHERE r.inventoryId=? AND r.userId=? ORDER BY r.name`).all(row.id, uid) as any[];
    const gear = myGear(req), registry = registryLookup();
    const withRecipes = req.query.recipes === "1";
    const recipes = [];
    if (withRecipes) for (const x of rows.slice(0, MAX_DOCUMENT_RECIPES)) {
      const rec = recipeRow(x), g = gearFor(gear, rec);
      const c = shareable(schema, "recipes", recipeElement(recipeOut(rec), g, { registry }, carriedOf(x)), () => recipeElement(recipeOut(rec), g, { registry }, null));
      if (!c) return shareError(res);
      leftOut.push(...c.notes, ...unsaid(rec).map((x) => `${x}, on ${rec.name}`));
      recipes.push(c.el);
    }
    // The file as it's saved (pretty-printed, UTF-8) must be one Brewlab can open again: recipes beyond that are left out, and said.
    const fileBytes = (d: unknown) => Buffer.byteLength(JSON.stringify(d, null, 2) + "\n");
    let doc = bagToCoffeeJson(bean, recipes, generator());
    if (withRecipes && rows.length > MAX_DOCUMENT_RECIPES) leftOut.push(`recipes beyond the first ${MAX_DOCUMENT_RECIPES} (the limit for a CoffeeJSON file in Brewlab)`);
    let dropped = 0;
    while (recipes.length && fileBytes(doc) > FILE_MAX_BYTES) { recipes.pop(); dropped++; doc = bagToCoffeeJson(bean, recipes, generator()); }
    if (!validShare(schema, doc)) return shareError(res);
    if (dropped) leftOut.push(`${dropped === 1 ? "one recipe" : `${dropped} recipes`} (with ${dropped === 1 ? "it" : "them"} the file would be bigger than the ${FILE_MAX_BYTES / 1024} KB a CoffeeJSON file can be in Brewlab)`);
    // Tasting notes are known to be the roaster's only when they came in a CoffeeJSON coffee as its roaster's notes and haven't
    // been changed since; otherwise the share asks (and starts with them off: they might be the person's own).
    const carried = carriedOf(row);
    const notesFromRoaster = !!carried && Array.isArray((carried.raw as any)?.roaster_notes) && (carried.base as BagBase).tastingNotes === bagBase(bag).tastingNotes;
    // The names say what's in the file: with recipes, the ones that fit (and the ones left out); without, the ones there are.
    const included = withRecipes ? rows.slice(0, recipes.length) : rows;
    res.json({ document: doc, filename: coffeeJsonFileName(bag.name), link: coffeeJsonLink(doc), leftOut, recipeCount: rows.length, fromCoffeeJson: bag.fromCoffeeJson && !checked.rewritten,
      hasNotes: bag.tastingNotes.length > 0, notesFromRoaster, recipeNames: included.map((x) => x.name), recipesLeftOut: withRecipes ? rows.slice(recipes.length).map((x) => x.name) : [],
      recipesWithNotes: included.filter((x) => x.notes?.trim()).map((x) => x.name) });
  });
  return r;
}
