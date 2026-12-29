// Gear care reminders (src/shared/care.ts): what's due on the gear this person sees, and marking it done.
// Usage counts every brew made on the gear, whoever in the household made it: the burrs don't care.
import express from "express";
import { nowIso, type DB } from "./db.js";
import { getSettings } from "./settings.js";
import { visibleRow, visibleRows } from "./sharing.js";
import { uidOf } from "./auth.js";
import { loadGearCare } from "./catalog.js";
import { inUse } from "../shared/gear.js";
import { careInterval, careProgress, careTasksFor, isOff, type CareItem, type GearCare } from "../shared/care.js";

const DAY = 86_400_000;
const HISTORY = 10;

const ownCare = (raw: string | null): GearCare | null => {
  try { return raw ? JSON.parse(raw) : null; } catch { return null; }
};

export function careItems(db: DB, uid: number, now = new Date()): CareItem[] {
  const { gearCare } = getSettings(db, uid);
  if (!gearCare.enabled) return [];
  const { tasks } = loadGearCare();
  // Older apps could save times with an offset or a day alone: compared in UTC. Nothing after now counts yet (a few minutes' grace for a fast clock).
  const when = "COALESCE(strftime('%Y-%m-%dT%H:%M:%fZ', brewedAt), brewedAt)";
  const until = new Date(now.getTime() + 5 * 60_000).toISOString();
  const grams = db.prepare(`SELECT COALESCE(SUM(doseG),0) n FROM brews WHERE grinderId=? AND ${when}>? AND ${when}<=?`);
  const count = db.prepare(`SELECT COUNT(*) n FROM brews WHERE brewerId=? AND ${when}>? AND ${when}<=?`);
  const history = db.prepare("SELECT id, doneAt FROM gear_care WHERE gearId=? AND task=? ORDER BY doneAt DESC, id DESC LIMIT ?");
  const out: CareItem[] = [];
  for (const g of visibleRows<any>(db, uid, "gear", { order: "name COLLATE NOCASE" })) {
    if (!inUse(g)) continue; // put away: nothing to look after
    const own = ownCare(g.care);
    for (const t of careTasksFor(g, own, tasks)) {
      const interval = careInterval(t, own, gearCare.intervals);
      if (isOff(interval)) continue;
      const done = history.all(g.id, t.id, HISTORY) as CareItem["history"];
      // Never done: from when reminders were switched on, or when the gear was added if that's later.
      const started = [gearCare.since ?? g.createdAt, g.createdAt].sort().at(-1) as string;
      const since = done[0]?.doneAt ?? started;
      const { n } = (t.unit === "g" ? grams : count).get(g.id, since, until) as { n: number };
      const days = Math.max(0, Math.floor((now.getTime() - Date.parse(since)) / DAY));
      out.push({ gearId: g.id, task: t.id, label: t.label, unit: t.unit, interval, own: Boolean(own?.[t.id]), since, used: Math.round(n * 10) / 10, days, due: careProgress(interval, n, days) >= 1, history: done });
    }
  }
  return out;
}

export function careRouter(db: DB) {
  const r = express.Router();
  const state = (uid: number) => ({ tasks: loadGearCare().tasks, items: careItems(db, uid) });
  r.get("/care", (req, res) => res.json(state(uidOf(req))));
  /** Mark a task done, now or at an earlier time (`doneAt`). */
  r.post("/gear/:id/care", (req, res) => {
    const uid = uidOf(req);
    const g = visibleRow<any>(db, uid, "gear", req.params.id);
    if (!g) return res.status(404).json({ error: "Gear not found" });
    if (!careTasksFor(g, ownCare(g.care), loadGearCare().tasks).some((t) => t.id === req.body?.task)) return res.status(400).json({ error: "This gear doesn't have that care task." });
    const at = req.body?.doneAt == null ? Date.now() : typeof req.body.doneAt === "string" ? Date.parse(req.body.doneAt) : NaN;
    if (!Number.isFinite(at)) return res.status(400).json({ error: "Enter the day it was done." });
    if (at > Date.now() + 5 * 60_000) return res.status(400).json({ error: "The day it was done can't be in the future." });
    db.prepare("INSERT INTO gear_care (gearId, task, doneAt, userId) VALUES (?,?,?,?)").run(g.id, req.body.task, new Date(Math.min(at, Date.parse(nowIso()))).toISOString(), uid);
    res.json(state(uid));
  });
  /** Take back a "done" (a wrong tap or date). */
  r.delete("/care/:id", (req, res) => {
    const uid = uidOf(req);
    const row = db.prepare("SELECT gearId FROM gear_care WHERE id=?").get(Number(req.params.id)) as { gearId: string } | undefined;
    if (!row || !visibleRow(db, uid, "gear", row.gearId)) return res.status(404).json({ error: "Not found" });
    db.prepare("DELETE FROM gear_care WHERE id=?").run(Number(req.params.id));
    res.json(state(uid));
  });
  return r;
}
