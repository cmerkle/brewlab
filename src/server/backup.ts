// Backups: consistent SQLite snapshots (online backup API, safe while the app runs)
// into /data/backups with rotation, plus a full JSON export of every table.
import { portableAidenJson } from "./aiden-store.js";
import express from "express";
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { type DB, DATA_DIR, UPLOAD_DIR, nowIso } from "./db.js";
import { isAdmin } from "./auth.js";
import { exportPhotos, RESTORE_LIMIT } from "./backup-photos.js";
import { householdSettings, portableHousehold, setSettings } from "./settings.js";

export const BACKUP_DIR = process.env.BACKUP_DIR || path.join(DATA_DIR, "backups");
export const BACKUP_KEEP = Math.max(1, Number(process.env.BACKUP_KEEP || 14));
const NAME_RE = /^brewlab-\d{4}-\d{2}-\d{2}(?:_\d{6})?\.db$/;

function stamp(withTime: boolean) {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  const day = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  return withTime ? `${day}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}` : day;
}

export function listBackups() {
  if (!fs.existsSync(BACKUP_DIR)) return [];
  return fs
    .readdirSync(BACKUP_DIR)
    .filter((f) => NAME_RE.test(f))
    .map((f) => {
      const st = fs.statSync(path.join(BACKUP_DIR, f));
      return { name: f, bytes: st.size, createdAt: st.mtime.toISOString() };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** How many snapshots to keep: the user's setting (More → Settings → Backups), else BACKUP_KEEP. */
export const keepFor = (db: DB) => householdSettings(db).backupKeep ?? BACKUP_KEEP;

/** Delete all but the newest `keep` snapshots; returns the names removed. */
export function pruneBackups(keep: number) {
  const old = listBackups().slice(keep).map((b) => b.name);
  for (const name of old) fs.rmSync(path.join(BACKUP_DIR, name), { force: true });
  return old;
}

/** Snapshot the database; nightly runs use one file per day, manual ones are timestamped. */
export async function createBackup(db: DB, kind: "nightly" | "manual") {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const name = `brewlab-${stamp(kind === "manual")}.db`;
  const file = path.join(BACKUP_DIR, name);
  const tmp = `${file}.partial`;
  await db.backup(tmp);
  fs.renameSync(tmp, file);
  pruneBackups(keepFor(db));
  const photos = householdSettings(db).backupPhotos ? mirrorUploads(db) : null;
  return { name, bytes: fs.statSync(file).size, ...(photos ? { photos } : {}) };
}

/** Where `settings.backupPhotos` keeps its copy of the uploads (photos, avatars). */
export const PHOTO_MIRROR = path.join(BACKUP_DIR, "uploads");

/** The uploads a database refers to, relative to the uploads folder ("bag-….jpg", "brew-….jpg", "avatars/….jpg"). */
function uploadsUsedBy(db: Database.Database): string[] {
  const out: string[] = [];
  const rel = (v: unknown) => { if (typeof v === "string" && v.startsWith("/uploads/")) out.push(v.slice("/uploads/".length)); };
  const each = (sql: string, f: (row: any) => void) => { try { for (const row of db.prepare(sql).all()) f(row); } catch { /* an older snapshot without that column */ } };
  each("SELECT photo FROM inventory_items WHERE photo IS NOT NULL", (r) => rel(r.photo));
  each("SELECT photo FROM gear_items WHERE photo IS NOT NULL UNION SELECT photo FROM coffee_filters WHERE photo IS NOT NULL", (r) => rel(r.photo));
  each("SELECT avatar FROM users WHERE avatar IS NOT NULL", (r) => rel(r.avatar));
  each("SELECT photos FROM brews WHERE photos IS NOT NULL AND photos <> '[]'", (r) => {
    try { const list = JSON.parse(r.photos); if (Array.isArray(list)) list.forEach(rel); } catch { /* not JSON */ }
  });
  return out;
}

/** Files under a folder, relative to it, including one level of subfolders (avatars/). */
function filesUnder(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => d.isFile() ? [d.name]
    : d.isDirectory() ? fs.readdirSync(path.join(dir, d.name), { withFileTypes: true }).filter((f) => f.isFile()).map((f) => `${d.name}/${f.name}`) : []);
}

/**
 * Bring the photo copy up to date: new or changed uploads (bag, gear and brew photos, profile pictures) are copied, not the whole
 * folder each time. A file gone from the uploads stays while the live database or any kept snapshot still refers to it, so
 * restoring any snapshot you keep finds its photos.
 */
export function mirrorUploads(db: DB): { copied: number; removed: number; files: number } {
  fs.mkdirSync(PHOTO_MIRROR, { recursive: true });
  const live = filesUnder(UPLOAD_DIR);
  let copied = 0, removed = 0;
  for (const name of live) {
    const from = path.join(UPLOAD_DIR, name), to = path.join(PHOTO_MIRROR, name);
    const a = fs.statSync(from), b = fs.existsSync(to) ? fs.statSync(to) : null;
    if (b && b.size === a.size && b.mtimeMs >= a.mtimeMs) continue;
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, `${to}.partial`);
    fs.renameSync(`${to}.partial`, to);
    copied++;
  }
  const keep = new Set([...live, ...uploadsUsedBy(db)]);
  for (const b of listBackups()) {
    let snap: Database.Database | null = null;
    try {
      snap = new Database(path.join(BACKUP_DIR, b.name), { readonly: true, fileMustExist: true });
      for (const name of uploadsUsedBy(snap)) keep.add(name);
    } catch {
      return { copied, removed, files: live.length }; // a snapshot we can't read: remove nothing this time
    } finally { snap?.close(); }
  }
  for (const name of filesUnder(PHOTO_MIRROR)) {
    if (keep.has(name) && !name.endsWith(".partial")) continue;
    fs.rmSync(path.join(PHOTO_MIRROR, name), { force: true });
    removed++;
  }
  return { copied, removed, files: live.length };
}

const TABLES = ["gear_items", "water_recipes", "coffee_filters", "recipes", "brews", "inventory_items", "board_editions", "picks", "tastings", "avoids", "refresh_candidates", "user_settings", "discover_state", "brew_drinkers", "bag_notes", "brew_suggestions", "coffee_uses", "caffeine_drinks", "bag_corrections", "gear_care", "brew_ops"];

export function exportAll(db: DB) {
  const out: Record<string, unknown> = { app: "brewlab", exportedAt: nowIso() };
  // The household's people without their passwords: after a restore they sign in again once the
  // admin has set new ones (sign-in starts off).
  out.users = db.prepare("SELECT id, name, username, role, createdAt, updatedAt FROM users ORDER BY id").all();
  out.household = portableHousehold(db);
  for (const t of TABLES) out[t] = db.prepare(`SELECT * FROM ${t}`).all();
  // Which Aiden a recipe is on belongs to this install and that person's Fellow account: elsewhere it has to be sent again.
  out.recipes = (out.recipes as { aidenProfile?: string | null }[]).map((r) => ({ ...r, aidenProfile: portableAidenJson(r.aidenProfile) }));
  return out;
}

export function backupRouter(db: DB) {
  const r = express.Router();
  const state = () => ({ dir: BACKUP_DIR, keep: keepFor(db), keepDefault: BACKUP_KEEP, custom: householdSettings(db).backupKeep != null, backups: listBackups(),
    photos: householdSettings(db).backupPhotos, photoDir: PHOTO_MIRROR });
  r.get("/backups", (_req, res) => res.json(state()));
  // Retention: { keep: number } or { keep: null } for the BACKUP_KEEP default. Applies right away.
  r.put("/backups/retention", (req, res) => {
    const keep = req.body?.keep;
    if (keep !== null && !(Number.isInteger(keep) && keep >= 1 && keep <= 365)) return res.status(400).json({ error: "Keep between 1 and 365 backups" });
    setSettings(db, 1, { backupKeep: keep }); // a household setting (user id doesn't matter)
    const removed = pruneBackups(keepFor(db));
    res.json({ ...state(), removed });
  });
  // Keep a copy of the uploads alongside the snapshots ({ photos: boolean }); turning it on copies them right away.
  r.put("/backups/photos", (req, res) => {
    if (typeof req.body?.photos !== "boolean") return res.status(400).json({ error: "photos must be true or false" });
    setSettings(db, 1, { backupPhotos: req.body.photos });
    try {
      res.json({ ...state(), ...(req.body.photos ? { mirrored: mirrorUploads(db) } : {}) });
    } catch (e: any) {
      res.status(500).json({ error: `Couldn't copy the photos: ${e.message}` });
    }
  });
  r.post("/backups", async (_req, res) => {
    try {
      res.json(await createBackup(db, "manual"));
    } catch (e: any) {
      res.status(500).json({ error: `Backup failed: ${e.message}` });
    }
  });
  r.get("/backups/:name", (req, res) => {
    const name = req.params.name;
    if (!NAME_RE.test(name) || !fs.existsSync(path.join(BACKUP_DIR, name))) return res.status(404).json({ error: "Backup not found" });
    res.download(path.join(BACKUP_DIR, name), name);
  });
  r.delete("/backups/:name", (req, res) => {
    const name = req.params.name;
    if (!NAME_RE.test(name) || !fs.existsSync(path.join(BACKUP_DIR, name))) return res.status(404).json({ error: "Backup not found" });
    fs.rmSync(path.join(BACKUP_DIR, name));
    res.json(state());
  });
  r.get("/export", (req, res) => {
    if (!isAdmin(req)) return res.status(403).json({ error: "Only the household’s admin can export all data." });
    try {
      const out = exportAll(db);
      const withPhotos = req.query.photos === "1" && process.env.DEMO !== "1";
      if (withPhotos) out.photos = exportPhotos(out);
      const json = JSON.stringify(out);
      if (withPhotos && Buffer.byteLength(json) > RESTORE_LIMIT)
        return res.status(413).json({ error: "The export is too large to restore as JSON. Copy the whole data volume to keep your photos." });
      res.setHeader("Content-Disposition", `attachment; filename="brewlab-export-${stamp(false)}${withPhotos ? "-with-photos" : ""}.json"`);
      res.type("json").send(json);
    } catch (e) {
      res.status(422).json({ error: e instanceof Error ? e.message : "Couldn't export the photos." });
    }
  });
  return r;
}
