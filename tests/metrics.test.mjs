// Prometheus metrics: off by default (404), then valid text format with numbers that match the data.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-metrics-"));
process.env.DATA_DIR = tmp;
process.env.BACKUP_DIR = path.join(tmp, "backups");
process.env.SEED_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-noseed-"));

const { createApp } = await import("../dist/server/app.js");
const { openDb } = await import("../dist/server/db.js");
const { collect, render } = await import("../dist/server/metrics.js");

/** name{labels} → value, for the lines that aren't comments. */
function parse(text) {
  const m = new Map();
  for (const line of text.split("\n")) {
    if (!line || line.startsWith("#")) continue;
    const i = line.lastIndexOf(" ");
    m.set(line.slice(0, i), Number(line.slice(i + 1)));
  }
  return m;
}

test("label values are escaped; missing ones read none", () => {
  const t = render([{ name: "x", help: "h", type: "gauge", samples: [{ labels: { a: 'say "hi"\\\n', b: null }, value: 1.23456 }] }]);
  assert.equal(t, '# HELP x h\n# TYPE x gauge\nx{a="say \\"hi\\"\\\\\\n",b="none"} 1.235\n');
});

test("caffeine metrics count the full brew once and split estimates by drinker", () => {
  const db = openDb(path.join(tmp, "caffeine.sqlite"));
  const now = new Date(2026, 11, 20, 12);
  const timestamp = now.toISOString();
  db.prepare("INSERT INTO users (id, name, createdAt, updatedAt) VALUES (2, 'Test Drinker', ?, ?)").run(timestamp, timestamp);
  db.prepare("INSERT INTO user_settings (userId, key, value) VALUES (2, 'dailyCaffeineLimitMg', '275')").run();
  const insert = db.prepare("INSERT INTO brews (userId, brewedAt, method, doseG, waterG, brewerDrank) VALUES (1, '2026-12-20', ?, ?, ?, ?)");
  const add = db.prepare("INSERT INTO brew_drinkers (brewId, userId) VALUES (?, 2)");
  add.run(insert.run("pourover", 20, 320, 1).lastInsertRowid);
  add.run(insert.run("espresso", 18, 36, 0).lastInsertRowid);
  const text = render(collect(db, now)), m = parse(text);
  assert.equal(m.get('brewlab_caffeine_estimated_by_day_milligrams{person_id="household",day="2026-12-20"}'), 388.8);
  assert.equal(m.get('brewlab_caffeine_estimated_window_milligrams{person_id="1",window="today"}'), 108);
  assert.equal(m.get('brewlab_caffeine_estimated_window_milligrams{person_id="2",window="today"}'), 280.8);
  assert.equal(m.get('brewlab_caffeine_daily_average_window_milligrams{person_id="2",window="7d"}'), 280.8, "from the first cup logged");
  assert.equal(m.get('brewlab_caffeine_daily_limit_milligrams{person_id="2"}'), 275);
  assert.doesNotMatch(text, /Test Drinker/);
  db.close();
});

test("/metrics: off by default, then brews, grams, dimensions and the stash", async () => {
  const db = openDb(path.join(tmp, "brewlab.db"));
  const { app } = createApp(db);
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const json = (method, url, body) => fetch(base + url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
  try {
    let r = await fetch(base + "/metrics");
    assert.equal(r.status, 404, "off until switched on");
    await json("PUT", "/api/settings", { metrics: true });

    const day = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; // local, like the app
    const today = day(new Date());
    const five = new Date(); five.setDate(five.getDate() - 5);
    const roast = day(five);
    const bag = await json("POST", "/api/inventory", { name: "Test Kenya", roaster: "Example Roasters", origin: "Kenya", roastLevel: "Light", processMethod: "Washed", variety: "SL28, SL34", tastingNotes: ["Blackcurrant", "Tomato"], amountG: 250, price: 20, roastDate: roast, purchaseDate: today, openedDate: today });
    assert.ok(bag.id, JSON.stringify(bag));
    const noteScores = [[{ note: "blackcurrant", score: 5 }, { note: "tomato", score: 2 }], []];
    for (const [i, [dose, rating, sliders]] of [[15, 5, { extraction: 3 }], [18, 3, { extraction: 1, sweetness: 2 }]].entries()) {
      const b = await json("POST", "/api/brews", { recipeName: "V60", brewerName: "Hario V60", grinderName: "Test Grinder", method: "pourover", coffee: "Test Kenya", inventoryId: bag.id, doseG: dose, waterG: 250, rating, sliders, roasterNoteScores: noteScores[i], brewedAt: new Date().toISOString() });
      assert.ok(b.id, JSON.stringify(b));
    }
    await json("POST", "/api/brews", { recipeName: "Espresso", method: "espresso", coffee: "Something else", doseG: 18, waterG: 36, brewedAt: new Date().toISOString() });
    await json("POST", `/api/inventory/${bag.id}/use`, { grams: 10 });

    r = await fetch(base + "/metrics");
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type"), /^text\/plain;.*version=0\.0\.4/);
    const text = await r.text();
    for (const line of text.split("\n").filter((l) => l && !l.startsWith("#")))
      assert.match(line, /^brewlab_[a-z_]+(\{([a-z_]+="([^"\\]|\\.)*",?)*\})? (-?[\d.]+(e[+-]?\d+)?|NaN|[+-]Inf)$/, `valid sample line: ${line}`);
    const m = parse(text);
    assert.equal(m.get("brewlab_brews_total"), 3);
    assert.equal(m.get("brewlab_coffee_used_grams_total"), 51);
    assert.equal(m.get('brewlab_brews_window{window="today"}'), 3);
    assert.equal(m.get('brewlab_brews_by_roaster_total{roaster="Example Roasters"}'), 2);
    assert.equal(m.get('brewlab_brews_by_roaster_total{roaster="none"}'), 1, "a brew without a Stash bag");
    assert.equal(m.get('brewlab_coffee_used_by_origin_grams_total{origin="Kenya"}'), 33);
    assert.equal(m.get('brewlab_coffee_used_by_method_grams_total{method="Espresso"}'), 18);
    assert.equal(m.get('brewlab_brew_rating_average_by_grinder{grinder="Test Grinder"}'), 4);
    assert.equal(m.get('brewlab_brews_by_rating_total{rating="none"}'), 1);
    assert.equal(m.get('brewlab_bags{status="open"}'), 1);
    assert.equal(m.get("brewlab_stash_remaining_grams"), 207);
    // Use coffee: counted apart from brews, and in Insights' Coffee used.
    assert.equal(m.get("brewlab_coffee_uses_total"), 1); assert.equal(m.get("brewlab_coffee_used_without_brew_grams_total"), 10);
    assert.equal(m.get("brewlab_coffee_used_all_grams_total"), 61);
    // Scales: answers per stop (in words), averages, and the rating at each stop.
    assert.equal(m.get("brewlab_brews_with_scales_total"), 2);
    assert.equal(m.get('brewlab_brew_scale_answers_total{scale="extraction",scale_label="Sour or bitter",stop="1",word="very sour"}'), 1);
    assert.equal(m.get('brewlab_brew_scale_average{scale="extraction",scale_label="Sour or bitter"}'), 2);
    assert.equal(m.get('brewlab_brew_rating_average_by_scale_stop{scale="extraction",scale_label="Sour or bitter",stop="3",word="balanced"}'), 5);
    // Roaster notes as tasted: no note text in labels.
    assert.equal(m.get("brewlab_brews_with_roaster_note_scores_total"), 1);
    assert.equal(m.get("brewlab_brew_roaster_note_score_average"), 3.5);
    assert.equal(m.get('brewlab_brew_roaster_note_answers_total{stop="5",word="Dominant"}'), 1);
    assert.equal(m.get('brewlab_brew_roaster_note_answers_total{stop="3",word="Moderate"}'), 0);
    // A blend counts under each variety, for brews and bags.
    assert.equal(m.get('brewlab_brews_by_variety_total{variety="SL28"}'), 2); assert.equal(m.get('brewlab_brews_by_variety_total{variety="SL34"}'), 2);
    assert.equal(m.get('brewlab_bags_by_variety_total{variety="SL34"}'), 1);
    const bagKey = (name) => [...m.keys()].find((k) => k.startsWith(name + "{") && k.includes('name="Test Kenya"'));
    assert.equal(m.get(bagKey("brewlab_bag_remaining_grams")), 207);
    assert.equal(m.get(bagKey("brewlab_bag_used_without_brew_grams")), 10);
    assert.equal(m.get(bagKey("brewlab_bag_cups_left")), Math.floor(207 / 16.5), "at the median dose");
    assert.equal(m.get(bagKey("brewlab_bag_cost_per_cup")), Math.round((20 / 250) * 16.5 * 1000) / 1000);
    assert.equal(m.get(bagKey("brewlab_bag_brew_rating_best")), 5); assert.equal(m.get(bagKey("brewlab_bag_brews_rated_total")), 2);
    assert.equal(m.get("brewlab_household_people"), 1);
    assert.equal(m.get(bagKey("brewlab_bag_days_off_roast")), 5);
    assert.ok(bagKey("brewlab_bag_freshness").includes('state="'), "the rest window state is a label");
    assert.equal(m.get("brewlab_spent_total"), 20);
    assert.equal(m.get("brewlab_brewing_streak_days"), 1);
    assert.ok([...m.keys()].some((k) => k.startsWith("brewlab_info{version=")));
  } finally {
    server.close();
  }
});
