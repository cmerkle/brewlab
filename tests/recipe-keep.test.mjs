// Recipes that look alike are never merged or deleted on their own: startup and restore keep every
// one, with its favorite / shared state, owner and brew links (startup de-duplication is gone).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-keep-"));
process.env.DATA_DIR = tmp;
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));
process.env.DISABLE_CRON = "1";
const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { exportAll } = await import("../dist/server/backup.js");

const file = path.join(tmp, "keep.db");
const now = new Date().toISOString();
const addRecipe = (db, o) => db.prepare(`INSERT INTO recipes (name, doseG, waterG, steps, favorite, shared, userId, createdAt, updatedAt)
  VALUES (@name, 15, 250, '[]', @favorite, @shared, @userId, @t, @t)`).run({ favorite: 0, shared: 0, userId: 1, t: now, ...o }).lastInsertRowid;
const snapshot = (db) => db.prepare("SELECT id, name, favorite, shared, userId FROM recipes ORDER BY id").all();

test("startup keeps look-alike recipes and their brews, every time", () => {
  let { db } = createApp(openDb(file));
  db.prepare("INSERT OR IGNORE INTO users (id, name, role, createdAt, updatedAt) VALUES (2, 'Sam', 'member', ?, ?)").run(now, now);
  const a = addRecipe(db, { name: "Morning V60", favorite: 1 });
  const b = addRecipe(db, { name: "Morning V60", shared: 1 });
  const c = addRecipe(db, { name: "morning v60 " });
  addRecipe(db, { name: "Morning V60", userId: 2 });
  for (const id of [a, b, c]) db.prepare("INSERT INTO brews (recipeId, recipeName, doseG, waterG, brewedAt, userId) VALUES (?, 'Morning V60', 15, 250, ?, 1)").run(id, now);
  const before = snapshot(db);
  db.close();
  for (let i = 0; i < 2; i++) {
    ({ db } = createApp(openDb(file)));
    assert.deepEqual(snapshot(db), before, `start ${i + 1}: nothing merged or deleted`);
    assert.deepEqual(db.prepare("SELECT recipeId FROM brews ORDER BY id").all().map((r) => r.recipeId), [a, b, c], "brew links unchanged");
    db.close();
  }
});

test("editing a recipe keeps its star", async () => {
  const { app, db } = createApp(openDb(path.join(tmp, "star.db")));
  const id = addRecipe(db, { name: "Starred", favorite: 1 });
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const put = async (body) => { const r = await fetch(`http://127.0.0.1:${server.address().port}/api/recipes/${id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Starred", doseG: 16, waterG: 250, steps: [], ...body }) }); assert.equal(r.status, 200, await r.clone().text()); return (await r.json()).favorite; };
  try {
    assert.equal(await put({}), true, "not sent: kept");
    assert.equal(await put({ favorite: false }), false, "sent: as asked");
    assert.equal(await put({ doseG: 17 }), false);
  } finally { server.close(); db.close(); }
});

test("restore keeps look-alike recipes too", async () => {
  const { db: src } = createApp(openDb(file));
  const ex = exportAll(src);
  src.close();
  const { app, db } = createApp(openDb(path.join(tmp, "restored.db")));
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  try {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/setup/restore`, { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify(ex) });
    assert.equal(r.status, 200, await r.text());
    assert.deepEqual(snapshot(db).map(({ name, favorite, shared, userId }) => [name, favorite, shared, userId]),
      [["Morning V60", 1, 0, 1], ["Morning V60", 0, 1, 1], ["morning v60 ", 0, 0, 1], ["Morning V60", 0, 0, 2]]);
  } finally { server.close(); }
});
