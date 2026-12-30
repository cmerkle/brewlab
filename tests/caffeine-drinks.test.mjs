// Caffeine from drinks the person didn't brew: the day's caffeine counts them, nothing else does.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-cafdrink-"));
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { assistantContext } = await import("../dist/server/assistant-tools.js");
const { getSettings } = await import("../dist/server/settings.js");
const { exportAll } = await import("../dist/server/backup.js");
const { dailyCaffeine, householdCaffeine } = await import("../dist/shared/insights.js");
const { drinkCups } = await import("../dist/shared/caffeine.js");

const db = openDb(path.join(process.env.DATA_DIR, "brewlab.db"));
const { app } = createApp(db);
const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
const raw = (method, url, body) => fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
const call = async (method, url, body) => { const res = await raw(method, `/api${url}`, body); return { status: res.status, body: await res.json() }; };
test.after(() => { server.close(); db.close(); });

test("added, changed, removed; bad ones refused", async () => {
  const now = new Date().toISOString();
  const made = await call("POST", "/caffeine-drinks", { name: " Café latte ", mg: 150, drankAt: now });
  assert.equal(made.status, 201);
  assert.deepEqual([made.body.name, made.body.mg, made.body.drankAt], ["Café latte", 150, now]);
  for (const bad of [{ name: "" }, { mg: 0 }, { mg: 2001 }, { mg: null }, { drankAt: "yesterday" }, { drankAt: new Date(Date.now() + 3600_000).toISOString() }])
    assert.equal((await call("POST", "/caffeine-drinks", { name: "x", mg: 10, drankAt: now, ...bad })).status, 400, JSON.stringify(bad));
  assert.equal((await call("PUT", `/caffeine-drinks/${made.body.id}`, { name: "Latte", mg: 120, drankAt: now })).body.mg, 120);
  assert.equal((await call("PUT", "/caffeine-drinks/999", { name: "x", mg: 1, drankAt: now })).status, 404);

  const intake = assistantContext(db, 1, getSettings(db, 1)).tools.find((t) => t.name === "caffeine_intake").run({ period: "today" }).result;
  assert.equal(intake.estimatedTodayMg, 120);
  assert.equal(intake.notBrewed[0].name, "Latte");
  await call("PUT", "/settings", { metrics: true });
  const metrics = await (await raw("GET", "/metrics")).text();
  assert.match(metrics, /caffeine_estimated_window_milligrams\{[^}]*person_id="1"[^}]*window="today"[^}]*\} 120/);
  assert.match(metrics, /caffeine_estimated_window_milligrams\{[^}]*person_id="household"[^}]*window="today"[^}]*\} 120/);
  assert.equal((await call("GET", "/brews")).body.length, 0);
  assert.equal(exportAll(db).caffeine_drinks?.length ?? exportAll(db).tables?.caffeine_drinks?.length, 1, "in the export");
  assert.equal((await call("GET", "/export/mine")).body.caffeineDrinks.length, 1);

  assert.deepEqual([(await call("GET", "/setup")).body.empty, (await call("POST", "/setup/restore", { app: "brewlab", gear_items: [] })).status], [false, 409], "an install with only these isn't empty");

  // Another person's can't be read (Insights not shared), changed or removed.
  db.prepare("INSERT INTO users (id, name, role, createdAt, updatedAt) VALUES (2, 'Sam', 'member', ?, ?)").run(now, now);
  db.prepare("UPDATE caffeine_drinks SET userId=2").run();
  assert.deepEqual([(await call("GET", "/caffeine-drinks")).body.length, (await call("GET", "/caffeine-drinks?who=2")).status, (await call("DELETE", `/caffeine-drinks/${made.body.id}`)).status], [0, 403, 404]);
  db.prepare("UPDATE caffeine_drinks SET userId=1").run();
  assert.equal((await call("DELETE", `/caffeine-drinks/${made.body.id}`)).status, 200);
  assert.equal((await call("GET", "/caffeine-drinks")).body.length, 0);

  // The assistant's button sends an operation id: a retry adds nothing more, and a refused one can be sent again.
  const op = { name: "Latte", mg: 75, drankAt: now, opId: "retry-me-1234" };
  assert.equal((await call("POST", "/caffeine-drinks", { ...op, mg: 0 })).status, 400);
  const first = await call("POST", "/caffeine-drinks", op), again = await call("POST", "/caffeine-drinks", op);
  assert.deepEqual([first.status, again.status, again.body.id], [201, 200, first.body.id]);
  assert.equal((await call("GET", "/caffeine-drinks")).body.length, 1);
});

test("a day's caffeine adds them to the brews; the household's is per person", () => {
  const range = { from: new Date(2026, 0, 5), to: new Date(2026, 0, 7) }, at = new Date(2026, 0, 6, 9).toISOString();
  const cups = [{ brewedAt: at, caffeineMg: 200, share: 0.5, userId: 1 }, ...drinkCups([{ mg: 80, drankAt: at, userId: 1 }])];
  assert.equal(dailyCaffeine(cups, range).today, 180);
  const house = householdCaffeine([{ brewedAt: at, caffeineMg: 100, userId: 1 }, ...drinkCups([{ mg: 50, drankAt: at, userId: 2 }])], range);
  assert.deepEqual([house.people, house.average], [2, 75]);
});
