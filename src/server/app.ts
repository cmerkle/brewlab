import express from "express";
import compression from "compression";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import cron from "node-cron";
import { openDb, UPLOAD_DIR, DB_PATH, type DB } from "./db.js";
import { seedIfNeeded, counts, linkGearToCatalog, normalizeGrindSettings, migrateGrindUnits, dropThirdsNotation, syncGearWithLibrary, migrateEspressoCapable, fillGearProfiles, fillGearAutomatic, fillGearFilterFits, fillGearCoffeeJson } from "./seed.js";
import { loadCatalog, loadFilterCatalog, loadWaterCatalog } from "./catalog.js";
import { brewRouter, sweepUploads, mayUsePhoto, mayViewBrewPhoto } from "./routes-brew.js";
import { backupRouter, createBackup } from "./backup.js";
import { careRouter } from "./routes-care.js";
import { notifyDue, notifyRouter } from "./notify.js";
import { waterRouter } from "./routes-water.js";
import { filterRouter, placeFilters } from "./routes-filters.js";
import { tidyBags, moveBagNotes } from "./bags.js";
import { discoverRouter, runRefresh } from "./routes-discover.js";
import { llmConfig, runAs } from "./llm.js";
import { tesseractAvailable } from "./imports.js";
import { setupRouter } from "./routes-setup.js";
import { markExistingInstallOnboarded, applySeedTaste, migrateTastePrefs, getSettings, householdSettings } from "./settings.js";
import { SEED_DIR } from "./seed.js";
import { aboutRouter, dailyUpdateCheck, VERSION } from "./about.js";
import { aidenRouter } from "./routes-aiden.js";
import { coffeeJsonRouter } from "./routes-coffeejson.js";
import { metricsHandler } from "./metrics.js";
import { authenticate, authRouter, userOf, uidOf } from "./auth.js";

const here = path.dirname(fileURLToPath(import.meta.url));

/** Startup tidy-ups and migrations on a database (logs what changed). */
export function prepareDb(db: ReturnType<typeof openDb>) {
  const lib = loadCatalog();
  if (lib.errors.length) console.warn(`[catalog] ${lib.errors.length} invalid library file(s):\n  ${lib.errors.join("\n  ")}`);
  else console.log(`[catalog] ${lib.gear.length} gear models, ${lib.recipes.length} recipe templates`);
  const wlib = loadWaterCatalog();
  if (wlib.errors.length) console.warn(`[catalog] ${wlib.errors.length} problem(s) in the water library:\n  ${wlib.errors.join("\n  ")}`);
  else console.log(`[catalog] ${wlib.recipes.length} water recipes, ${wlib.additives.length} additives`);
  const flib = loadFilterCatalog();
  if (flib.errors.length) console.warn(`[catalog] ${flib.errors.length} problem(s) in the filter library:\n  ${flib.errors.join("\n  ")}`);
  const seeded = seedIfNeeded(db);
  const linked = linkGearToCatalog(db);
  if (linked) console.log(`[catalog] linked ${linked} existing gear item(s) to the library`);
  const grinds = normalizeGrindSettings(db);
  if (grinds) console.log(`[grind] ${grinds} grind setting(s) converted to plain numbers`);
  for (const id of migrateGrindUnits(db)) console.log(`[grind] ${id}: converted to clicks`);
  placeFilters(db);
  for (const id of dropThirdsNotation(db)) console.log(`[grind] ${id}: settings such as 5.1 are now the thirds they stood for (5⅓)`);
  const synced = syncGearWithLibrary(db);
  for (const id of synced.updated) console.log(`[catalog] ${id}: ranges updated from the gear library`);
  for (const m of synced.merged) console.log(`[catalog] ${m}: methods added from the gear library (your own ranges kept)`);
  for (const id of synced.contact) console.log(`[catalog] ${id}: burr contact point added from the gear library`);
  for (const id of migrateEspressoCapable(db)) console.log(`[gear] ${id}: "not espresso-capable" is now "can't do espresso"`);
  for (const id of fillGearProfiles(db)) console.log(`[gear] ${id}: takes brew profiles (from the gear library)`);
  for (const id of fillGearAutomatic(db)) console.log(`[gear] ${id}: brews by itself, so no pour timer`);
  const takes = fillGearFilterFits(db);
  if (takes.length) console.log(`[catalog] filter shapes added to ${takes.length} brewer(s) from the gear library`);
  const cj = fillGearCoffeeJson(db);
  if (cj.length) console.log(`[catalog] CoffeeJSON ids or versions added to ${cj.length} gear item(s) from the library`);
  const tidied = tidyBags(db);
  if (tidied.roast) console.log(`[stash] ${tidied.roast} roast level(s) matched to the roast list`);
  if (tidied.tags) console.log(`[stash] tasting notes moved into tags on ${tidied.tags} bag(s)`);
  if (tidied.elevation) console.log(`[stash] elevation read into numbers (metres) on ${tidied.elevation} bag(s)`);
  const moved = moveBagNotes(db);
  if (moved) console.log(`[stash] ${moved} bag rating(s)/note(s) are now their owner's own`);
  if (seeded) console.log("First run — seed imported:", seeded);
  // Installs that already have data (seeded, or from before first-run setup existed) skip it.
  if (markExistingInstallOnboarded(db)) console.log("[setup] existing data — first-run setup skipped");
  if (migrateTastePrefs(db)) console.log("[discover] taste settings moved to tag-based preferences (what was on stays on)");
  if (applySeedTaste(db, SEED_DIR)) console.log("[discover] taste settings applied from seed data (taste.json)");
  // No automatic recipe de-duplication: recipes that look alike can differ in what the comparison
  // doesn't see (favorite, sharing, owner), and deleting one silently loses that. New identical
  // recipes are refused when they're made instead (identicalExists, 409).
}

/**
 * Headers on every response: no framing by other sites (clickjacking), no MIME sniffing, and no
 * full URL in the Referer when following a link out. The CSP only sets frame-ancestors, so the
 * inline theme script in index.html keeps working.
 */
export function securityHeaders(_req: express.Request, res: express.Response, next: express.NextFunction) {
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");
  next();
}

/** Gzip for pages, scripts and JSON. The assistant's streamed lines go out as they're written, uncompressed. */
export const compress = compression({
  filter: (req, res) => !String(res.getHeader("Content-Type") ?? "").includes("ndjson") && compression.filter(req, res),
}) as express.RequestHandler;

/** The JSON API for one database: everything under /api (plus /metrics), ending in the 404 and error handlers. */
export function apiApp(db: ReturnType<typeof openDb>) {
  const app = express();
  app.disable("x-powered-by");
  // Behind a reverse proxy: req.secure (secure cookies) and req.ip (sign-in limits) from its headers.
  if (Number(process.env.TRUST_PROXY_HOPS) > 0) app.set("trust proxy", Number(process.env.TRUST_PROXY_HOPS));
  const json = express.json({ limit: "2mb" });
  app.use((req, res, next) => {
    // Restore has its own parser and size limit after authentication.
    if (req.method === "POST" && /^\/api\/(setup\/restore|assistant)\/?$/i.test(req.path)) return next(); // the assistant's messages can carry photos
    json(req, res, next);
  });
  app.use(authenticate(db)); // req.user on everything below (the admin while sign-in is off)
  // AI calls in this request use this person's key (or the household's, when they may).
  app.use((req, _res, next) => {
    const u = userOf(req);
    if (!u) return next();
    runAs({ uid: u.id, admin: u.role === "admin", shared: () => householdSettings(db).sharing.ai }, next);
  });

  app.get("/api/health", async (req, res) => {
    // Signed out (with sign-in on): just that it's up, for health checks.
    if (!userOf(req)) return res.json({ ok: true, version: VERSION });
    const c = llmConfig();
    res.json({
      ok: true, db: process.env.DEMO === "1" ? "in memory (online demo)" : DB_PATH, llm: c.enabled,
      llmProvider: { provider: c.provider, model: c.model, baseUrl: c.baseUrl, researchSupported: c.researchSupported, problem: c.problem },
      ocr: process.env.DEMO !== "1" && (await tesseractAvailable()), counts: counts(db), tz: process.env.TZ ?? null, version: VERSION,
    });
  });
  app.get("/metrics", metricsHandler(db)); // Prometheus; off unless switched on in Settings
  app.use("/api", authRouter(db));
  app.use("/api", brewRouter(db));
  app.use("/api", backupRouter(db));
  app.use("/api", waterRouter(db));
  app.use("/api", filterRouter(db));
  app.use("/api", careRouter(db));
  app.use("/api", notifyRouter(db));
  app.use("/api", setupRouter(db));
  app.use("/api", aboutRouter(db));
  app.use("/api", aidenRouter(db));
  app.use("/api", coffeeJsonRouter(db));
  app.use("/api/discover", discoverRouter(db));
  app.use("/api", (_req, res) => res.status(404).json({ error: "Not found" }));
  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error(err);
    res.status(err?.status || 500).json({ error: err?.type === "entity.parse.failed" ? "Malformed JSON" : err?.type === "entity.too.large" ? "This file is too large to restore as JSON. Restore the data volume instead." : "Server error" });
  });
  return app;
}

/** The built web app (dist/public), with index.html for every other path; null when not built. */
export function staticApp() {
  const pub = path.join(here, "..", "public"); // dist/server/app.js → dist/public
  if (!fs.existsSync(pub)) return null;
  const app = express.Router();
  // Built files carry a content hash in their name, so a phone never has to ask again for one it has.
  app.use("/assets", express.static(path.join(pub, "assets"), { index: false, immutable: true, maxAge: "1y" }));
  app.use(express.static(pub, { index: false }));
  app.get("*", (_req, res) => res.sendFile(path.join(pub, "index.html")));
  return app;
}

/**
 * Who may open an uploaded file: a profile picture, anyone signed in (the household sees them); a
 * bag or gear photo, whoever can see that bag or gear (they may not be shared); a photo nothing uses yet (just
 * uploaded for a new one), only the person who uploaded it. Anything else: not found.
 */
function uploadGuard(db: DB) {
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    let rel: string;
    try { rel = decodeURIComponent(req.path).replace(/^\/+/, ""); } catch { return res.status(404).end(); } // "/uploads/%"
    if (/^avatars\/[^/]+$/.test(rel)) return next();
    if (!/^[^/]+$/.test(rel)) return res.status(404).end();
    if (rel.startsWith("brew-")) {
      if (!mayViewBrewPhoto(db, uidOf(req), `/uploads/${rel}`)) return res.status(404).end();
      res.setHeader("Cache-Control", "private, no-store");
      return next();
    }
    return mayUsePhoto(db, uidOf(req), `/uploads/${rel}`) ? next() : res.status(404).end();
  };
}

export function createApp(db = openDb()) {
  prepareDb(db);
  const app = express();
  app.disable("x-powered-by");
  app.use(securityHeaders);
  app.use(compress);
  app.use(apiApp(db));
  app.use("/uploads", authenticate(db), uploadGuard(db), express.static(UPLOAD_DIR, { fallthrough: false }));
  const pub = staticApp();
  if (pub) app.use(pub);
  return { app, db };
}

export function startServer() {
  const { app, db } = createApp();
  const port = Number(process.env.PORT || 7642);
  const host = process.env.HOST || "0.0.0.0";
  app.listen(port, host, () => console.log(`Brewlab ${VERSION} listening on http://${host}:${port} (TZ=${process.env.TZ ?? "system"})`));
  const c = llmConfig();
  if (c.problem) console.warn(`[llm] ${c.problem} — LLM features are off; using OCR / manual fallbacks.`);
  else if (c.enabled) console.log(`[llm] ${c.provider} · ${c.model}${c.baseUrl ? ` @ ${c.baseUrl}` : ""} · research ${c.researchSupported ? "on" : "manual (no web search)"}`);
  else console.log("[llm] no LLM configured — using OCR / manual fallbacks.");

  const swept = sweepUploads(db);
  if (swept) console.log(`[uploads] removed ${swept} unused photo(s)`);

  if (process.env.DISABLE_CRON !== "1") dailyUpdateCheck(db).catch(() => {}); // on start too, at most once a day

  // Weekly refresh: Mondays 08:00 local time (TZ).
  if (process.env.DISABLE_CRON !== "1") {
    // Reminders by push and email, each person at their hour; every hour, so one that failed or was missed is tried again.
    cron.schedule("0 * * * *", () => { notifyDue(db).catch((e) => console.warn(`[notify] ${e?.message ?? e}`)); });
    // Nightly backup 03:00 local (+ unused-upload sweep).
    cron.schedule(
      "0 3 * * *",
      async () => {
        try {
          const b = await createBackup(db, "nightly");
          console.log(`[backup] ${b.name} (${b.bytes} bytes)`);
        } catch (e) {
          console.error("[backup] failed:", e);
        }
        sweepUploads(db);
        // Optional (off by default): is there a newer release on GitHub?
        const u = await dailyUpdateCheck(db);
        if (u?.error) console.warn(`[update] ${u.error}`);
        else if (u) console.log(`[update] latest release: ${u.latest ?? "none yet"}`);
      },
      { timezone: process.env.TZ || "UTC" },
    );
    cron.schedule(
      "0 8 * * 1",
      async () => {
        // Each person's own board (those who have Discover on).
        for (const u of db.prepare("SELECT id, name FROM users ORDER BY id").all() as { id: number; name: string }[]) {
          if (!getSettings(db, u.id).discoverEnabled) continue;
          const role = (db.prepare("SELECT role FROM users WHERE id=?").get(u.id) as { role: string }).role;
          const r = await runAs({ uid: u.id, admin: role === "admin", shared: () => householdSettings(db).sharing.ai }, () => runRefresh(db, u.id, { trigger: "schedule" }));
          console.log(`[refresh] ${u.name}: ${r.status}: ${r.note}`);
        }
      },
      { timezone: process.env.TZ || "UTC" },
    );
  }
}
