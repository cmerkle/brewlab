// First-run setup ("onboarding") and settings.
import { libraryForAiden, portableAidenJson, storeAiden, takesAiden } from "./aiden-store.js";
import fs from "node:fs";
import { photosToRestore, restorePhotos, RESTORE_LIMIT } from "./backup-photos.js";
import express, { type Response } from "express";
import path from "node:path";
import { type DB, nowIso } from "./db.js";
import { tidyBags, moveBagNotes } from "./bags.js";
import { getSettings, setSettings, isOnboarded, setOnboarded } from "./settings.js";
import { templatesByBrewer, renderTemplate, catalogRecipe, LIBRARY_REPO } from "./catalog.js";
import { placeFilters } from "./routes-filters.js";
import { ownedGear, runSeed, linkGearToCatalog, normalizeGrindSettings, migrateGrindUnits, dropThirdsNotation, migrateEspressoCapable, fillGearProfiles, fillGearAutomatic, fillGearFilterFits, fillGearCoffeeJson, syncGearWithLibrary } from "./seed.js";
import { recipeRow } from "./routes-brew.js";
import { llmConfig, pingLlm, PROVIDERS, ownKey, setOwnKey, aiUse } from "./llm.js";
import { readSecrets, writeSecrets } from "./secrets.js";
import { uidOf, isAdmin } from "./auth.js";
import { householdKeysIn, householdSettings, restoreHousehold } from "./settings.js";

export const DEMO_DIR = process.env.DEMO_DIR || path.resolve("demo");

// Parents before children, so links resolve on restore.
const DATA_TABLES = ["gear_items", "inventory_items", "water_recipes", "coffee_filters", "recipes", "brews", "board_editions", "picks", "tastings", "avoids", "caffeine_drinks"] as const;

function isEmpty(db: DB) {
  return DATA_TABLES.every((t) => (db.prepare(`SELECT COUNT(*) n FROM ${t}`).get() as { n: number }).n === 0);
}

export function setupRouter(db: DB) {
  const r = express.Router();
  const bad = (res: Response, msg: string, code = 400) => res.status(code).json({ error: msg });

  r.get("/setup", (req, res) => res.json({
    onboarded: isOnboarded(db), empty: isEmpty(db), settings: getSettings(db, uidOf(req)),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    // The online demo (DEMO=1): the app shows a banner and leaves out what the demo can't do.
    demo: process.env.DEMO === "1" ? { idleMinutes: Number(process.env.DEMO_IDLE_MIN) || 60, repo: `https://github.com/${LIBRARY_REPO}` } : null,
  }));

  r.put("/settings", (req, res) => {
    const house = householdKeysIn(req.body);
    if (house.length && !isAdmin(req)) return bad(res, `Only the household's admin can change ${house.join(", ")}.`, 403);
    try {
      res.json(setSettings(db, uidOf(req), req.body ?? {}));
    } catch (e: any) {
      bad(res, e?.issues?.[0]?.message ? `Invalid setting: ${e.issues[0].path.join(".")} ${e.issues[0].message}` : "Invalid settings");
    }
  });

  r.post("/setup/complete", (req, res) => {
    if (!isAdmin(req)) return res.json({ onboarded: isOnboarded(db) }); // the household's setup is the admin's
    setOnboarded(db, true);
    res.json({ onboarded: true });
  });
  /** "Run setup again" from Settings — keeps all data, just shows the steps. */
  r.post("/setup/restart", (_req, res) => {
    setOnboarded(db, false);
    res.json({ onboarded: false });
  });

  /* ---------- AI provider (write-only keys; env vars take precedence for the household's) ---------- */
  // scope "household" = the admin's key (and env vars); "own" = this person's own key. Without a
  // scope: GET shows what this person's AI runs on; PUT/DELETE change the admin's household key,
  // or a member's own.
  type Scope = "household" | "own";
  const scopeOf = (req: express.Request): Scope | null => {
    const q = String(req.query.scope ?? "");
    return q === "household" || q === "own" ? q : null;
  };
  const savedFor = (scope: Scope, uid: number) => (scope === "own" ? ownKey(uid) : readSecrets());
  const aiView = (scope: Scope | "effective", uid: number) => {
    const c = llmConfig(undefined, scope);
    const saved = scope === "effective" ? null : savedFor(scope, uid);
    return {
      source: c.source, provider: c.provider, model: c.model, baseUrl: c.baseUrl, enabled: c.enabled,
      researchSupported: c.researchSupported, problem: c.problem,
      // Only whether a key exists — never the key, nor any part of it.
      saved: saved ? { provider: saved.provider, model: saved.model, baseUrl: saved.baseUrl, hasKey: Boolean(saved.apiKey) } : null,
      envOverride: scope !== "own" && c.source === "environment",
      // What this person's AI runs on right now, and whether the admin shares the household's key.
      using: aiUse(), shared: householdSettings(db).sharing.ai,
    };
  };
  const writable = (req: express.Request, res: express.Response): Scope | null => {
    const scope = scopeOf(req) ?? (isAdmin(req) ? "household" : "own");
    if (scope === "household" && !isAdmin(req)) {
      bad(res, "Only the household's admin can change the household's AI key.", 403);
      return null;
    }
    return scope;
  };
  r.get("/ai", (req, res) => {
    const scope = scopeOf(req);
    if (scope === "household" && !isAdmin(req)) return bad(res, "Only the household's admin can see the household's AI settings.", 403);
    // Unscoped: an admin sees the household's key (as before households); a member what they run on.
    res.json(aiView(scope ?? (isAdmin(req) ? "household" : ownKey(uidOf(req)) ? "own" : "effective"), uidOf(req)));
  });
  r.put("/ai", (req, res) => {
    const scope = writable(req, res);
    if (!scope) return;
    const b = req.body ?? {};
    const provider = String(b.provider ?? "");
    if (!(PROVIDERS as readonly string[]).includes(provider)) return bad(res, `Choose a provider: ${PROVIDERS.join(", ")}.`);
    const clean = (v: unknown, max = 500) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
    const prev = savedFor(scope, uidOf(req));
    // A blank key field keeps the saved key (it's never sent back to fill the field).
    const apiKey = clean(b.apiKey, 4000) ?? (prev && prev.provider === provider ? prev.apiKey : null);
    const model = clean(b.model, 200);
    const baseUrl = clean(b.baseUrl, 500);
    if (baseUrl && !/^https?:\/\//i.test(baseUrl)) return bad(res, "The base URL must start with http:// or https://.");
    if (provider !== "openai-compatible" && !apiKey) return bad(res, "Paste an API key for this provider.");
    if (provider !== "anthropic" && !model) return bad(res, "Enter a model id — there's no safe default for this provider.");
    if (provider === "openai-compatible" && !baseUrl) return bad(res, "Enter the base URL of your OpenAI-compatible server (e.g. http://ollama:11434/v1).");
    if (scope === "own") setOwnKey(uidOf(req), { provider, apiKey, model, baseUrl });
    else writeSecrets({ provider, apiKey, model, baseUrl });
    res.json(aiView(scope, uidOf(req)));
  });
  r.delete("/ai", (req, res) => {
    const scope = writable(req, res);
    if (!scope) return;
    if (scope === "own") setOwnKey(uidOf(req), null);
    else writeSecrets(null);
    res.json(aiView(scope, uidOf(req)));
  });
  /** Try the key this person's AI runs on (or ?scope= one). */
  r.post("/ai/test", async (req, res) => {
    const scope = scopeOf(req);
    if (scope === "household" && !isAdmin(req)) return bad(res, "Only the household's admin can test the household's key.", 403);
    const c = llmConfig(undefined, scope ?? "effective");
    if (!c.enabled) return bad(res, c.problem || (scope === "own" ? "Save your own key first." : "No AI provider is set up yet."));
    try {
      let timer: NodeJS.Timeout | undefined;
      const reply = await Promise.race([
        pingLlm(scope ?? "effective"),
        new Promise<string>((_, rej) => { timer = setTimeout(() => rej(new Error("No answer within 60 seconds.")), 60_000); }),
      ]).finally(() => clearTimeout(timer));
      res.json({ ok: true, provider: c.provider, model: c.model, reply: reply.slice(0, 80), researchSupported: c.researchSupported });
    } catch (e: any) {
      // Provider errors can echo part of the key ("Incorrect API key provided: sk-…") — scrub it.
      let msg = String(e?.message ?? e);
      for (const key of [readSecrets()?.apiKey, ownKey(uidOf(req))?.apiKey, process.env.LLM_API_KEY]) if (key) msg = msg.split(key).join("[key]");
      msg = msg.replace(/\b(sk-|sk_|AIza|xai-|gsk_)[A-Za-z0-9_\-*.]{4,}/g, "[key]");
      bad(res, `${c.provider} said: ${msg.slice(0, 300)}`, 502);
    }
  });

  /** Library recipes the user's gear can brew (each brewer, or `?brewerId=` one), rendered in their grinder's units. */
  r.get("/setup/templates", (req, res) => {
    const existing = new Set((db.prepare("SELECT name, brewerId FROM recipes WHERE userId=?").all(uidOf(req)) as any[]).map((x) => `${x.name}::${x.brewerId}`));
    const only = typeof req.query.brewerId === "string" ? req.query.brewerId : undefined;
    res.json(
      templatesByBrewer(ownedGear(db, uidOf(req)), only).map(({ template: t, rendered }) => ({ template: t, x: takesAiden(db, uidOf(req), rendered.brewerId) ? libraryForAiden(rendered, getSettings(db, uidOf(req)).aidenWater).recipe : rendered })).map(({ template: t, x }) => ({
        id: t.id, name: x.name, method: x.method, credit: t.credit ?? null, brewerId: x.brewerId, brewerName: x.brewerName,
        grinderName: x.grinderName, grindSetting: x.grindSetting, grindSize: x.grindSize, grinderId: x.grinderId, doseG: x.doseG, waterG: x.waterG, tempC: x.tempC,
        alreadyAdded: existing.has(`${x.name}::${x.brewerId}`),
      })),
    );
  });
  /** Add library recipes: `items` = [{ id, brewerId }] (that brewer), or the older `ids` (the first brewer that fits). */
  r.post("/recipes/from-templates", (req, res) => {
    const b = req.body ?? {};
    const pairs: { id: string; brewerId?: string }[] | null = Array.isArray(b.items)
      ? b.items.every((x: any) => x && typeof x.id === "string" && typeof x.brewerId === "string") ? b.items.map((x: any) => ({ id: x.id, brewerId: x.brewerId })) : null
      : Array.isArray(b.ids) && b.ids.every((x: unknown) => typeof x === "string") ? b.ids.map((id: string) => ({ id })) : null;
    if (!pairs) return bad(res, "items must be a list of { id, brewerId } (or ids a list of template ids)");
    const owned = ownedGear(db, uidOf(req));
    const t = nowIso();
    const created: unknown[] = [];
    let skipped = 0;
    const tx = db.transaction(() => {
      for (const { id, brewerId } of pairs) {
        const tpl = catalogRecipe(id);
        if (!tpl) throw new Error(`Unknown recipe template "${id}"`);
        let x = renderTemplate(tpl, owned, brewerId);
        if (!x.compatible) throw new Error(`"${tpl.name}" needs a brewer you don't have`);
        if (db.prepare("SELECT 1 FROM recipes WHERE name=? AND brewerId IS ? AND userId=?").get(x.name, x.brewerId, uidOf(req))) {
          skipped++;
          continue;
        }
        // A recipe for an Aiden is its settings: saved as the Aiden brews it, like the recipe editor does.
        const fit = takesAiden(db, uidOf(req), x.brewerId) ? libraryForAiden(x, getSettings(db, uidOf(req)).aidenWater) : null;
        if (fit) x = fit.recipe;
        const info = db.prepare(
          `INSERT INTO recipes (name, brewerId, brewerName, method, coffee, doseG, waterG, tempC, grinderId, grinderName, grindSetting, grindSize, steps, notes, favorite, starter, inventoryId, targetSec, userId, createdAt, updatedAt)
           VALUES (@name, @brewerId, @brewerName, @method, NULL, @doseG, @waterG, @tempC, @grinderId, @grinderName, @grindSetting, @grindSize, @steps, @notes, 0, 1, NULL, @targetSec, @uid, @t, @t)`,
        ).run({ ...x, steps: JSON.stringify(x.steps), uid: uidOf(req), t });
        if (fit?.aiden) storeAiden(db, Number(info.lastInsertRowid), fit.aiden);
        created.push(recipeRow(db.prepare("SELECT * FROM recipes WHERE id=?").get(info.lastInsertRowid)));
      }
    });
    try {
      tx();
      res.json({ created, skipped });
    } catch (e: any) {
      bad(res, e.message);
    }
  });

  /** Demo data (fictional) — only into an empty instance. */
  r.post("/setup/demo", (_req, res) => {
    if (!isEmpty(db)) return bad(res, "Demo data can only be loaded into an empty Brewlab.", 409);
    try {
      const report = runSeed(db, DEMO_DIR);
      moveBagNotes(db);
      res.json({ ok: true, report });
    } catch (e: any) {
      bad(res, `Couldn't load the demo: ${e.message}`, 500);
    }
  });

  /** Restore a Brewlab JSON export (More → Settings → Backups → Export all data) — only into an empty instance. */
  r.post("/setup/restore", (req, res, next) => {
    if (!isAdmin(req) || process.env.DEMO === "1") return bad(res, "Only an admin on a self-hosted install can restore a backup.", 403);
    if (!isEmpty(db)) return bad(res, "A backup can only be restored into an empty Brewlab.", 409);
    next();
  }, express.json({ limit: RESTORE_LIMIT }), (req, res) => {
    // Another restore could have completed while this request body was uploading.
    if (!isEmpty(db)) return bad(res, "A backup can only be restored into an empty Brewlab.", 409);
    const ex = req.body;
    if (!ex || ex.app !== "brewlab") return bad(res, "That file isn't a Brewlab export (More → Settings → Backups → Export all data).");
    const counts: Record<string, number> = {};
    const writtenPhotos: string[] = [];
    try {
      const files = photosToRestore(ex);
      db.transaction(() => {
        db.pragma("defer_foreign_keys = ON"); // checked at commit, after every table is in
        // The household's people first (exports since 0.9; no passwords — sign-in starts off).
        for (const u of Array.isArray(ex.users) ? ex.users : []) {
          if (!Number.isInteger(u?.id) || typeof u?.name !== "string") continue;
          db.prepare(`INSERT INTO users (id, name, username, role, createdAt, updatedAt) VALUES (@id, @name, @username, @role, @createdAt, @updatedAt)
            ON CONFLICT(id) DO UPDATE SET name=excluded.name, username=excluded.username, role=excluded.role`)
            .run({ id: u.id, name: u.name.slice(0, 60), username: typeof u.username === "string" ? u.username : null, role: u.id === 1 || u.role === "admin" ? "admin" : "member", createdAt: u.createdAt ?? nowIso(), updatedAt: nowIso() });
        }
        if (Array.isArray(ex.users)) counts.users = ex.users.length;
        // Older exports: the one Discover status is the admin's.
        if (Array.isArray(ex.refresh_state) && ex.refresh_state[0] && !Array.isArray(ex.discover_state))
          ex.discover_state = [{ userId: 1, lastRunAt: ex.refresh_state[0].lastRunAt ?? null, lastStatus: ex.refresh_state[0].lastStatus ?? null, lastNote: ex.refresh_state[0].lastNote ?? null }];
        for (const table of [...DATA_TABLES, "refresh_candidates", "user_settings", "discover_state", "brew_drinkers", "bag_notes", "brew_suggestions", "coffee_uses", "bag_corrections", "gear_care", "brew_ops"] as const) {
          const rows: any[] = Array.isArray(ex[table]) ? ex[table] : [];
          if (!rows.length) continue;
          const cols = new Set((db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name));
          if (table === "user_settings" || table === "discover_state") db.prepare(`DELETE FROM ${table}`).run();
          for (const row0 of rows) {
            // An older export can say which Aiden a recipe is on: that was another install's.
            const row = table === "recipes" && row0?.aidenProfile ? { ...row0, aidenProfile: portableAidenJson(row0.aidenProfile) } : row0;
            const keys = Object.keys(row).filter((k) => cols.has(k));
            db.prepare(`INSERT INTO ${table} (${keys.join(",")}) VALUES (${keys.map((k) => "@" + k).join(",")})`).run(Object.fromEntries(keys.map((k) => [k, row[k]])));
          }
          counts[table] = rows.length;
        }
        restoreHousehold(db, ex.household);
        // A deleted brew's id can be given out again here: its waiting copies must not find the new one.
        db.prepare("UPDATE brew_ops SET brewId=0 WHERE brewId NOT IN (SELECT id FROM brews)").run();
        linkGearToCatalog(db); // exports from before the gear library
        fillGearCoffeeJson(db); // … and from before gear had CoffeeJSON ids
        db.prepare("UPDATE picks SET priceCurrency='USD' WHERE priceAmount IS NOT NULL AND priceCurrency IS NULL").run(); // exports from before the currency setting
        db.prepare("UPDATE refresh_candidates SET data=json_set(data,'$.priceCurrency','USD') WHERE json_valid(data) AND json_extract(data,'$.priceAmount') IS NOT NULL AND json_extract(data,'$.priceCurrency') IS NULL").run();
        normalizeGrindSettings(db); // exports from before numeric grind settings
        migrateGrindUnits(db); // old library grinder settings and linked records move together
        placeFilters(db);
        dropThirdsNotation(db); // exports from when a dial in thirds was written 5.1 for 5⅓
        syncGearWithLibrary(db); // the same as at startup: newer library data such as the burr contact point
        tidyBags(db);
        moveBagNotes(db);
        migrateEspressoCapable(db);
        // … and from before brewers said which take brew profiles: only rows without the field (an explicit null is "none").
        fillGearProfiles(db, true, new Set((Array.isArray(ex.gear_items) ? ex.gear_items : []).filter((g: any) => g && typeof g === "object" && !("profiles" in g)).map((g: any) => String(g.id))));
        fillGearAutomatic(db);
        fillGearFilterFits(db);
        setOnboarded(db, true);
        restorePhotos(files, writtenPhotos);
      })();
    } catch (e: any) {
      for (const file of writtenPhotos) fs.rmSync(file, { force: true });
      return bad(res, `Restore failed — nothing was changed: ${e.message}`, 500);
    }
    res.json({ ok: true, counts });
  });

  return r;
}
