// CoffeeJSON (https://coffeejson.org): opening a recipe someone sent (file or share link) as a draft, and sharing one.
// Fictional recipes only. Grinder conversions use tests/fixtures/spec-grinders.json, not library values.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-cj-"));
process.env.DATA_DIR = tmp;
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));

const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { loadCatalog } = await import("../dist/server/catalog.js");
const { decodeCoffeeJsonInput, coffeeJsonLink } = await import("../dist/server/routes-coffeejson.js");
const { COFFEEJSON_ID, readCoffeeJson, pickLocale, toCoffeeJson, beanElement, bagToCoffeeJson, recipeBase, recipeElement, CoffeeJsonError } = await import("../dist/shared/coffeejson.js");
const { registryLookup, cjVocab } = await import("../dist/server/routes-coffeejson.js");
const { convertSetting } = await import("../dist/shared/grind.js");
const { versionMatch } = await import("../dist/shared/variants.js");
const spec = JSON.parse(fs.readFileSync(new URL("./fixtures/spec-grinders.json", import.meta.url)));

const doc = (recipe, extra = {}) => ({ coffeejson: "1.3", recipes: [recipe], ...extra });
const link = (obj, compress = true, host = "https://example.org/r") => {
  const json = Buffer.from(JSON.stringify(obj));
  return `${host}?d=${(compress ? zlib.deflateSync(json) : json).toString("base64url")}`;
};
const V60 = {
  title: "Morning Cone", method: "pour_over", brewer: { id: "hario-v60", label: "Hario V60" },
  coffee: { value: 15, unit: "gram" }, water: { value: 250, unit: "gram" }, water_temp: { value: 94, unit: "celsius" },
  grind: { grinder: { id: "1zpresso-zp6", label: "1Zpresso ZP6" }, setting: "5.0 rotations", size: "medium_fine" },
  steps: [
    { kind: "prep", instruction: "rinse the filter" },
    { kind: "bloom", at_s: 0, to_water: { value: 40, unit: "gram" }, instruction: "swirl" },
    { at_s: 45, to_water: { value: 150, unit: "gram" } },
    { at_s: 80, to_water: { value: 250, unit: "gram" }, action_duration_s: 20 },
    { kind: "stir" },
  ],
  finish_s: 200,
  author: { name: "A. Example", url: "https://example.org/a" },
};

test("the gear library's CoffeeJSON ids are registry ids; grinders sharing one each name another version", () => {
  const cat = loadCatalog(undefined, true);
  const seen = new Map();
  for (const g of cat.gear) {
    if (g.coffeejsonId === undefined) continue;
    assert.match(g.coffeejsonId, COFFEEJSON_ID, g.id);
    if (g.type !== "grinder") continue;
    const others = seen.get(g.coffeejsonId) ?? [];
    for (const o of others) assert.equal(versionMatch(o.variants, g.variants), "different", `${g.id} and ${o.id} both say ${g.coffeejsonId}`);
    seen.set(g.coffeejsonId, [...others, g]);
  }
  assert.ok(seen.size >= 40);
});

test("share links: any http(s) host, plain or zlib, size-capped, and nothing else", () => {
  const d = doc({ title: "Tiny", coffee: { value: 15, unit: "gram" }, water: { value: 250, unit: "gram" } });
  assert.deepEqual(decodeCoffeeJsonInput(link(d)), d);
  assert.deepEqual(decodeCoffeeJsonInput(link(d, false, "http://other.example/x/y")), d);
  assert.deepEqual(decodeCoffeeJsonInput("﻿" + JSON.stringify(d)), d, "a file's text, BOM dropped");
  // A smaller zlib window starts with another byte: the low nibble is what counts.
  const small = zlib.deflateSync(Buffer.from(JSON.stringify(d)), { windowBits: 9 });
  assert.notEqual(small[0], 0x78);
  assert.deepEqual(decodeCoffeeJsonInput(`https://x.example/r?d=${small.toString("base64url")}`), d);
  const fails = (input, kind) => assert.throws(() => decodeCoffeeJsonInput(input), (e) => e instanceof CoffeeJsonError && e.kind === kind, input.slice(0, 60));
  fails("javascript:alert(1)//?d=eyJ9", "not_http");
  fails("not a link", "not_a_url");
  fails("https://coffeejson.org/r", "no_payload");
  fails("https://coffeejson.org/r?d=ab$cd", "malformed_base64");
  fails(`https://coffeejson.org/r?d=${Buffer.from("[1,2]").toString("base64url")}`, "unrecognized_encoding");
  // A compressed bomb stops at the cap instead of inflating.
  const big = zlib.deflateSync(Buffer.from(JSON.stringify({ coffeejson: "1.3", recipes: [{ title: "x".repeat(20000) }] })));
  assert.ok(big.length < 1000);
  fails(`https://coffeejson.org/r?d=${big.toString("base64url")}`, "too_large");
  // A link Brewlab makes reads back; one too long for a link gives none (the file still works).
  assert.deepEqual(decodeCoffeeJsonInput(coffeeJsonLink(d)), d);
  assert.match(coffeeJsonLink(d), /^https:\/\/coffeejson\.org\/r\?d=[A-Za-z0-9_-]+$/);
  assert.equal(coffeeJsonLink({ notes: "x".repeat(9000) }), null);
});

test("amounts and settings: 1 mL of water is 1 g, 0 reads as missing, a bare number is a grind setting", () => {
  const zp6 = { ...spec.zp6, id: "z", type: "grinder", coffeejsonId: "1zpresso-zp6" };
  const read = (r) => readCoffeeJson(doc({ title: "T", method: "pour_over", coffee: { value: 15, unit: "gram" }, ...r }), { gear: [zp6], libraryGrinder: () => null }).recipes[0];
  let x = read({ water: { value: 225, unit: "milliliter" }, water_temp: { value: 92, unit: "celsius" } });
  assert.equal(x.draft.waterG, 225);
  assert.ok(!x.warnings.some((w) => /mL|millilit/.test(w)), x.warnings.join(" | "));
  // 0 g of water is no water: the ratio gives it. 0 °C is a temperature.
  x = read({ water: { value: 0, unit: "gram" }, ratio: 16, water_temp: { value: 0, unit: "celsius" }, steps: [{ at_s: 0, to_water: { value: 0, unit: "gram" } }] });
  assert.deepEqual([x.draft.waterG, x.draft.tempC, x.draft.steps[0].targetWaterG], [240, 0, null]);
  assert.equal(read({ coffee: { value: 0, unit: "gram" } }).draft.doseG, null);
  x = read({ grind: { grinder: { id: "1zpresso-zp6" }, setting: 5 } });
  assert.equal(x.draft.grindSetting, 5);
  assert.match(x.statedGrind, /, 5$/);
});

test("a grinder's version: another one never matches, a missing one matches with a note", () => {
  const base = { ...spec.zp6, type: "grinder", coffeejsonId: "example-mill" };
  const gen1 = { ...base, id: "one", name: "Mill One", variants: ["Gen 1"] }, gen2 = { ...base, id: "two", name: "Mill Two", variants: ["Gen 2"] };
  const plain = { ...base, id: "plain", name: "Mill", variants: null };
  const read = (gear, variant, lib = null) => readCoffeeJson(doc({ title: "T", method: "pour_over", coffee: { value: 15, unit: "gram" },
    grind: { grinder: { id: "example-mill", label: "Example Mill", ...(variant ? { variant } : {}) }, setting: "5" } }), { gear, libraryGrinder: () => lib }).recipes[0];
  const note = (x) => x.warnings.filter((w) => /version/.test(w)).join(" | ");
  let x = read([gen1], "Gen 2");
  assert.equal(x.draft.grindSetting, null);
  assert.match(note(x), /Gen 2 version, not the same as Mill One \(Gen 1\)/);
  assert.equal(read([], "Gen 2", gen1).draft.grindSetting, null);
  const other = { ...spec.zp6, id: "o", name: "Other", type: "grinder" };
  assert.equal(read([other], "Gen 2", gen1).grind[0].setting, null, "nor is it converted from the other version's ranges");
  // Written differently, it's still the same version; of two, the one that matches.
  x = read([gen1, gen2], "GEN-2");
  assert.deepEqual([x.draft.grinderId, x.draft.grindSetting, note(x)], ["two", 5, ""]);
  x = read([plain], "Gen 2");
  assert.equal(x.draft.grindSetting, 5);
  assert.match(note(x), /Mill doesn't say which version/);
  x = read([gen1], null);
  assert.equal(x.draft.grindSetting, 5);
  assert.match(note(x), /took it as Mill One \(Gen 1\)/);
  assert.equal(note(read([{ ...gen1, variants: ["Gen 1", "Gen 2"] }], null)), "", "one entry for both versions needs no note");
  assert.equal(note(read([plain], null)), "");
});

test("installed library grinders get the library's version once; a cleared one stays cleared", async () => {
  const { fillGearCoffeeJson } = await import("../dist/server/seed.js");
  const db = openDb(path.join(tmp, "versions.db"));
  const add = db.prepare("INSERT INTO gear_items (id, name, type, catalogId, coffeejsonId, variants, createdAt, updatedAt) VALUES (?, ?, 'grinder', 'fellow-ode', 'fellow-ode', ?, '', '')");
  add.run("a", "A", null); add.run("b", "B", "[]"); add.run("c", "C", '["Mine"]');
  fillGearCoffeeJson(db);
  assert.deepEqual(db.prepare("SELECT variants FROM gear_items WHERE id IN ('a','b','c') ORDER BY id").all().map((r) => r.variants), ['["Gen 1"]', "[]", '["Mine"]']);
  db.close();
});

test("API: a recipe opens as a draft with your gear; your grinder's setting is read, another one's converted; then shared back", async () => {
  const db = openDb(path.join(tmp, "brewlab.db"));
  const { app } = createApp(db);
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
  };
  const read = async (input) => call("POST", "/api/coffeejson/read", { text: typeof input === "string" ? input : JSON.stringify(input) });
  try {
    // Gear: the id is checked, "" means none, and library gear brings the library's.
    assert.equal((await call("POST", "/api/gear", { name: "Bad", type: "brewer", coffeejsonId: "Hario V60!" })).status, 400);
    const zp6 = (await call("POST", "/api/gear", { ...spec.zp6, name: "Test ZP6", type: "grinder", coffeejsonId: " 1zpresso-zp6 " })).body;
    assert.equal(zp6.coffeejsonId, "1zpresso-zp6");
    const k6 = (await call("POST", "/api/gear", { ...spec.k6, name: "Test K6", type: "grinder", coffeejsonId: "" })).body;
    assert.equal(k6.coffeejsonId, "");
    const cone = (await call("POST", "/api/gear/from-catalog", { catalogId: "hario-v60-02" })).body;
    assert.equal(cone.coffeejsonId, "hario-v60");
    // Saving without the field keeps it.
    const { coffeejsonId: _cj, ...withoutId } = cone;
    assert.equal((await call("PUT", `/api/gear/${cone.id}`, withoutId)).body.coffeejsonId, "hario-v60");

    // The sender used a ZP6 at 5.0 rotations: yours reads it, your K6 gets it converted (the worked example: 90 clicks).
    let r = await read(doc(V60));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    let x = r.body.recipes[0];
    assert.equal(x.draft.name, "Morning Cone");
    assert.deepEqual([x.draft.method, x.draft.brewerId, x.draft.doseG, x.draft.waterG, x.draft.tempC], ["pourover", cone.id, 15, 250, 94]);
    assert.deepEqual([x.draft.grinderId, x.draft.grindSetting], [zp6.id, 5]);
    assert.deepEqual(x.grind.map((o) => [o.name, o.setting, o.how]), [["Test K6", 90, "converted"], ["Test ZP6", 5, "same"]]);
    assert.equal(x.statedGrind, "1Zpresso ZP6, 5.0 rotations", "a registry id shows the registry's name");
    // Steps in order; prep before the timer goes to the notes; an untimed step stays untimed (and is flagged); finish_s is the target time.
    assert.deepEqual(x.draft.steps.map((s) => [s.label, s.atSec, s.targetWaterG]), [["Bloom to 40g", 0, 40], ["Pour 1 to 150g", 45, 150], ["Pour 2 to 250g", 80, 250], ["Stir", null, null]]);
    assert.equal(x.draft.targetSec, 200);
    assert.equal(x.draft.steps[2].detail, "over 20 s");
    assert.match(x.draft.notes, /^Before you start:\n- Prep: rinse the filter/);
    assert.match(x.draft.notes, /Grind in the recipe: 1Zpresso ZP6, 5\.0 rotations\./);
    assert.match(x.draft.notes, /Grind size in the recipe: medium-fine\./);
    assert.match(x.draft.notes, /Recipe by A\. Example \(https:\/\/example\.org\/a\)\./);
    assert.ok(x.warnings.some((w) => /One step has no start time/.test(w)));

    // Without a ZP6 of your own, Brewlab converts from the library's ZP6 (same numbers convertSetting gives).
    db.prepare("UPDATE gear_items SET coffeejsonId='' WHERE id=?").run(zp6.id);
    x = (await read(doc(V60))).body.recipes[0];
    const libZp6 = (await call("GET", "/api/catalog/gear/zp6")).body;
    const want = convertSetting(5, libZp6, (await call("GET", "/api/gear")).body.find((g) => g.id === k6.id), "pourover");
    assert.equal(want.ok, true);
    assert.deepEqual(x.grind.find((o) => o.grinderId === k6.id), { grinderId: k6.id, name: "Test K6", setting: want.value, how: "converted", note: want.warning ?? (want.clamped ? "Limited to Test K6's dial." : null) });
    db.prepare("UPDATE gear_items SET coffeejsonId='1zpresso-zp6' WHERE id=?").run(zp6.id);

    // Units: ounces, Fahrenheit windows, millilitres (1 g each) — each derived value is said.
    x = (await read(link(doc({ title: "US Style", coffee: { value: 1, unit: "ounce" }, water: { value: 450, unit: "milliliter" },
      water_temp: { min: 195, max: 205, unit: "fahrenheit" }, steps: [{ at_s: 0, to_water: { value: 450, unit: "milliliter" } }] })))).body.recipes[0];
    assert.equal(x.draft.doseG, 28.3);
    assert.equal(x.draft.tempC, 93.3);
    assert.equal(x.draft.waterG, 450);
    assert.equal(x.draft.steps[0].label, "Pour to " + x.draft.waterG + "g");
    assert.ok(x.warnings.some((w) => /Temperature: 93\.3 °C is the middle of 195–205 °F/.test(w)), x.warnings.join(" | "));
    // Ratio instead of water; an unknown unit is absent, never guessed; an unknown method is "other".
    x = (await read(doc({ title: "Ratio", coffee: { value: 20, unit: "gram" }, ratio: 16, method: "levitation", water_temp: { value: 90, unit: "kelvin" } }))).body.recipes[0];
    assert.deepEqual([x.draft.waterG, x.draft.tempC, x.draft.method], [320, null, null]);
    assert.ok(x.warnings.some((w) => /Water: 320 g worked out from the recipe's 1:16 ratio/.test(w)));
    assert.ok(x.warnings.some((w) => /temperature was left out/.test(w)));
    // Espresso: dose in, yield out (Brewlab keeps the yield as the water).
    x = (await read(doc({ title: "Shot", method: "espresso", basis: "yield", coffee: { value: 18, unit: "gram" }, yield: { value: 36, unit: "gram" } }))).body.recipes[0];
    assert.deepEqual([x.draft.method, x.draft.doseG, x.draft.waterG], ["espresso", 18, 36]);

    // Refused plainly, with the format's failure kind.
    r = await read({ coffeejson: "2.0", recipes: [{ title: "Future" }] });
    assert.deepEqual([r.status, r.body.kind], [400, "unsupported_version"]);
    assert.match(r.body.error, /newer version/);
    assert.equal((await read({ hello: 1 })).body.kind, "not_a_document");
    assert.equal((await read({ coffeejson: "1.3", tastings: [{ rating: 4 }] })).body.kind, "empty_document");
    assert.equal((await read({ coffeejson: "1.3", recipes: [null] })).body.kind, "empty_document");
    assert.equal((await read("{oops")).body.kind, "not_json");

    // Share: your recipe as CoffeeJSON (gear by id, default step names left out), and it opens again the same.
    const saved = (await call("POST", "/api/recipes", { ...x.draft, ...(await read(doc(V60))).body.recipes[0].draft, steps: (await read(doc(V60))).body.recipes[0].draft.steps.map((s) => ({ ...s, atSec: s.atSec ?? 100 })) })).body;
    r = await call("GET", `/api/recipes/${saved.id}/coffeejson`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const out = r.body.document;
    assert.equal(out.coffeejson, "1.4");
    assert.equal(out.generator.name, "Brewlab");
    const rec = out.recipes[0];
    // A registry id goes with the registry's name (never the person's own name for it), and no brand/model.
    assert.deepEqual(rec.brewer, { id: "hario-v60", label: "Hario V60", variant: "02" });
    assert.deepEqual(rec.grind, { grinder: { id: "1zpresso-zp6", label: "1Zpresso ZP6" }, setting: "5.0 rotations" });
    assert.deepEqual(rec.steps.slice(0, 3), [{ kind: "bloom", at_s: 0, to_water: { value: 40, unit: "gram" }, instruction: "swirl" }, { at_s: 45, to_water: { value: 150, unit: "gram" } }, { at_s: 80, to_water: { value: 250, unit: "gram" }, instruction: "over 20 s" }]);
    assert.equal(rec.finish_s, 200);
    assert.equal(r.body.filename, "morning-cone.json");
    const back = (await read(r.body.link)).body.recipes[0];
    assert.deepEqual([back.draft.doseG, back.draft.waterG, back.draft.tempC, back.draft.grindSetting, back.draft.brewerId], [15, 250, 94, 5, cone.id]);
    assert.deepEqual(back.draft.steps.map((s) => [s.atSec, s.targetWaterG]), saved.steps.map((s) => [s.atSec, s.targetWaterG ?? null]));
    // Custom gear goes as custom, by name; nothing about the person goes in.
    const k6Recipe = (await call("POST", "/api/recipes", { name: "K6 Cup", doseG: 15, waterG: 250, grinderId: k6.id, grindSetting: 90, method: "pourover", steps: [] })).body;
    const k6Out = (await call("GET", `/api/recipes/${k6Recipe.id}/coffeejson`)).body.document.recipes[0];
    assert.deepEqual(k6Out.grind, { grinder: { id: "custom", label: "Test K6" }, setting: "90 clicks" });
    assert.equal(k6Out.author, undefined);
    // Gear no longer used is still what the recipe was made for.
    db.prepare("UPDATE gear_items SET retiredDate='2026-01-01' WHERE id=?").run(k6.id);
    assert.deepEqual((await call("GET", `/api/recipes/${k6Recipe.id}/coffeejson`)).body.document.recipes[0].grind, k6Out.grind);
    assert.equal((await call("GET", "/api/recipes/999999/coffeejson")).status, 404);
  } finally { server.close(); db.close(); }
});

/* ---------------- the format's own conformance corpus (tests/fixtures/coffeejson, CC0 from coffeejson.org) ---------------- */

const CJ = new URL("./fixtures/coffeejson/", import.meta.url);
const cjFile = (f) => JSON.parse(fs.readFileSync(new URL(f, CJ), "utf8"));
const libCtx = () => ({ gear: [], libraryGrinder: () => null, registry: registryLookup(), vocab: cjVocab(), langs: ["en"], countryName: (c) => new Intl.DisplayNames(["en"], { type: "region" }).of(c) });

test("scan vectors: every link decodes to its document, or fails with the format's failure kind", () => {
  const { vectors } = cjFile("scan-vectors.json");
  assert.equal(vectors.length, 44);
  for (const v of vectors) {
    const name = v.name ?? v.id;
    if (v.expect === "document") {
      const d = decodeCoffeeJsonInput(v.url ?? v.input);
      assert.deepEqual(d, v.document, name);
      assert.doesNotThrow(() => readCoffeeJson(d, libCtx()), name); // and opens
    } else {
      // Decoding and the envelope are one pipeline for a link: either step may be where it fails.
      let kind = null;
      try { readCoffeeJson(decodeCoffeeJsonInput(v.url ?? v.input), libCtx()); } catch (e) { kind = e.kind; }
      assert.equal(kind, v.kind, name);
    }
  }
});

test("a file with a byte-order mark opens", () => {
  const raw = fs.readFileSync(new URL("bom-prefixed-file.json", CJ), "utf8");
  assert.ok(raw.startsWith("﻿"));
  assert.doesNotThrow(() => readCoffeeJson(decodeCoffeeJsonInput(raw), libCtx()));
});

test("every valid fixture opens: its coffees as bags, its recipes as drafts", () => {
  const files = fs.readdirSync(new URL("valid/", CJ)).filter((f) => f.endsWith(".json"));
  assert.ok(files.length >= 50);
  for (const f of files) {
    const doc = cjFile(`valid/${f}`);
    const out = readCoffeeJson(doc, libCtx());
    assert.equal(out.beans.length, Math.min((doc.beans ?? []).length, 50), f);
    assert.equal(out.recipes.length, Math.min((doc.recipes ?? []).length, 50), f);
    for (const b of out.beans) assert.ok(b.draft.name, f);
    for (const r of out.recipes) assert.ok(r.draft.name, f);
  }
});

test("the gear library's CoffeeJSON ids are all in CoffeeJSON's registry (current ids, not former ones)", () => {
  const reg = registryLookup();
  for (const g of loadCatalog(undefined, true).gear) {
    if (!g.coffeejsonId) continue;
    assert.equal(reg(g.coffeejsonId)?.id, g.coffeejsonId, g.id);
  }
  // A former id (an alias) reads as the current one.
  const reg2 = JSON.parse(fs.readFileSync(new URL("../catalog/coffeejson-gear.json", import.meta.url)));
  const aliased = reg2.gear.find((e) => e.aliases?.length);
  assert.equal(reg(aliased.aliases[0]).id, aliased.id);
});

/* ---------------- what Brewlab writes passes the format's own schemas (the producer gate) ---------------- */

const { default: Ajv2020 } = await import("ajv/dist/2020.js");
const { default: addFormats } = await import("ajv-formats");
const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
const runtimeSchema = ajv.compile(cjFile("coffeejson-1.0.schema.json"));
const authoringSchema = ajv.compile(cjFile("coffeejson-1.0.authoring.schema.json"));
/** Fresh documents pass both schemas; one carrying what came in only the runtime one (members the authoring schema doesn't know ride along, as the format asks). */
const valid = (doc, what, carriedIn = false) => {
  for (const [name, v] of carriedIn ? [["runtime", runtimeSchema]] : [["runtime", runtimeSchema], ["authoring", authoringSchema]])
    assert.ok(v(doc), `${what} fails the ${name} schema: ${ajv.errorsText(v.errors)}\n${JSON.stringify(doc).slice(0, 600)}`);
};

test("documents Brewlab writes pass CoffeeJSON's runtime and authoring schemas, fresh and after a round trip", () => {
  const gen = { name: "Brewlab", version: "0.0.0" };
  const ctx = { registry: registryLookup() };
  const reg = registryLookup();
  const cone = { id: "g1", name: "My cone", type: "brewer", coffeejsonId: "hario-v60", variants: ["02"] };
  const mill = { id: "g2", name: "My mill", type: "grinder", coffeejsonId: "1zpresso-zp6", units: "rotations" };
  const recipe = {
    name: "Café Ünïcode", method: "pourover", doseG: 15, waterG: 250, tempC: 94, grindSetting: 5,
    steps: [{ label: "Bloom to 40g", detail: "swirl", targetWaterG: 40, atSec: 0 }, { label: "Pour 1 to 250g", detail: null, targetWaterG: 250, atSec: 45 }, { label: "Finish", detail: null, targetWaterG: null, atSec: 180 }],
    notes: "Bright.", brewerId: "g1", grinderId: "g2",
  };
  valid(toCoffeeJson(recipe, { brewer: cone, brewerName: null, grinder: mill, grinderName: null }, gen, ctx), "a recipe");
  valid(toCoffeeJson({ ...recipe, method: "espresso", waterG: 36, steps: [] }, { brewer: null, brewerName: "Lever machine", grinder: null, grinderName: "Hand mill" }, gen, ctx), "a shot");
  // A bag, plain and with its recipe; tasting notes as the roaster's, or not.
  const bag = { name: "Kiambu Peaberry", roaster: "Example Roastery", origin: "Kenya", processMethod: "Anaerobic natural", roastLevel: "Medium-light", roastDate: "2026-11-30", url: "https://example.com/kp", tastingNotes: ["blackcurrant", "tomato"] };
  for (const roasterNotes of [true, false]) {
    const { bean } = beanElement(bag, cjVocab(), { roasterNotes });
    valid(bagToCoffeeJson(bean, [recipeElement(recipe, { brewer: cone, brewerName: null, grinder: mill, grinderName: null }, ctx)], gen), "a bag with its recipe");
  }
  // Every valid fixture, opened and shared again unchanged, still passes (what came in rides along).
  for (const f of fs.readdirSync(new URL("valid/", CJ)).filter((x) => x.endsWith(".json"))) {
    const doc = cjFile(`valid/${f}`);
    const out = readCoffeeJson(doc, { ...libCtx(), langs: [] });
    for (const r of out.recipes) {
      if (r.draft.doseG == null || r.draft.waterG == null) continue;
      const again = toCoffeeJson(r.draft, { brewer: null, brewerName: r.draft.brewerName, grinder: null, grinderName: r.draft.grinderName }, gen, ctx, r.carried);
      valid(again, `${f} → ${r.draft.name}`, true);
    }
    for (const b of out.beans) valid(bagToCoffeeJson(beanElement(b.draft, cjVocab(), { roasterNotes: true }, b.carried).bean, [], gen), `${f} → ${b.draft.name}`, true);
  }
  assert.ok(reg("hario-v60"));
});

/* ---------------- the format's reading rules ---------------- */

test("coffees: origin, process, roast, rest and the roaster's words map to the bag; claims stay claims", () => {
  const bean = {
    id: "kp", name: "Kiambu Peaberry", roaster: { name: "Example Roastery", url: "https://example.com" }, url: "https://example.com/kp",
    origin: { type: "single", items: [{ country: "KE", region: "Kiambu", name: "Gatomboya", producers: [{ name: "Kiambu Growers", role: "cooperative" }], altitude: { min: 1700, max: 1900, unit: "meter" } }] },
    process: ["anaerobic", "natural"], roast_level: "light_medium", roast_agtron: 62, roast_date: "2026-11-30", rest_days: { min: 7, max: 40 },
    varietals: ["SL28", "SL34"], certifications: ["organic"], decaf: false, roaster_notes: ["blackcurrant", "tomato"],
    description: "Juicy and bright.", preferred_extraction: "filter", future_member: { anything: true },
  };
  const out = readCoffeeJson({ coffeejson: "1.3", beans: [bean] }, libCtx());
  const b = out.beans[0];
  assert.deepEqual(
    [b.draft.name, b.draft.roaster, b.draft.origin, b.draft.processMethod, b.draft.roastLevel, b.draft.roastDate, b.draft.url, b.draft.restWindow],
    ["Kiambu Peaberry", "Example Roastery", "Kenya", "Anaerobic natural", "Medium-light", "2026-11-30", "https://example.com/kp", { rest: 7, peakEnd: 40 }]);
  assert.deepEqual(b.draft.tastingNotes, ["blackcurrant", "tomato"]);
  // The one origin's producers, altitude and varietals are the bag's own fields now, not notes.
  assert.deepEqual([b.draft.producer, b.draft.elevationLow, b.draft.elevationHigh, b.draft.variety, b.draft.species, b.draft.components], ["Kiambu Growers (cooperative)", 1700, 1900, "SL28, SL34", null, null]);
  assert.doesNotMatch(b.draft.notes, /Produced by|Altitude:|Varietals:/);
  for (const line of [/Example Roastery says: “Juicy and bright\.”/, /Tasting notes are Example Roastery's\./, /Region: Kiambu\./, /Lot: Gatomboya\./,
    /Agtron: 62 \(the roaster's\)\./,
    /Certifications the roaster states \(not checked\): organic\./, /Roasted for filter/, /Rest: the roaster says brew it 7–40 days after roasting\./])
    assert.match(b.draft.notes, line);
  // One end of a rest window: nothing is assumed about the other end.
  const one = readCoffeeJson({ coffeejson: "1.3", beans: [{ name: "A", rest_days: { min: 14 } }] }, libCtx()).beans[0];
  assert.equal(one.draft.restWindow, null);
  assert.match(one.draft.notes, /from 14 days after roasting/);
  // A region the Stash has its own word for; a blend; an unknown roast level is ignored; a nameless coffee is named and said so.
  assert.equal(readCoffeeJson({ coffeejson: "1.3", beans: [{ name: "S", origin: { items: [{ country: "ID", region: "Sumatra" }] }, roast_level: "nordic" }] }, libCtx()).beans[0].draft.origin, "Indonesia (Sumatra)");
  const bl = readCoffeeJson({ coffeejson: "1.3", beans: [{ name: "House", origin: { type: "blend", items: [{ country: "BR", percentage: 60 }, { country: "CO", percentage: 40 }] }, roast_level: "nordic" }] }, libCtx()).beans[0];
  assert.deepEqual([bl.draft.origin, bl.draft.roastLevel], ["Blend (several origins)", null]);
  assert.deepEqual(bl.draft.components.map((c) => [c.origin, c.pct]), [["Brazil", 60], ["Colombia", 40]]);
  const nameless = readCoffeeJson({ coffeejson: "1.3", beans: [{ roaster: { name: "Example Roastery" } }] }, libCtx()).beans[0];
  assert.equal(nameless.draft.name, "Example Roastery");
  assert.ok(nameless.warnings.some((w) => /doesn't name the coffee/.test(w)));
});

test("which coffee a recipe is for: its bean_ref, even broken; else the only coffee; never a guess", () => {
  const R = (extra) => ({ title: "R", coffee: { value: 15, unit: "gram" }, water: { value: 250, unit: "gram" }, ...extra });
  let out = readCoffeeJson({ coffeejson: "1.3", beans: [{ name: "Only" }], recipes: [R(), R({ recommended: true })] }, libCtx());
  assert.deepEqual(out.recipes.map((r) => [r.bean, r.draft.coffee, r.recommended]), [[0, "Only", false], [0, "Only", true]]);
  out = readCoffeeJson({ coffeejson: "1.3", beans: [{ id: "a", name: "A" }, { id: "b", name: "B" }, { id: "d", name: "D1" }, { id: "d", name: "D2" }],
    recipes: [R({ bean_ref: "b" }), R(), R({ bean_ref: "zz" }), R({ bean_ref: "d" }), R({ bean_ref: "B" })] }, libCtx());
  assert.deepEqual(out.recipes.map((r) => r.bean), [1, null, null, null, null], "exact, case-sensitive; a duplicated id resolves to nothing");
  // A broken reference doesn't fall back to the only coffee.
  out = readCoffeeJson({ coffeejson: "1.3", beans: [{ id: "a", name: "A" }], recipes: [R({ bean_ref: "nope" })] }, libCtx());
  assert.equal(out.recipes[0].bean, null);
  // Tastings are counted, not opened; generator changes nothing.
  out = readCoffeeJson({ coffeejson: "1.9", generator: { name: "Other App", version: "2" }, recipes: [R()], tastings: [{ rating: 4 }] }, libCtx());
  assert.equal(out.tastings, 1);
  assert.equal(out.generator, "Other App 2");
  assert.ok(out.warnings.some((w) => /a tasting/.test(w)));
});

test("steps: a step pours when it has a time and water, whatever its kind; derived values are said; additions shown", () => {
  const out = readCoffeeJson({ coffeejson: "1.3", recipes: [{
    title: "Iced", coffee: { min: 14, max: 16, unit: "gram" }, water: { value: 160, unit: "gram" }, ratio: 10, basis: "volume",
    steps: [{ kind: "wait", at_s: 0, to_water: { value: 50, unit: "gram" } }, { kind: "levitate", at_s: 30 }, { to_water: { value: 160, unit: "gram" } }],
    additions: [{ type: "ice", amount: { value: 90, unit: "gram" }, note: "in the carafe" }, { type: "milk", temperature: { value: 60, unit: "celsius" } }],
  }] }, libCtx()).recipes[0];
  assert.deepEqual(out.draft.steps.map((s) => [s.label, s.atSec, s.targetWaterG, s.detail]), [["Wait", 0, 50, null], ["Step", 30, null, null], ["Pour", null, null, "to 160 g"]]);
  assert.equal(out.draft.doseG, 15);
  assert.ok(out.warnings.some((w) => /Coffee: 15 g is the middle of 14–16 g.*isn't the recipe's own number/.test(w)));
  assert.ok(out.warnings.some((w) => /ratio \(1:10\) doesn't match its amounts/.test(w)), "an unknown basis is read from what's there; amounts win over the ratio");
  assert.match(out.draft.notes, /Iced\. Add: ice 90 g \(in the carafe\); milk at 60 °C\./);
});

test("translations: the publisher's own, picked by BCP-47 lookup; steps only when they line up", () => {
  assert.equal(pickLocale(["en", "fr"], "ja", ["en-US"]), "en");
  assert.equal(pickLocale(["en"], "ja", ["ja-JP", "en"]), null, "the document's own language comes first");
  assert.equal(pickLocale(["zh-Hant"], "ja", ["zh-Hant-TW"]), "zh-Hant");
  assert.equal(pickLocale(["en"], "ja", ["de"]), null);
  const r = { title: "四六", lang: "ja", coffee: { value: 20, unit: "gram" }, water: { value: 300, unit: "gram" },
    steps: [{ at_s: 0, to_water: { value: 60, unit: "gram" }, instruction: "一投目" }, { at_s: 45, to_water: { value: 300, unit: "gram" }, instruction: "二投目" }],
    localizations: { en: { title: "Four Six", steps: [{ instruction: "first" }, {}] }, fr: { title: "Quatre Six", steps: [{ instruction: "premier" }] } } };
  let x = readCoffeeJson({ coffeejson: "1.3", recipes: [r] }, { ...libCtx(), langs: ["en-GB"] }).recipes[0];
  assert.deepEqual([x.draft.name, x.draft.steps[0].detail, x.draft.steps[1].detail], ["Four Six", "first", "二投目"]);
  x = readCoffeeJson({ coffeejson: "1.3", recipes: [r] }, { ...libCtx(), langs: ["fr"] }).recipes[0];
  assert.deepEqual([x.draft.name, x.draft.steps[0].detail], ["Quatre Six", "一投目"]);
  assert.ok(x.warnings.some((w) => /don't line up/.test(w)));
});

test("shared again, an opened recipe sends what came in; only what you changed is replaced", () => {
  const gen = { name: "Brewlab", version: "0.0.0" };
  const ctx = { registry: registryLookup() };
  const r = { id: "r1", title: "Window", lang: "en", bean_ref: "x", coffee: { min: 14, max: 16, unit: "gram" }, water: { value: 250, unit: "milliliter" },
    water_temp: { value: 94, unit: "celsius" }, grind: { setting: "medium", size: "medium_fine", microns_approx: 700 }, author: { name: "A. Example" },
    based_on: "https://example.com/w", localizations: { fr: { title: "Fenêtre" } }, future_member: 1, ext: { "app.example": { k: 1 } },
    steps: [{ at_s: 0, to_water: { value: 250, unit: "milliliter" } }] };
  const x = readCoffeeJson({ coffeejson: "1.3", recipes: [r] }, libCtx()).recipes[0];
  const gear = { brewer: null, brewerName: null, grinder: null, grinderName: null };
  const same = toCoffeeJson(x.draft, gear, gen, ctx, x.carried).recipes[0];
  const { bean_ref: _b, ...rest } = r;
  assert.deepEqual(same, rest, "unchanged: exactly what came in, less the coffee reference");
  // A new name replaces the title and drops its translations; everything else stays, the language too.
  const renamed = toCoffeeJson({ ...x.draft, name: "My window" }, gear, gen, ctx, x.carried).recipes[0];
  assert.equal(renamed.title, "My window");
  assert.equal(renamed.localizations, undefined);
  assert.equal(renamed.lang, "en");
  assert.deepEqual([renamed.coffee, renamed.water, renamed.future_member, renamed.ext, renamed.author], [r.coffee, r.water, 1, r.ext, r.author]);
  // A new dose replaces coffee (and a ratio, which would no longer match), not the sender's water; a new grind setting keeps the sender's size and microns.
  const redosed = toCoffeeJson({ ...x.draft, doseG: 18, grindSetting: 22, grinderName: "Hand mill" }, { ...gear, grinderName: "Hand mill" }, gen, ctx, x.carried).recipes[0];
  assert.deepEqual(redosed.coffee, { value: 18, unit: "gram" });
  assert.deepEqual(redosed.water, r.water);
  assert.deepEqual(redosed.grind, { setting: "22", size: "medium_fine", microns_approx: 700, grinder: { id: "custom", label: "Hand mill" } });
  assert.deepEqual(redosed.localizations, r.localizations, "numbers changed, not wording");
});

test("API: a coffee opens matched to your Stash; its recipes link to it; a bag shares without anything personal", async () => {
  const db = openDb(path.join(tmp, "brewlab.db"));
  const { app } = createApp(db);
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
  };
  try {
    // Capitalised notes, a translation and a link the server tidies (trailing slash): saved unchanged, all go on as they came.
    const docIn = { coffeejson: "1.3", beans: [{ name: "Gatomboya AA", roaster: { name: "Example Roastery" }, url: "https://example.com", roast_level: "light", roaster_notes: ["Lime", "Brown Sugar"], rest_days: { min: 7, max: 30 }, origin: { items: [{ country: "KE" }] }, varietals: ["SL28"], lang: "en", localizations: { de: { name: "Gatomboya AA (DE)" } } }],
      recipes: [{ title: "Bag Cup", recommended: true, coffee: { value: 15, unit: "gram" }, water: { value: 250, unit: "gram" }, steps: [{ at_s: 0, to_water: { value: 250, unit: "gram" } }] }] };
    let r = await call("POST", "/api/coffeejson/read", { text: JSON.stringify(docIn), langs: ["en-US", "<script>"] });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.beans[0].existing, null);
    assert.equal(r.body.recipes[0].draft.coffee, "Gatomboya AA");
    // Add it to the Stash as opened (with what came in), then it's matched.
    const b = r.body.beans[0];
    const bag = (await call("POST", "/api/inventory", { ...b.draft, amountG: 250, price: 21, purchaseDate: "2026-12-01", coffeejson: b.carried })).body;
    assert.equal(bag.fromCoffeeJson, true, JSON.stringify(bag).slice(0, 300));
    assert.equal(bag.coffeejson, undefined, "the kept element isn't sent with the bag");
    const imported = (await call("POST", "/api/coffeejson/read", { text: JSON.stringify({
      coffeejson: "1.3", beans: [{ name: "Example Decaffeinated Lot", decaf: true }],
    }) })).body.beans[0];
    const importedBag = (await call("POST", "/api/inventory", { ...imported.draft, coffeejson: imported.carried })).body;
    const importedBrew = (await call("POST", "/api/brews", { inventoryId: importedBag.id, doseG: 20, waterG: 320, method: "pourover" })).body;
    assert.equal(importedBrew.caffeineMg, 10.8);
    assert.equal(importedBag.decaffeination, "decaf");
    assert.equal((await call("PUT", `/api/inventory/${importedBag.id}`, { name: "Example Corrected Lot", processMethod: "Natural", decaffeination: "ea" })).status, 200);
    const naturalDecaf = (await call("GET", `/api/inventory/${importedBag.id}/coffeejson`)).body.document.beans[0];
    assert.equal(naturalDecaf.decaf, true);
    assert.deepEqual(naturalDecaf.process, ["natural"]);
    assert.equal((await call("PUT", `/api/inventory/${importedBag.id}`, { decaffeination: "none" })).status, 200);
    const corrected = (await call("GET", "/api/brews")).body.find((brew) => brew.id === importedBrew.id);
    assert.equal(corrected.caffeineMg, 216, "correcting the bag overrides its imported decaf flag and old brew name");
    assert.deepEqual(bag.restWindow, { rest: 7, peakEnd: 30 });
    r = await call("POST", "/api/coffeejson/read", { text: JSON.stringify(docIn) });
    assert.deepEqual(r.body.beans[0].existing, { id: bag.id, name: "Gatomboya AA" });
    assert.deepEqual([r.body.recipes[0].draft.inventoryId, r.body.recipes[0].draft.coffee], [bag.id, null]);
    const x = r.body.recipes[0];
    const rec = (await call("POST", "/api/recipes", { ...x.draft, coffeejson: x.carried })).body;
    assert.equal(rec.fromCoffeeJson, true);
    // Too big to keep: refused, not cut.
    assert.equal((await call("POST", "/api/recipes", { ...x.draft, name: "Big", coffeejson: { raw: { pad: "x".repeat(70000) }, base: {} } })).status, 400);
    // Another household member's recipe for the bag isn't the sharer's to send.
    const other = db.prepare("INSERT INTO users (name, username, role, createdAt, updatedAt) VALUES ('Robin', 'robin', 'member', 't', 't')").run().lastInsertRowid;
    db.prepare("INSERT INTO recipes (name, doseG, waterG, steps, inventoryId, shared, userId, createdAt, updatedAt) VALUES ('Robin''s cup', 15, 250, '[]', ?, 1, ?, 't', 't')").run(bag.id, other);

    // Share the bag: the coffee as it came, its recipe in the same file; no size, price, dates bought or notes.
    await call("PUT", `/api/inventory/${bag.id}`, { rating: 4.5, notes: "my own notes" });
    r = await call("GET", `/api/inventory/${bag.id}/coffeejson?recipes=1&notes=1`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const out = r.body.document;
    valid(out, "a bag share", true);
    assert.deepEqual(out.beans[0], docIn.beans[0]);
    assert.equal(out.recipes.length, 1);
    assert.equal(out.recipes[0].recommended, true);
    const text = JSON.stringify({ ...out, generator: undefined }); // the app's version number could contain any digits
    for (const personal of ["250, \"unit\"", "21", "2026-12-01", "my own notes", "4.5"]) assert.ok(!text.includes(personal) || personal === "250, \"unit\"", `${personal} in ${text.slice(Math.max(0, text.indexOf(personal) - 80), text.indexOf(personal) + 40)}`);
    assert.ok(!/purchase|price|amountG|rating|my own notes/.test(text));
    assert.equal(r.body.recipeCount, 1);
    assert.deepEqual(r.body.recipeNames, ["Bag Cup"]);
    assert.equal(r.body.notesFromRoaster, true, "notes as they came in the roaster's CoffeeJSON: known to be theirs");
    await call("PUT", `/api/inventory/${bag.id}`, { restWindow: { rest: 10, peakEnd: 40 } });
    assert.deepEqual((await call("GET", `/api/inventory/${bag.id}/coffeejson`)).body.document.beans[0].rest_days, { min: 10, max: 40 });
    await call("PUT", `/api/inventory/${bag.id}`, { restWindow: null });
    assert.equal((await call("GET", `/api/inventory/${bag.id}/coffeejson`)).body.document.beans[0].rest_days, undefined);
    const insert = db.prepare("INSERT INTO recipes (name, doseG, waterG, steps, inventoryId, userId, createdAt, updatedAt) VALUES (?, 15, 250, '[]', ?, 1, 't', 't')");
    for (let i = 0; i < 50; i++) insert.run(`Fixture Cup ${i}`, bag.id);
    const capped = (await call("GET", `/api/inventory/${bag.id}/coffeejson?recipes=1`)).body;
    assert.equal(capped.recipeCount, 51);
    assert.equal(capped.recipeNames.length, 50);
    assert.equal(capped.recipesLeftOut.length, 1);
    const reopened = await call("POST", "/api/coffeejson/read", { text: JSON.stringify(capped.document) });
    assert.equal(reopened.body.recipes.length, 50);
    assert.deepEqual(reopened.body.warnings, []);
    // Tasting notes are only sent when asked for (notes=1), like the share's own tick box; absent or 0 leaves them out.
    for (const q of ["", "?notes=0"]) assert.equal((await call("GET", `/api/inventory/${bag.id}/coffeejson${q}`)).body.document.beans[0].roaster_notes, undefined, q || "no notes parameter");
    r = await call("GET", `/api/inventory/${bag.id}/coffeejson?notes=0`);
    assert.equal(r.body.document.beans[0].roaster_notes, undefined);
    assert.equal(r.body.document.recipes, undefined);
    assert.ok(r.body.leftOut.some((l) => /tasting notes/.test(l)));
    // An edited bag sends the edit.
    await call("PUT", `/api/inventory/${bag.id}`, { roastLevel: "Medium" });
    assert.equal((await call("GET", `/api/inventory/${bag.id}/coffeejson`)).body.document.beans[0].roast_level, "medium");
    // A bag typed in by hand: written from its fields; what CoffeeJSON can't say is listed.
    const typed = (await call("POST", "/api/inventory", { name: "Mystery Lot", origin: "Atlantis", processMethod: "Thermal shock", roastLevel: "Dark", tastingNotes: ["smoke"] })).body;
    r = await call("GET", `/api/inventory/${typed.id}/coffeejson?notes=1`);
    valid(r.body.document, "a typed bag");
    // An origin CoffeeJSON has no country for goes as the item's region (the format allows it); the process can't be said.
    assert.deepEqual(r.body.document.beans[0], { name: "Mystery Lot", origin: { type: "single", items: [{ region: "Atlantis" }] }, roast_level: "dark", roaster_notes: ["smoke"] });
    assert.equal(r.body.leftOut.length, 1);
    assert.equal(r.body.notesFromRoaster, false, "notes typed in Brewlab: the share asks (and starts with them off)");
    assert.equal((await call("GET", "/api/inventory/999999/coffeejson")).status, 404);

    const accented = "Cafe\u0301 Cup";
    const withBadUrl = await call("POST", "/api/coffeejson/read", { text: JSON.stringify({ coffeejson: "1.3", recipes: [
      { ...docIn.recipes[0], title: accented, based_on: "https://example.test/%zz" },
    ] }) });
    const opened = withBadUrl.body.recipes[0];
    assert.notEqual(opened.draft.name, accented.normalize("NFC"));
    const saved = (await call("POST", "/api/recipes", { ...opened.draft, inventoryId: bag.id, coffeejson: opened.carried })).body;
    const urls = [`/api/recipes/${saved.id}/coffeejson`, `/api/inventory/${bag.id}/coffeejson?recipes=1`];
    for (const url of urls) {
      const reply = await call("GET", url);
      assert.equal(reply.status, 200, JSON.stringify(reply.body));
      const { document, link } = reply.body;
      assert.ok(runtimeSchema(document));
      assert.deepEqual(decodeCoffeeJsonInput(link), document);
      const cup = document.recipes.find((it) => it.title === accented.normalize("NFC"));
      assert.ok(cup, "title is NFC in the file and link");
      assert.equal(cup.based_on, undefined);
    }
    db.prepare("UPDATE recipes SET name='' WHERE id=?").run(saved.id);
    for (const url of urls) {
      const reply = await call("GET", url);
      assert.equal(reply.status, 422);
      assert.match(reply.body.error, /couldn't make a valid CoffeeJSON share/);
      assert.equal(reply.body.document, undefined);
    }
  } finally { server.close(); db.close(); }
});

/* ---------------- found in the branch audit ---------------- */
const { validateBrewPlan } = await import("../dist/shared/brew.js");

test("audit: odd text never reaches a built-in name; no steps gets one to start from; too big to keep is written fresh", () => {
  const ctx = libCtx();
  // Names like "constructor" are just unknown values, not a crash or a function's source in the notes.
  const odd = readCoffeeJson(doc({ title: "Odd", method: "constructor", coffee: { value: 15, unit: "toString" }, water: { value: 250, unit: "gram" }, grind: { size: "constructor" },
    steps: [{ kind: "constructor", at_s: 0 }, { kind: "__proto__" }] }), ctx);
  const text = JSON.stringify(odd);
  assert.ok(!/native code|function/.test(text), text.slice(0, 400));
  assert.equal(odd.recipes[0].draft.doseG, null);
  const oddBean = readCoffeeJson({ coffeejson: "1.3", beans: [{ name: "Odd", roast_level: "constructor", form: "toString", preferred_extraction: "hasOwnProperty" }] }, ctx);
  assert.equal(oddBean.beans[0].draft.roastLevel, null);
  assert.ok(!/native code/.test(JSON.stringify(oddBean)));
  // A recipe without steps can be saved and timed: Brewlab starts one, and says so.
  const press = readCoffeeJson(doc({ title: "Press", method: "french_press", coffee: { value: 30, unit: "gram" }, water: { value: 500, unit: "gram" }, finish_s: 240 }), ctx).recipes[0];
  assert.deepEqual(press.draft.steps.map((s) => [s.label, s.targetWaterG, s.atSec]), [["Pour to 500g", 500, 0]]);
  assert.equal(press.draft.targetSec, 240, "finish_s is the target time");
  assert.equal(validateBrewPlan(press.draft.name, press.draft.doseG, press.draft.waterG, press.draft.steps), null);
  assert.ok(press.warnings.some((w) => /no timed steps/.test(w)));
  // …and shared unchanged it still sends no steps (the kept element's ride as they came).
  const gen = { name: "Brewlab", version: "0.0.0" }, none = { brewer: null, brewerName: null, grinder: null, grinderName: null };
  assert.equal(toCoffeeJson(press.draft, none, gen, {}, press.carried).recipes[0].steps, undefined);
  // The target time is finish_s both ways: shared unchanged it rides as it came, a changed target goes out, and a recipe saved
  // before target times (a Finish step without water as its last step) still sends that step's time when it has no target.
  assert.equal(toCoffeeJson(press.draft, none, gen, {}, press.carried).recipes[0].finish_s, 240);
  assert.equal(toCoffeeJson({ ...press.draft, targetSec: 270 }, none, gen, {}, press.carried).recipes[0].finish_s, 270);
  assert.equal(toCoffeeJson({ ...press.draft, targetSec: null }, none, gen, {}, press.carried).recipes[0].finish_s, undefined, "a cleared target isn't sent");
  const legacy = { ...press.draft, targetSec: null, steps: [...press.draft.steps, { label: "Finish", detail: "Drawdown done", targetWaterG: null, atSec: 230 }] };
  const legacyOut = toCoffeeJson(legacy, none, gen).recipes[0];
  assert.equal(legacyOut.finish_s, 230);
  assert.equal(legacyOut.steps.length, 1, "the Finish step goes out as finish_s, not as a step");
  // An element too big to keep isn't kept (saving would refuse it); a share writes it fresh.
  const big = readCoffeeJson(doc({ title: "Big", coffee: { value: 15, unit: "gram" }, water: { value: 250, unit: "gram" }, steps: [{ at_s: 0, to_water: { value: 250, unit: "gram" } }], pad: "x".repeat(70000) }), ctx).recipes[0];
  assert.equal(big.carried, null);
});

test("audit: a new dose replaces the sender's ratio too; values 1.3 doesn't define go out the way the spec reads them", () => {
  const ctx = libCtx(), gen = { name: "Brewlab", version: "0.0.0" }, none = { brewer: null, brewerName: null, grinder: null, grinderName: null };
  const byRatio = readCoffeeJson(doc({ title: "Ratio", coffee: { value: 15, unit: "gram" }, ratio: 16, steps: [{ at_s: 0, to_water: { value: 240, unit: "gram" } }] }), ctx).recipes[0];
  assert.equal(byRatio.draft.waterG, 240);
  const out = toCoffeeJson({ ...byRatio.draft, doseG: 16 }, none, gen, {}, byRatio.carried).recipes[0];
  assert.deepEqual(out.coffee, { value: 16, unit: "gram" });
  assert.ok(out.ratio == null || out.ratio === 15, JSON.stringify(out));
  valid({ coffeejson: "1.3", recipes: [out] }, "a new dose", true);
  // A newer minor's values: shared on as 1.3, mapped by each vocabulary's rule (categorical → other, scales and claims dropped).
  const newer = { coffeejson: "1.5", recipes: [{ title: "Newer", method: "turbo_drip", basis: "turbo", coffee: { value: 15, unit: "gram" }, water: { value: 250, unit: "gram" }, water_temp: { value: 360, unit: "kelvin" },
      grind: { size: "superfine", setting: "12" }, filter: { material: "graphene" }, author: { name: "Sam", type: "robot" }, future_member: { kept: true },
      steps: [{ kind: "swirl_dance", at_s: 0, to_water: { value: 250, unit: "gram" } }] }],
    beans: [{ name: "Newer bean", roaster: { name: "Example Roastery", type: "collective" }, roast_level: "blonde", form: "frozen", preferred_extraction: "turbo", process: ["washed", "lunar"],
      origin: { type: "galaxy", items: [{ country: "KE", altitude: { value: 1800, unit: "league" } }] } }] };
  const opened = readCoffeeJson(newer, ctx);
  const r = toCoffeeJson(opened.recipes[0].draft, none, gen, {}, opened.recipes[0].carried).recipes[0];
  valid({ coffeejson: "1.3", recipes: [r] }, "a newer minor's recipe", true);
  assert.deepEqual([r.method, r.basis, r.water_temp, r.grind, r.filter, r.author, r.steps[0].kind, r.future_member], ["other", undefined, undefined, { setting: "12" }, { material: "other" }, { name: "Sam" }, "other", { kept: true }]);
  const b = beanElement(opened.beans[0].draft, cjVocab(), { roasterNotes: true }, opened.beans[0].carried).bean;
  valid(bagToCoffeeJson(b, [], gen), "a newer minor's coffee", true);
  assert.deepEqual([b.roast_level, b.form, b.preferred_extraction, b.process, b.roaster, b.origin], [undefined, "other", undefined, ["washed", "other"], { name: "Example Roastery" }, { type: "single", items: [{ country: "KE" }] }]);
});

test("blends and species: origin items ↔ components (shares, processes, varietals, producers, altitude); species travel as varietals", () => {
  const gen = { name: "Brewlab", version: "0.0.0" };
  // Reading: each item a component; a species name among the varietals is the species (owner's choice 2026-12-16).
  const doc = { coffeejson: "1.3", beans: [{ name: "Two Lands", roaster: { name: "Example Roastery" }, origin: { type: "blend", items: [
    { country: "BR", percentage: 70, process: ["natural"], varietals: ["Yellow Catuaí", "arabica"], producers: [{ name: "Fazenda Exemplo" }], altitude: { value: 1100, unit: "meter" } },
    { country: "VN", region: "Lâm Đồng", percentage: 30, process: ["washed"], varietals: ["Robusta"], harvest_time: "2026", altitude: { max: 900, unit: "meter" } },
  ] } }] };
  const b = readCoffeeJson(doc, libCtx()).beans[0];
  assert.equal(b.draft.origin, "Blend (several origins)");
  assert.deepEqual(b.draft.components.map((c) => [c.origin, c.name, c.pct, c.processMethod, c.variety, c.species, c.producer, c.elevationLow]), [
    ["Brazil", null, 70, "Natural", "Yellow Catuaí", "Arabica", "Fazenda Exemplo", 1100],
    ["Vietnam", "Lâm Đồng", 30, "Washed", null, "Robusta (Canephora)", null, null]]);
  assert.match(b.draft.notes, /Harvest: 2026\./);
  assert.match(b.draft.notes, /Altitude \(Vietnam\): at most 900 m\./, "only a top: said, not made a number");
  // Feet become metres.
  const ft = readCoffeeJson({ coffeejson: "1.3", beans: [{ name: "F", origin: { items: [{ country: "KE", altitude: { min: 5000, max: 6000, unit: "foot" } }] } }] }, libCtx()).beans[0].draft;
  assert.deepEqual([Math.round(ft.elevationLow), Math.round(ft.elevationHigh)], [1524, 1829]);
  assert.doesNotMatch(b.draft.notes, /Blend:/); // the components say it
  // A single origin: "Robusta" among the varietals is its species.
  const one = readCoffeeJson({ coffeejson: "1.3", beans: [{ name: "R", origin: { items: [{ country: "UG" }] }, varietals: ["Nganda", "Robusta"] }] }, libCtx()).beans[0];
  assert.deepEqual([one.draft.species, one.draft.variety], ["Robusta (Canephora)", "Nganda"]);
  // Shares that don't pass Brewlab's check (here 110%) are left in the notes with a warning; the components stay.
  const off = readCoffeeJson({ coffeejson: "1.3", beans: [{ name: "Off", origin: { items: [{ country: "BR", percentage: 60 }, { country: "CO", percentage: 50 }] } }] }, libCtx()).beans[0];
  assert.deepEqual(off.draft.components.map((c) => [c.origin, c.pct]), [["Brazil", null], ["Colombia", null]]);
  assert.match(off.draft.notes, /Blend: 60% \(Brazil\); 50% \(Colombia\)\./);
  assert.ok(off.warnings.some((w) => /shares/.test(w)));
  // A blend with no items is a blend with nothing more said.
  assert.equal(readCoffeeJson({ coffeejson: "1.3", beans: [{ name: "B", origin: { type: "blend" } }] }, libCtx()).beans[0].draft.components, null);

  // Writing: a blend's components as origin items, its species among each item's varietals; passes the schema.
  const bag = { name: "House", roaster: "Example Roastery", origin: "Brazil, Vietnam", processMethod: "Natural, Washed", roastLevel: null, roastDate: null, url: null, tastingNotes: [],
    components: [
      { name: null, origin: "Brazil", processMethod: "Natural", variety: "Yellow Catuaí", species: "Arabica", producer: "Fazenda Exemplo", elevationLow: 1100, pct: 80 },
      { name: "Dak Lak lot", origin: "Vietnam", processMethod: "Washed", variety: null, species: "Robusta (Canephora)", producer: null, elevationLow: 500 * 0.3048, elevationHigh: 700 * 0.3048, pct: null },
    ] };
  const { bean, leftOut } = beanElement(bag, cjVocab(), { roasterNotes: true });
  assert.deepEqual(bean.origin, { type: "blend", items: [
    { country: "BR", percentage: 80, process: ["natural"], varietals: ["Yellow Catuaí", "Arabica"], producers: [{ name: "Fazenda Exemplo" }], altitude: { value: 1100, unit: "meter" } },
    { name: "Dak Lak lot", country: "VN", process: ["washed"], varietals: ["Robusta (Canephora)"], altitude: { min: 152.4, max: 213.4, unit: "meter" } }] });
  assert.equal(bean.process, undefined); // each component says its own
  assert.deepEqual(leftOut, []);
  valid(bagToCoffeeJson(bean, [], gen), "a blend");
  // A single origin: variety + species as varietals, producer and altitude on its one item.
  const single = beanElement({ name: "S", roaster: null, origin: "Kenya", processMethod: "Washed", roastLevel: null, roastDate: null, url: null, tastingNotes: [],
    variety: "SL28, SL34", species: "Arabica", producer: "Kiambu Growers", elevationLow: 1700, elevationHigh: 1900 }, cjVocab(), { roasterNotes: true }).bean;
  assert.deepEqual([single.varietals, single.origin], [["SL28", "SL34", "Arabica"], { type: "single", items: [{ country: "KE", producers: [{ name: "Kiambu Growers" }], altitude: { min: 1700, max: 1900, unit: "meter" } }] }]);
  valid(bagToCoffeeJson(single, [], gen), "a single origin with its details");

  // Round trip: opened, saved unchanged → goes back as it came; a component changed → the origin is written fresh.
  const back = beanElement({ ...b.draft }, cjVocab(), { roasterNotes: true }, b.carried).bean;
  assert.deepEqual(back.origin, doc.beans[0].origin);
  const edited = { ...b.draft, components: b.draft.components.map((c, i) => (i === 1 ? { ...c, pct: 25 } : { ...c, pct: 75 })) };
  const fresh = beanElement(edited, cjVocab(), { roasterNotes: true }, b.carried).bean;
  assert.deepEqual(fresh.origin.items.map((it) => it.percentage), [75, 25]);
  valid(bagToCoffeeJson(fresh, [], gen), "an opened blend, changed", true);
});

/* ---------------- review fixes (2026-12-17) ---------------- */

test("an edited coffee shares again with only what changed rewritten: the lot, region, harvest and unknown members stay; old values can't come back", () => {
  const gen = { name: "Brewlab", version: "0.0.0" };
  const bean = { name: "Kiambu AA", roaster: { name: "Example Roastery" }, process: ["natural"],
    origin: { type: "single", items: [{ country: "KE", region: "Kiambu", name: "Gatomboya", harvest_time: "2026", varietals: ["SL28"], altitude: { value: 1800, unit: "meter" }, future_member: { k: 1 } }] } };
  const b = readCoffeeJson({ coffeejson: "1.3", beans: [bean] }, libCtx()).beans[0];
  const share = (draft) => beanElement({ ...b.draft, ...draft }, cjVocab(), { roasterNotes: true }, b.carried).bean;
  // Only the elevation changed: the item keeps everything else.
  const elev = share({ elevationLow: 1900, elevationHigh: 2000 });
  const it = elev.origin.items[0];
  assert.deepEqual([it.country, it.region, it.name, it.harvest_time, it.varietals, it.future_member], ["KE", "Kiambu", "Gatomboya", "2026", ["SL28"], { k: 1 }]);
  assert.deepEqual(it.altitude, { min: 1900, max: 2000, unit: "meter" });
  valid(bagToCoffeeJson(elev, [], gen), "an elevation edit", true);
  // Variety and process changed: written at the bean, taken out of the item, so reading it again gives only the new ones.
  const vp = share({ variety: "Bourbon", processMethod: "Washed" });
  assert.deepEqual([vp.varietals, vp.process, vp.origin.items[0].varietals, vp.origin.items[0].process], [["Bourbon"], ["washed"], undefined, undefined]);
  assert.equal(vp.origin.items[0].name, "Gatomboya");
  const again = readCoffeeJson({ coffeejson: "1.3", beans: [vp] }, libCtx()).beans[0].draft;
  assert.deepEqual([again.variety, again.processMethod], ["Bourbon", "Washed"]);
});

test("an edited recipe step keeps what else the sender said about it (durations); a zero-gram step goes out as a cue", () => {
  const gen = { name: "Brewlab", version: "0.0.0" }, ctx = { registry: registryLookup() };
  const gear = { brewer: null, brewerName: null, grinder: null, grinderName: null };
  const r = { title: "Timed", coffee: { value: 15, unit: "gram" }, water: { value: 250, unit: "gram" },
    steps: [{ kind: "bloom", at_s: 0, to_water: { value: 40, unit: "gram" }, action_duration_s: 10 }, { at_s: 45, to_water: { value: 250, unit: "gram" }, action_duration_s: 20 }] };
  const x = readCoffeeJson({ coffeejson: "1.3", recipes: [r] }, libCtx()).recipes[0];
  const steps = x.draft.steps.map((s, i) => (i === 1 ? { ...s, atSec: 50 } : s));
  const out = toCoffeeJson({ ...x.draft, steps }, gear, gen, ctx, x.carried).recipes[0];
  assert.deepEqual(out.steps[0], r.steps[0], "untouched step: as it came");
  assert.deepEqual([out.steps[1].at_s, out.steps[1].action_duration_s], [50, 20], "edited step: the time changed, its duration kept");
  // A timed step to 0 g (a prep cue before the first pour) is valid CoffeeJSON: no to_water (it must be above 0).
  const zero = toCoffeeJson({ name: "Zero", method: "pourover", doseG: 15, waterG: 250, tempC: 94, grindSetting: null, notes: null,
    steps: [{ label: "Rinse", detail: null, targetWaterG: 0, atSec: 0 }, { label: "Pour", detail: null, targetWaterG: 250, atSec: 30 }] }, gear, gen, ctx);
  assert.equal(zero.recipes[0].steps[0].to_water, undefined);
  valid(zero, "a recipe with a 0 g step");
});

test("brewers by family: the sender's size picks yours; several and no size says which was picked", () => {
  const gear = [{ id: "a", name: "V60 01", type: "brewer", coffeejsonId: "hario-v60", variants: ["01"] }, { id: "b", name: "V60 02", type: "brewer", coffeejsonId: "hario-v60", variants: ["02"] }];
  const read = (variant) => readCoffeeJson({ coffeejson: "1.3", recipes: [{ title: "Cone", brewer: { id: "hario-v60", ...(variant ? { variant } : {}) }, coffee: { value: 15, unit: "gram" }, water: { value: 250, unit: "gram" } }] }, { ...libCtx(), gear }).recipes[0];
  assert.equal(read("02").draft.brewerId, "b");
  assert.ok(!read("02").warnings.some((w) => /Brewer:/.test(w)));
  const none = read(null);
  assert.equal(none.draft.brewerId, "a");
  assert.ok(none.warnings.some((w) => /you have 2 of these/.test(w)), none.warnings.join(" | "));
});

test("a coffee's producer and elevation go out without a CoffeeJSON country; notes left out keep the translated name", () => {
  const base = { name: "No Origin", roaster: "Example Roastery", origin: null, processMethod: null, roastLevel: null, roastDate: null, url: null, tastingNotes: [] };
  const a = beanElement({ ...base, producer: "Example Farm", elevationLow: 1500 }, cjVocab(), { roasterNotes: true }).bean;
  assert.deepEqual(a.origin, { type: "single", items: [{ producers: [{ name: "Example Farm" }], altitude: { value: 1500, unit: "meter" } }] });
  const c = beanElement({ ...base, origin: "Highland Valley" }, cjVocab(), { roasterNotes: true });
  assert.deepEqual(c.bean.origin.items[0].region, "Highland Valley", "an origin CoffeeJSON can't name a country for: its region");
  const gen = { name: "Brewlab", version: "0.0.0" };
  valid(bagToCoffeeJson(a, [], gen), "producer and elevation alone");
  const loc = readCoffeeJson({ coffeejson: "1.3", beans: [{ name: "Lot", lang: "en", roaster_notes: ["plum"], localizations: { fr: { name: "Lot FR", roaster_notes: ["prune"] } } }] }, libCtx()).beans[0];
  const off = beanElement(loc.draft, cjVocab(), { roasterNotes: false }, loc.carried).bean;
  assert.deepEqual(off.localizations, { fr: { name: "Lot FR" } });
  assert.equal(off.roaster_notes, undefined);
});

test("roast dates: a real calendar day, not after the person's own today", () => {
  const read = (d, today) => readCoffeeJson({ coffeejson: "1.3", beans: [{ name: "D", roast_date: d }] }, { ...libCtx(), today }).beans[0];
  assert.equal(read("2026-12-17", "2026-12-17").draft.roastDate, "2026-12-17");
  const tomorrow = read("2026-12-18", "2026-12-17");
  assert.equal(tomorrow.draft.roastDate, null);
  assert.ok(tomorrow.warnings.some((w) => /in the future/.test(w)));
  const bad = read("2026-02-30", "2026-12-17");
  assert.equal(bad.draft.roastDate, null);
  assert.ok(bad.warnings.some((w) => /isn't a date/.test(w)));
});

/* ---------------- shares are checked against the format before they go out (Brewlab's own small checker, no schema library at run time) ---------------- */

const { validateSchema, pruneToSchema } = await import("../dist/shared/jsonschema.js");
const { shareable } = await import("../dist/shared/coffeejson.js");
const { loadCoffeeJsonSchema } = await import("../dist/server/catalog.js");

test("catalog/coffeejson-schema.json is the format's runtime schema, and Brewlab's checker agrees with ajv on every fixture", () => {
  const schema = loadCoffeeJsonSchema();
  assert.deepEqual(schema, cjFile("coffeejson-1.0.schema.json"), "the catalog copy matches the test fixture: replace both together");
  const dirs = ["valid", "invalid"];
  let n = 0;
  for (const d of dirs) for (const f of fs.readdirSync(new URL(`${d}/`, CJ))) {
    if (!f.endsWith(".json")) continue;
    let doc;
    try { doc = JSON.parse(fs.readFileSync(new URL(`${d}/${f}`, CJ), "utf8").replace(/^\uFEFF/, "")); } catch { continue; }
    assert.equal(validateSchema(schema, doc).length === 0, runtimeSchema(doc), `${d}/${f}: Brewlab ${validateSchema(schema, doc).map((e) => e.path.join(".") + " " + e.message).join("; ") || "passes"}, ajv ${ajv.errorsText(runtimeSchema.errors)}`);
    n++;
  }
  assert.ok(n > 40, `checked ${n} fixtures`);
  // Pruning takes out the failing value, not its neighbours.
  const bad = { coffeejson: "1.3", recipes: [{ ...V60, steps: [{ at_s: 0, to_water: { value: 250, unit: "gram" }, action_duration_s: -5 }] }] };
  const p = pruneToSchema(schema, bad);
  assert.equal(p.ok, true);
  assert.deepEqual(p.removed, ["recipes.0.steps.0.action_duration_s"]);
  assert.deepEqual(p.value.recipes[0].steps[0], { at_s: 0, to_water: { value: 250, unit: "gram" } });
});

test("a share leaves out a value the sender got wrong that Brewlab carried (a negative duration, a roast date that isn't a day) and says so", () => {
  const schema = loadCoffeeJsonSchema();
  const gen = { name: "Brewlab", version: "0.0.0" };
  const gear = { brewer: null, brewerName: null, grinder: null, grinderName: null };
  const r = { ...V60, steps: [{ at_s: 0, to_water: { value: 40, unit: "gram" } }, { at_s: 45, to_water: { value: 250, unit: "gram" }, action_duration_s: -5 }] };
  const x = readCoffeeJson({ coffeejson: "1.3", recipes: [r] }, libCtx()).recipes[0];
  const el = recipeElement(x.draft, gear, {}, x.carried);
  assert.equal(runtimeSchema({ coffeejson: "1.3", recipes: [el] }), false, "carried as it came, it would fail");
  const s = shareable(schema, "recipes", el, () => recipeElement(x.draft, gear, {}, null));
  valid({ coffeejson: "1.3", generator: gen, recipes: [s.el] }, "the checked share", true);
  assert.equal(s.el.steps[1].action_duration_s, undefined);
  assert.deepEqual(s.el.steps[1].to_water, { value: 250, unit: "gram" }, "the rest of the step stays");
  assert.match(s.notes.join(" "), /steps\[2\]\.action_duration_s of Morning Cone/);
  // A bean whose carried roast date is Feb 30: left out of the share (it was refused on reading too).
  const bean = { name: "Ridge Lot", roaster: { name: "Example Roasters" }, roast_date: "2026-02-30", origin: { items: [{ country: "KE" }] } };
  const b = readCoffeeJson({ coffeejson: "1.3", beans: [bean] }, { ...libCtx(), today: "2026-12-01" }).beans[0];
  assert.equal(b.draft.roastDate, null);
  const be = beanElement(b.draft, cjVocab(), { roasterNotes: false }, b.carried).bean;
  const sb = shareable(schema, "beans", be, () => beanElement(b.draft, cjVocab(), { roasterNotes: false }, null).bean);
  assert.equal(sb.el.roast_date, undefined);
  valid({ coffeejson: "1.3", generator: gen, beans: [sb.el] }, "the checked bean", true);
  assert.equal(shareable(null, "recipes", el, () => ({})), null);
  assert.equal(shareable(schema, "recipes", {}, () => ({})), null);
  const repaired = shareable(schema, "recipes", {
    ...V60, lang: "!", author: { name: "Example Author" },
    steps: [{ at_s: 0 }, 12, { at_s: 60 }],
    localizations: { de: { steps: [false, { label: "Dropped" }, { label: "Last" }] } },
  }, () => ({}));
  assert.equal(repaired.el.lang, "und");
  assert.deepEqual(repaired.el.author, { name: "Example Author" });
  assert.deepEqual(repaired.el.localizations.de.steps, [{}, { label: "Last" }]);
  assert.ok(runtimeSchema({ coffeejson: "1.3", recipes: [repaired.el] }));
  const many = pruneToSchema({ properties: { links: { items: { format: "uri" } } } },
    { links: Array(200).fill("https://example.test/%zz") }, 0);
  assert.deepEqual([many.ok, many.removed.length], [true, 200]);
});

test("without the device's day, a roast date is checked against the server's day (not the latest day anywhere, UTC+14)", async () => {
  const { app } = createApp(openDb(path.join(tmp, "today.db")));
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  try {
    const d = new Date(Date.now() + 864e5); // tomorrow here: in the future for the server, though it may be today in UTC+14
    const tomorrow = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/coffeejson/read`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: JSON.stringify({ coffeejson: "1.3", beans: [{ name: "Tomorrow Lot", roast_date: tomorrow }] }), langs: ["en"] }) });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.beans[0].draft.roastDate, null);
    assert.match(body.warnings.join(" ") + JSON.stringify(body.beans[0]), /in the future/);
    for (const today of ["2026-02-30", "2026-99-01", tomorrow]) {
      const reply = await fetch(`http://127.0.0.1:${server.address().port}/api/coffeejson/read`, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ today, text: JSON.stringify({ coffeejson: "1.3", beans: [
          { name: "Tomorrow Lot", roast_date: tomorrow }, { name: "Invalid Month", roast_date: "2026-99-01" },
        ] }) }) });
      assert.equal(reply.status, 200);
      const out = await reply.json();
      assert.equal(out.beans[0].draft.roastDate, today === tomorrow ? tomorrow : null);
      assert.equal(out.beans[1].draft.roastDate, null);
    }
  } finally { server.close(); }
});

test("a share edits only what was edited: one field of a step, a step inserted, one share of a blend, the notes but not the name's translation", () => {
  const gen = { name: "Brewlab", version: "0.0.0" }, ctx = { registry: registryLookup() };
  const gear = { brewer: null, brewerName: null, grinder: null, grinderName: null };
  const r = { title: "Windows", coffee: { value: 15, unit: "gram" }, water: { value: 250, unit: "gram" },
    steps: [{ kind: "bloom", at_s: 0, to_water: { min: 35, max: 45, unit: "gram" }, action_duration_s: 10, instruction: "swirl" },
      { at_s: 45, to_water: { value: 150, unit: "gram" } }, { at_s: 90, to_water: { value: 250, unit: "gram" }, action_duration_s: 20 }] };
  const x = readCoffeeJson({ coffeejson: "1.3", recipes: [r] }, libCtx()).recipes[0];
  // Only the bloom's wording: its water window and duration stay.
  const worded = toCoffeeJson({ ...x.draft, steps: x.draft.steps.map((s, i) => (i === 0 ? { ...s, detail: "swirl gently" } : s)) }, gear, gen, ctx, x.carried).recipes[0];
  assert.deepEqual(worded.steps[0], { ...r.steps[0], instruction: "swirl gently" });
  // A step inserted in the middle: the ones around it come back as they were (the last keeps its duration), the new one is Brewlab's.
  const steps = [...x.draft.steps.slice(0, 2), { label: "Stir", detail: null, targetWaterG: null, atSec: 70 }, x.draft.steps[2]];
  const ins = toCoffeeJson({ ...x.draft, steps }, gear, gen, ctx, x.carried).recipes[0];
  assert.equal(ins.steps.length, 4);
  assert.deepEqual([ins.steps[0], ins.steps[1], ins.steps[3]], r.steps);
  assert.deepEqual(ins.steps[2], { kind: "stir", at_s: 70 });
  // A step removed: the rest as they were.
  const rem = toCoffeeJson({ ...x.draft, steps: [x.draft.steps[0], x.draft.steps[2]] }, gear, gen, ctx, x.carried).recipes[0];
  assert.deepEqual(rem.steps, [r.steps[0], r.steps[2]]);
  valid({ coffeejson: "1.3", recipes: [ins] }, "a recipe with a step inserted", true);

  // A blend: one component's share changed rewrites only its percentage (the producer's role, the altitude in feet stay).
  const bean = { name: "House Blend", roaster: { name: "Example Roastery" }, roaster_notes: ["cocoa"], lang: "en", localizations: { de: { name: "Hausmischung", roaster_notes: ["Kakao"] } },
    origin: { type: "blend", items: [
      { country: "BR", percentage: 60, producers: [{ name: "Example Farm", role: "farm" }], altitude: { value: 3600, unit: "foot" } },
      { country: "ET", percentage: 40, varietals: ["Heirloom"] }] } };
  const b = readCoffeeJson({ coffeejson: "1.3", beans: [bean] }, libCtx()).beans[0];
  assert.equal(b.draft.components.length, 2, JSON.stringify(b.warnings));
  const comps = b.draft.components.map((c, i) => ({ ...c, pct: i === 0 ? 70 : 30 }));
  const out = beanElement({ ...b.draft, components: comps }, cjVocab(), { roasterNotes: true }, b.carried).bean;
  assert.deepEqual(out.origin.items[0], { ...bean.origin.items[0], percentage: 70 });
  assert.deepEqual(out.origin.items[1], { ...bean.origin.items[1], percentage: 30 });
  // Tasting notes edited: the translated notes go, the translated name stays (it still matches).
  const notes = beanElement({ ...b.draft, tastingNotes: ["cocoa", "plum"] }, cjVocab(), { roasterNotes: true }, b.carried).bean;
  assert.deepEqual(notes.roaster_notes, ["cocoa", "plum"]);
  assert.deepEqual(notes.localizations, { de: { name: "Hausmischung" } });
  assert.equal(notes.lang, "en");
  valid(bagToCoffeeJson(notes, [], gen), "a blend with edited notes", true);
});

test("URI and URI references agree with Ajv on escaped characters, relative paths and authority", () => {
  for (const format of ["uri", "uri-reference"]) {
    const ref = ajv.compile({ type: "string", format });
    for (const s of ["https://example.test/%zz", "https://example.test/%C3%A9", "https://[::1]:8080/a?q=%23#here",
      "https://[bad]/", "https://example.test/a#b#c", "https://example.test/a\\b",
      "urn:example:cup", "../cup%20one#step", "//example.test/path", "#local", ""]) {
      assert.equal(!validateSchema({ type: "string", format }, s).length, ref(s), `${format}: ${s}`);
    }
  }
});

test("CoffeeJSON source steps stay with the edited or moved cue through prep and legacy Finish", () => {
  const gear = { brewer: null, brewerName: null, grinder: null, grinderName: null };
  const recipe = { ...V60, steps: [
    { kind: "prep", instruction: "Rinse the paper", marker: "prep" },
    { kind: "prep", label: "Wet the grounds", at_s: 0, to_water: { min: 35, max: 45, unit: "gram" }, action_duration_s: 7 },
    { kind: "stir", label: "Stir", at_s: 20, marker: "first" },
    { kind: "stir", label: "Stir", at_s: 20, marker: "second" },
    { kind: "wait", label: "Pause", at_s: 20, marker: "pause" },
    { at_s: 40, to_water: { value: 250, unit: "gram" } },
  ] };
  const x = readCoffeeJson({ coffeejson: "1.3", recipes: [recipe] }, libCtx()).recipes[0];
  const [pour, , second, pause, last] = x.draft.steps;
  const inserted = { label: "Prepare cup", detail: null, targetWaterG: null, atSec: 0 };
  const finish = { label: "Finish", targetWaterG: null, atSec: 200 };
  const out = recipeElement({ ...x.draft, steps: [inserted, { ...pour, label: "Wet evenly", detail: "Pour gently" }, pause, second, last, finish] }, gear, {}, x.carried);
  assert.equal(out.finish_s, 200);
  assert.equal(out.steps.length, 6);
  assert.deepEqual(out.steps[0], recipe.steps[0]);
  assert.equal(out.steps[1].action_duration_s, undefined);
  assert.deepEqual(out.steps[2], { ...recipe.steps[1], label: "Wet evenly", instruction: "Pour gently" });
  assert.deepEqual(out.steps.slice(3).map((s) => s.marker ?? null), ["pause", "second", null]);
  const withNotes = recipeElement({ ...x.draft, steps: [{ ...pour, atSec: 10 }, pause, last], notes: `${x.draft.notes}\n\nUse a carafe.` }, gear, {}, x.carried);
  assert.deepEqual(withNotes.steps[0], recipe.steps[0]);
  assert.equal(withNotes.steps[1].at_s, 10);
  assert.match(withNotes.notes, /Use a carafe/);
  assert.doesNotMatch(withNotes.notes, /Rinse the paper/);
  const older = (s) => { const { coffeejsonIndex, ...step } = s; return step; };
  const oldSteps = [...x.draft.steps.map(older), finish];
  const oldCarry = { raw: recipe, base: recipeBase({ ...x.draft, steps: oldSteps }) };
  const oldOut = recipeElement({ ...x.draft, steps: [inserted, ...oldSteps] }, gear, {}, oldCarry);
  assert.equal(oldOut.finish_s, 200);
  assert.deepEqual(oldOut.steps.slice(0, 3).map((s) => [s.marker, s.action_duration_s]), [["prep", undefined], [undefined, undefined], [undefined, 7]]);
  assert.equal(oldOut.steps.filter((s) => ["first", "second"].includes(s.marker)).length, 0, "ambiguous older cues are written fresh");
  const role = recipeElement({ ...x.draft, steps: [{ ...pour, label: "Bloom" }, second, last] }, gear, {}, x.carried);
  assert.equal(role.steps[1].kind, "bloom");
  const ambiguous = recipeElement({ ...x.draft, steps: [pour, second, { ...second, label: "New cue" }, last] }, gear, {}, x.carried);
  assert.deepEqual(ambiguous.steps.slice(2, 4).map((s) => s.marker), [undefined, undefined]);
});

test("CoffeeJSON blend replacements and removals keep harvests with their original components", () => {
  const bean = { name: "Three Lots", origin: { type: "blend", items: [
    { country: "BR", name: "First Lot", harvest_time: "2025", marker: 1, altitude: { value: 3500, unit: "foot" }, process: ["washed"] },
    { country: "CO", name: "Second Lot", harvest_time: "2026", marker: 2 },
    { country: "ET", name: "Third Lot", harvest_time: "2024", marker: 3 },
  ] } };
  const b = readCoffeeJson({ coffeejson: "1.3", beans: [bean] }, libCtx()).beans[0];
  const [first, , third] = b.draft.components;
  const { bean: edited, leftOut } = beanElement({
    ...b.draft, components: [{ ...first, name: "Corrected Lot", producer: "Example Farm", processMethod: "Custom process" }, third],
  }, cjVocab(), {}, b.carried);
  assert.deepEqual(edited.origin.items[0], {
    country: "BR", name: "Corrected Lot", harvest_time: "2025", marker: 1,
    altitude: { value: 3500, unit: "foot" }, producers: [{ name: "Example Farm" }],
  });
  assert.match(leftOut.join(" "), /component 1.*Custom process/);
  for (const added of [[], [{ name: "Fourth Lot", origin: "Peru" }]]) {
    const { origin } = beanElement({ ...b.draft, components: [third, first, ...added] }, cjVocab(), {}, b.carried).bean;
    assert.equal(origin.items.length, 2 + added.length);
    assert.deepEqual(origin.items.slice(0, 2), [bean.origin.items[2], bean.origin.items[0]]);
    if (added.length) assert.deepEqual([origin.items[2].name, origin.items[2].harvest_time, origin.items[2].marker], ["Fourth Lot", undefined, undefined]);
  }
});

test("the format's repair vectors: a broken value reads as the format says, and one damaged entry never costs the rest", () => {
  const read = (d) => {
    const { recipes, beans } = readCoffeeJson(d, libCtx());
    return JSON.parse(JSON.stringify({ recipes, beans }, (k, v) => (k === "carried" || k === "coffeejsonIndex" ? undefined : v)));
  };
  let ran = 0;
  for (const v of cjFile("repair-vectors.json").vectors) {
    if (v.refuse) assert.throws(() => read(v.document), (e) => e instanceof CoffeeJsonError && e.kind === v.refuse, v.name);
    else if (v.reads_as) assert.deepEqual(read(v.document), read(v.reads_as), v.name);
    else { assert.ok(v.extraction_yields, v.name); continue; } // Brewlab doesn't open tastings
    ran++;
  }
  assert.ok(ran >= 30);
  const out = readCoffeeJson({ coffeejson: "1.4", beans: [null, { name: "A" }, 3], recipes: "x" }, libCtx());
  assert.deepEqual(out.beans.map((b) => b.draft.name), ["A"]);
  assert.ok(out.warnings.some((w) => /left out 2 damaged coffees and its recipes \(not a list\)/.test(w)), out.warnings.join(" | "));
});

test("the format's round-trip vectors: what came in millilitres goes out in millilitres", () => {
  const at = (d, ptr) => ptr.split("/").slice(1).reduce((x, k) => x?.[k], d);
  for (const v of cjFile("round-trip-vectors.json").vectors) {
    const recipes = readCoffeeJson(v.document, libCtx()).recipes.map((x) => recipeElement(x.draft, { brewer: null, brewerName: null, grinder: null, grinderName: null }, {}, x.carried));
    for (const p of v.preserve) assert.deepEqual(at({ recipes }, p.pointer), p.value, `${v.name} ${p.pointer}`);
  }
});

test("a brew time given as a window: shown as given, aimed at its end, and shared as it came until the target changes", () => {
  const gear = { brewer: null, brewerName: null, grinder: null, grinderName: null };
  const read = (r) => readCoffeeJson(doc({ ...V60, finish_s: undefined, ...r }), libCtx()).recipes[0];
  const said = (x) => x.warnings.filter((w) => /^Target time/.test(w)).join();
  let x = read({ finish_window_s: { min: 150, max: 180 } });
  assert.equal(x.draft.targetSec, 180);
  assert.match(x.draft.notes, /Brew time in the recipe: 2:30–3:00\./);
  assert.match(said(x), /says 2:30–3:00; Brewlab aims for 3:00, the end/);
  const el = (d) => { const e = recipeElement(d, gear, {}, x.carried); valid({ coffeejson: "1.4", recipes: [e] }, "a window", true); return e; };
  assert.deepEqual([el(x.draft).finish_window_s, el(x.draft).finish_s], [{ min: 150, max: 180 }, undefined], "never sent on as one time");
  const changed = el({ ...x.draft, targetSec: 200 });
  assert.deepEqual([changed.finish_window_s, changed.finish_s], [undefined, 200]);
  const noted = el({ ...x.draft, notes: x.draft.notes + "\n\nMine." });
  assert.ok(!/Brew time in the recipe/.test(noted.notes) && noted.finish_window_s, "the window isn't said twice");
  // Both given: the one time is the target. One bound; and a cold brew longer than a target can be.
  x = read({ finish_s: 165, finish_window_s: { min: 150, max: 180 } });
  assert.deepEqual([x.draft.targetSec, said(x)], [165, ""]);
  assert.match(said(read({ finish_window_s: { min: 120 } })), /at least 2:00; Brewlab aims for 2:00, the start/);
  x = read({ finish_window_s: { min: 43200, max: 86400 } });
  assert.equal(x.draft.targetSec, null);
  assert.match(x.draft.notes, /Brew time in the recipe: 12:00:00–24:00:00\./);
  assert.match(said(x), /12:00:00–24:00:00, longer than the 10 hours/);
  assert.match(said(read({ finish_s: 43200 })), /says 12:00:00, longer than/);
});

test("custom gear with a blank name goes out by its brand and model, or not at all", () => {
  const x = readCoffeeJson(doc({ ...V60, brewer: { id: "custom", label: " " }, grind: { grinder: { id: "custom", label: "", brand: "Example", model: "Mill" }, setting: 1e-7 } }), libCtx()).recipes[0];
  const e = recipeElement(x.draft, { brewer: null, brewerName: x.draft.brewerName, grinder: null, grinderName: x.draft.grinderName }, {}, x.carried);
  assert.equal(e.brewer, undefined);
  assert.deepEqual([e.grind.grinder.label, e.grind.setting], ["Example Mill", "0.0000001"]);
});

test("a coffee stated as single stays one coffee, however many places it lists", () => {
  const vocab = cjVocab();
  const item = (region, x) => ({ country: "ET", region, future_member: region, ...x });
  const bean = { name: "Two Hills", origin: { type: "single", items: [
    item("Guji", { varietals: ["Kurume"], producers: [{ name: "Farm One" }], altitude: { value: 1900, unit: "meter" }, process: ["washed"] }),
    item("Sidama", { varietals: ["Kurume", "Dega"], producers: [{ name: "Farm Two" }], altitude: { min: 2000, max: 2100, unit: "meter" }, process: ["natural"] })] } };
  const read = (b) => readCoffeeJson({ coffeejson: "1.4", beans: [b] }, libCtx()).beans[0];
  const x = read(bean), d = x.draft;
  assert.deepEqual([d.components, d.origin, d.variety, d.producer, d.elevationLow, d.elevationHigh, d.processMethod],
    [null, "Ethiopia", "Kurume, Dega", "Farm One, Farm Two", 1900, 2100, "Washed, Natural"]);
  assert.match(d.notes, /From: Guji, Ethiopia, Washed, 1900 m; Sidama, Ethiopia, Natural, 2000–2100 m\./);
  const el = (c) => { const { bean: b } = beanElement(c, vocab, { roasterNotes: true }, x.carried); valid({ coffeejson: "1.4", beans: [b] }, "several places", true); return b; };
  assert.deepEqual(el(d).origin, bean.origin, "shared unchanged, it goes as it came");
  // An edit replaces its own value everywhere, keeps the places, and reads back as edited.
  const e = el({ ...d, producer: "Farm Three", elevationLow: 1950, elevationHigh: null, variety: "Dega", processMethod: "Washed" });
  assert.deepEqual(e.origin.items.map((i) => i.future_member), ["Guji", "Sidama"]);
  const again = read(e).draft;
  assert.deepEqual([again.producer, again.elevationLow, again.elevationHigh, again.variety, again.processMethod, again.origin], ["Farm Three", 1950, null, "Dega", "Washed", "Ethiopia"]);
  // Another origin replaces the places; the varieties only they stated move to the bean, and a process that can't be said is named.
  const moved = beanElement({ ...d, origin: "Kenya" }, vocab, { roasterNotes: true }, x.carried), kenya = read(moved.bean).draft;
  assert.deepEqual([kenya.origin, kenya.variety, kenya.producer], ["Kenya", "Kurume, Dega", "Farm One, Farm Two"]);
  assert.ok(moved.leftOut.some((l) => /Washed, Natural/.test(l)), moved.leftOut.join());
  const washed = { ...bean, origin: { type: "single", items: bean.origin.items.map((i) => ({ ...i, process: ["washed"] })) } }, w = read(washed);
  const w2 = beanElement({ ...w.draft, origin: "Kenya" }, vocab, { roasterNotes: true }, w.carried);
  assert.deepEqual([w2.bean.process, w2.leftOut], [["washed"], []]);
  // Not stated, or stated a blend: as before.
  assert.equal(read({ ...bean, origin: { items: bean.origin.items } }).draft.components.length, 2);
  assert.equal(read({ ...bean, origin: { type: "blend", items: bean.origin.items.slice(0, 1) } }).draft.origin, "Blend (several origins)");
});

const noGear = { brewer: null, brewerName: null, grinder: null, grinderName: null };
const cjSchema = () => JSON.parse(fs.readFileSync(new URL("../catalog/coffeejson-schema.json", import.meta.url)));
const readOne = (r) => readCoffeeJson(doc({ ...V60, ...r }, { coffeejson: "1.4" }), libCtx()).recipes[0];

test("versions are compared in full, however long", () => {
  const long = "Example edition with a very long version name";
  const g = { ...spec.zp6, id: "m", name: "Mill", type: "grinder", coffeejsonId: "example-mill", variants: [long] };
  const read = (variant) => readCoffeeJson(doc({ ...V60, grind: { grinder: { id: "example-mill", variant }, setting: "5" } }), { ...libCtx(), gear: [g] }).recipes[0];
  assert.equal(read(long).draft.grindSetting, 5);
  assert.equal(read(`${long} B`).draft.grindSetting, null);
});

test("a good amount beside a bad bound: shared with the amount and its unit, only the bound left out", () => {
  const share = (x) => shareable(cjSchema(), "recipes", recipeElement(x.draft, noGear, {}, x.carried), () => recipeElement(x.draft, noGear, {}, null));
  const ml = (value, more) => ({ value, unit: "milliliter", ...more });
  let out = share(readOne({ water: ml(225, { min: 0 }), future_annotation: "kept", steps: [{ at_s: 0, to_water: ml(45) }, { at_s: 30, to_water: ml(225, { min: 0 }) }] }));
  assert.deepEqual([out.el.water, out.el.steps[1].to_water, out.el.future_annotation, out.rewritten], [ml(225), ml(225), "kept", false]);
  assert.match(out.notes.join(), /water\.min/);
  // An amount of 0 still goes, bounds and all.
  out = share(readOne({ ratio: 15, water: ml(0, { min: 100 }) }));
  assert.equal(out.el.water, undefined);
  // Rewritten from Brewlab's fields only when it can't pass otherwise, and it says so.
  assert.equal(shareable(cjSchema(), "recipes", { title: "T" }, () => recipeElement(readOne({}).draft, noGear, {}, null)).rewritten, true);
});

test("scaled after opening, a recipe in millilitres stays in millilitres", () => {
  const ml = (value) => ({ value, unit: "milliliter" });
  const x = readOne({ coffee: { value: 15, unit: "gram" }, water: ml(225), steps: [{ at_s: 0, to_water: ml(45) }, { at_s: 30, to_water: ml(225) }] });
  const steps = x.draft.steps.map((s) => ({ ...s, targetWaterG: s.targetWaterG * 2 }));
  const e = recipeElement({ ...x.draft, doseG: 30, waterG: 450, steps: [...steps, { label: "Pour", detail: null, targetWaterG: 460, atSec: 60 }] }, noGear, {}, x.carried);
  assert.deepEqual([e.coffee, e.water, ...e.steps.map((s) => s.to_water)], [{ value: 30, unit: "gram" }, ml(450), ml(90), ml(450), ml(460)]);
  // A shot's yield is a mass, and a recipe in grams stays in grams.
  const shot = recipeElement({ ...x.draft, method: "espresso", waterG: 36, steps: [] }, noGear, {}, x.carried);
  assert.deepEqual([shot.yield, shot.water], [{ value: 36, unit: "gram" }, undefined]);
  const g = readOne({});
  assert.equal(recipeElement({ ...g.draft, waterG: 300 }, noGear, {}, g.carried).water.unit, "gram");
});

test("editing the notes never drops the sender's own paragraph that sounds like one of Brewlab's", () => {
  const mine = "Brew time in the recipe: aim for a slow drawdown.";
  const x = readOne({ notes: mine, grind: undefined, finish_s: undefined, finish_window_s: { min: 150, max: 180 } });
  const e = recipeElement({ ...x.draft, notes: x.draft.notes + "\n\nA new note." }, noGear, {}, x.carried);
  assert.equal(e.notes, `${mine}\n\nA new note.`, "kept; the window's own line and the author's aren't repeated");
});

test("a blend with one part stated: the part's details are in the notes", () => {
  const bean = { name: "House", origin: { type: "blend", items: [{ country: "ET", process: ["washed"], varietals: ["Dega"], producers: [{ name: "Example Farm" }], altitude: { value: 1900, unit: "meter" } }] } };
  const d = readCoffeeJson({ coffeejson: "1.4", beans: [bean] }, libCtx()).beans[0].draft;
  assert.deepEqual([d.origin, d.components], ["Blend (several origins)", null]);
  assert.match(d.notes, /Blend: \(Ethiopia\), Washed, Dega, Example Farm, 1900 m\./);
});

test("a damaged origin item doesn't make a single origin a blend when shared", () => {
  const x = readCoffeeJson({ coffeejson: "1.4", beans: [{ name: "Lot", origin: { type: "future", items: [null, { country: "ET" }] } }] }, libCtx()).beans[0];
  const { el } = shareable(cjSchema(), "beans", beanElement(x.draft, cjVocab(), { roasterNotes: true }, x.carried).bean, () => assert.fail("not rewritten"));
  assert.deepEqual(el.origin, { type: "single", items: [{ country: "ET" }] });
  assert.equal(readCoffeeJson({ coffeejson: "1.4", beans: [el] }, libCtx()).beans[0].draft.origin, "Ethiopia");
});

test("API: the library's Ode Gen 1 and Gen 2 are told apart; a grinder's version survives older clients", async () => {
  const db = openDb(path.join(tmp, "ode.db"));
  const { app } = createApp(db);
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  try {
    const call = async (method, url, body) => {
      const r = await fetch(`http://127.0.0.1:${server.address().port}/api/${url}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
      const j = await r.json(); assert.ok(r.ok, JSON.stringify(j)); return j;
    };
    const open = async (variant) => (await call("POST", "coffeejson/read", { text: JSON.stringify(doc({ ...V60, grind: { grinder: { id: "fellow-ode", ...(variant ? { variant } : {}) }, setting: "6" } })) })).recipes[0];
    const gen1 = await call("POST", "gear/from-catalog", { catalogId: "fellow-ode" });
    // A Gen 2 setting is converted for a Gen 1 (from the library's Gen 2 ranges), never used as it is.
    let x = await open("Gen 2");
    const o = x.grind.find((g) => g.grinderId === gen1.id);
    assert.equal(o.how, "converted");
    assert.notEqual(o.setting, 6);
    const gen2 = await call("POST", "gear/from-catalog", { catalogId: "ode-gen2" });
    assert.deepEqual([gen2.coffeejsonId, gen2.variants], ["fellow-ode", ["Gen 2"]]);
    x = await open("Gen 2");
    assert.deepEqual([x.draft.grinderId, x.draft.grindSetting], [gen2.id, 6]);
    x = await open("gen1");
    assert.deepEqual([x.draft.grinderId, x.draft.grindSetting], [gen1.id, 6]);
    const rec = await call("POST", "recipes", { name: "Gen 2 cup", doseG: 15, waterG: 250, method: "pourover", grinderId: gen2.id, grindSetting: 6, steps: [{ label: "Pour", targetWaterG: 250, atSec: 0 }] });
    const shared = await call("GET", `recipes/${rec.id}/coffeejson`);
    assert.deepEqual([shared.document.recipes[0].grind.grinder.id, shared.document.recipes[0].grind.grinder.variant], ["fellow-ode", "Gen 2"]);
    // 0.24 sends null for a grinder's variants (it had no such field); others leave them out. [] is a real clear.
    const { variants, ...without } = gen1;
    assert.deepEqual((await call("PUT", `gear/${gen1.id}`, { ...gen1, variants: null })).variants, ["Gen 1"]);
    assert.deepEqual((await call("PUT", `gear/${gen1.id}`, without)).variants, ["Gen 1"]);
    // An edited version (or a cleared one) is part of a suggestion to the library.
    await call("PUT", `gear/${gen1.id}`, { ...gen1, variants: ["First edition"] });
    const entry = async () => { const r = await call("POST", `gear/${gen1.id}/library-entry`, {}); return JSON.parse(r.json); };
    assert.deepEqual((await entry()).variants, ["First edition"]);
    assert.deepEqual((await call("PUT", `gear/${gen1.id}`, { ...gen1, variants: [] })).variants, []);
    assert.equal((await entry()).variants, undefined);
  } finally { server.close(); db.close(); }
});

test("a step that pours keeps its kind: a timed stir says to stir, also sent on or written fresh", () => {
  const g = (value) => ({ value, unit: "gram" });
  const x = readOne({ steps: [{ kind: "bloom", at_s: 0, to_water: g(45) }, { kind: "stir", at_s: 30, to_water: g(150) }, { at_s: 60, to_water: g(200) }, { kind: "from_1_9", at_s: 90, to_water: g(250) }] });
  assert.deepEqual(x.draft.steps.map((s) => [s.label, s.targetWaterG]), [["Bloom to 45g", 45], ["Stir", 150], ["Pour 1 to 200g", 200], ["Pour 2 to 250g", 250]]);
  const el = (carried) => { const e = recipeElement(x.draft, noGear, {}, carried); valid({ coffeejson: "1.4", recipes: [e] }, "a stir", !carried); return e.steps; };
  assert.deepEqual(el(x.carried).map((s) => s.kind), ["bloom", "stir", undefined, "other"]);
  assert.deepEqual(el(null)[1], { kind: "stir", at_s: 30, to_water: g(150) }, "no default name in the file");
});

test("an edit drops only the translations of the wording it changed", () => {
  const g = (value) => ({ value, unit: "gram" });
  const r = { title: "Cup", lang: "en", description: "Short.", coffee: g(15), water: g(250), notes: "Slowly.",
    steps: [{ kind: "prep", instruction: "Rinse" }, { at_s: 0, to_water: g(50), instruction: "Swirl", label: "Wet" }, { at_s: 40, to_water: g(250), instruction: "Centre" }],
    localizations: { de: { title: "Tasse", description: "Kurz.", notes: "Langsam.", steps: [{ instruction: "Spülen" }, { instruction: "Schwenken", label: "Nass" }, { instruction: "Mitte" }] }, fr: { title: "Tasse FR" }, it: { steps: [{ instruction: "x" }] } } };
  const x = readCoffeeJson({ coffeejson: "1.4", recipes: [r] }, libCtx()).recipes[0], d = x.draft;
  const el = (c) => { const e = recipeElement(c, noGear, {}, x.carried); valid({ coffeejson: "1.4", recipes: [e] }, "translations", false); assert.equal(e.lang, "en"); return e; };
  const de = r.localizations.de;
  // Numbers only: every translation stays.
  const scaled = el({ ...d, doseG: 30, waterG: 500, steps: d.steps.map((s) => ({ ...s, targetWaterG: s.targetWaterG * 2 })) });
  assert.deepEqual([scaled.steps[2].to_water, scaled.localizations.de, scaled.localizations.fr], [g(500), de, r.localizations.fr]);
  // One word each: its own translation goes, and a translation with nothing left.
  const named = el({ ...d, name: "Mug" }).localizations;
  assert.deepEqual([named.de, named.fr], [{ description: "Kurz.", notes: "Langsam.", steps: de.steps }, undefined]);
  const swirled = el({ ...d, steps: d.steps.map((s, i) => i ? s : { ...s, detail: "Stir" }) });
  assert.deepEqual(swirled.localizations.de, { ...de, steps: [de.steps[0], { label: "Nass" }, de.steps[2]] });
  const noted = el({ ...d, notes: d.notes + "\n\nMine." }).localizations.de;
  assert.deepEqual([noted.title, noted.notes, noted.description, noted.steps], ["Tasse", undefined, undefined, de.steps]);
  // Steps added and taken out: the wording follows its step, and a list that never lined up goes.
  const moved = el({ ...d, steps: [{ label: "Pour", detail: "New", targetWaterG: 30, atSec: 0 }, d.steps[1]] });
  assert.deepEqual(moved.localizations.de.steps, [de.steps[0], {}, de.steps[2]]);
  assert.equal(moved.localizations.it, undefined);
  // Someone who reads it in German sees the edit in what they changed and the rest in German.
  const again = readCoffeeJson({ coffeejson: "1.4", recipes: [swirled] }, { ...libCtx(), langs: ["de"] }).recipes[0].draft;
  assert.deepEqual([again.name, ...again.steps.map((s) => [s.label, s.detail])], ["Tasse", ["Nass", "Stir"], ["Pour 2 to 250g", "Mitte"]]);
  // A coffee's new name leaves the roaster's translated description and notes.
  const b = { name: "Lot", lang: "en", description: "Bright.", roaster_notes: ["plum"], localizations: { de: { name: "Los", description: "Hell.", roaster_notes: ["Pflaume"] }, fr: { name: "Le lot" } } };
  const y = readCoffeeJson({ coffeejson: "1.4", beans: [b] }, libCtx()).beans[0];
  const { bean } = beanElement({ ...y.draft, name: "Mine" }, cjVocab(), { roasterNotes: true }, y.carried);
  assert.deepEqual([bean.lang, bean.localizations], ["en", { de: { description: "Hell.", roaster_notes: ["Pflaume"] } }]);
});
