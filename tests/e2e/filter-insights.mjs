// Coffee filters and time: Insights' cards (Setup, What you rate highest, Taste, Filters and brew time, What stands out), Brew setup's
// line about another filter, and a filter as the trial: suggested, applied, brewed, saved to the recipe.
// BASE=http://localhost:3103 node filter-insights.mjs (an install with demo data); SHOTS=<folder> keeps pictures.
import assert from "node:assert/strict";
import fs from "node:fs";
import { chromium } from "playwright";
const base = process.env.BASE ?? "http://localhost:3103", shots = process.env.SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });
const send = async (method, url, body) => { const r = await fetch(`${base}/api${url}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) }); assert.ok(r.ok, `${method} ${url}: ${await r.clone().text()}`); return r.json(); };
const gear = await send("GET", "/gear"), v60 = gear.find((g) => g.type === "brewer" && g.filterFits?.some((f) => /^cone/.test(f.fit))), mill = gear.find((g) => g.type === "grinder" && g.grindRanges?.methods?.pourover);
assert.ok(v60 && mill, "the demo has a cone dripper and a grinder");
const fits = [v60.filterFits.find((f) => /^cone/.test(f.fit)).fit];
const tabbed = await send("POST", "/filters", { name: "Example Tabbed 02", material: "paper", fits }), abaca = await send("POST", "/filters", { name: "Example Abaca 02", material: "paper", fits });
const { low, high } = mill.grindRanges.methods.pourover, grind = Math.round((low + high) / 2), finer = mill.grindRanges.direction === "finer-up" ? high : low;
const steps = [{ label: "Bloom", atSec: 0, targetWaterG: 45 }, { label: "Pour", atSec: 45, targetWaterG: 250 }];
const recipe = await send("POST", "/recipes", { name: "Example Two Papers", brewerId: v60.id, grinderId: mill.id, method: "pourover", doseG: 15, waterG: 250, tempC: 93, grindSetting: grind, steps, filters: [{ id: tabbed.id }] });
let days = 20;
const brew = (list, sec, o = {}) => send("POST", "/brews", { recipeId: recipe.id, brewerId: v60.id, grinderId: mill.id, method: "pourover", doseG: 15, waterG: 250, tempC: 93, grindSetting: grind, steps, filters: list.map((f) => ({ id: f.id })), totalTimeSec: sec,
  timeline: { steps: steps.map((s) => ({ plannedSec: s.atSec, startSec: s.atSec, plannedG: s.targetWaterG })), finishSec: sec }, brewedAt: new Date(Date.now() - days-- * 86400000).toISOString(), ...o });
for (const [i, s] of [176, 182, 178, 188, 171].entries()) await brew([abaca], s, { rating: 4 + (i % 2) / 2, sliders: { extraction: 3, clarity: 5 } });
await brew([tabbed], 262, { grindSetting: finer, rating: 3 });
for (const s of [208, 214, 219, 203]) await brew([tabbed], s, { rating: 3.5, sliders: { extraction: 4, clarity: 3 } });
await brew([tabbed, abaca], 240, { rating: 3.5 });
await brew([tabbed], 212, { rating: 3, processTags: ["clogged filter"] });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 393, height: 780 }, hasTouch: true, isMobile: true });
page.setDefaultTimeout(8000);
const errors = []; page.on("pageerror", (e) => errors.push(String(e)));
page.on("dialog", (d) => d.accept());
await page.addInitScript(() => localStorage.setItem("brewlab.insights.period", JSON.stringify("all")));
const go = async (h) => { await page.goto(`${base}/#/${h}`); await page.reload(); };
const shot = (l, n) => (shots ? l.screenshot({ path: `${shots}/${n}.png` }) : null);
const fitsWidth = async (what) => { const [a, b] = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); assert.ok(a <= b, `${what}: nothing runs off the side`); };
try {
  await go("brew/insights/setup");
  const card = page.getByTestId("chart-filters");
  await card.waitFor();
  assert.match(await card.innerText(), /12 brews with a filter choice · stacked filters count separately/);
  assert.match(await card.innerText(), /7 brews[\s\S]*6 brews/);
  await shot(card, "setup");
  // Bars even when the tab shows donuts; both of a pair can be in every brew. A tap says what it was used with.
  await page.getByRole("group", { name: "What you brew with as" }).getByRole("button", { name: "Donut" }).click();
  await page.getByTestId("chart-brewers").locator(".donut").waitFor();
  assert.deepEqual([await card.locator(".donut").count(), await card.locator(".barlist").count()], [0, 1]);
  assert.match(await card.innerText(), /58%[\s\S]*50%/, "7 and 6 of 12 brews");
  await card.getByRole("button", { name: /^Example Abaca 02/ }).click();
  assert.deepEqual(await page.getByTestId("drill-group").evaluateAll((l) => l.map((g) => [g.querySelector("h3").innerText, g.querySelectorAll("li").length])),
    [["With Example Tabbed 02 · 1 brew · 3.5★ average", 1], ["Only this filter · 5 brews · 4.2★ average", 5]]);
  assert.equal(await page.getByRole("dialog").getAttribute("aria-label"), "Example Abaca 02");
  if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: `${shots}/drill.png` }); }
  await page.getByRole("dialog").getByRole("button", { name: "Back" }).click(); await page.getByTestId("insights-drill").waitFor({ state: "detached" });
  await go("brew/insights/coffee");
  const best = page.getByTestId("chart-best");
  await best.getByLabel("Rate by").selectOption("filter");
  assert.match(await best.innerText(), /Example Abaca 02/);
  await go("brew/insights/taste");
  for (const id of ["taste-matrix-by", "taste-break-by", "taste-compare-by"]) await page.getByTestId(id).selectOption("filter");
  assert.match(await page.getByTestId("taste-matrix").innerText(), /Example Abaca 02/);

  await go("brew/insights/brewing");
  const times = page.getByTestId("filter-times"), panels = times.getByTestId("filter-times-panel");
  await times.waitFor();
  assert.equal(await panels.count(), 2);
  const rows = await panels.first().getByRole("listitem").evaluateAll((l) => l.map((x) => x.getAttribute("aria-label")));
  assert.match(rows[0], /^Example Abaca 02: 2:58; .*; 5 cups/, "the quickest first"); assert.match(rows[1], /^Example Tabbed 02: 3:3\d/); assert.match(rows[2], /^Example Tabbed 02, Example Abaca 02: 4:00/, "two at once are their own row");
  assert.match(await panels.nth(1).getByRole("listitem").first().getAttribute("aria-label"), /^Example Abaca 02: 2:13/, "from the last pour");
  await fitsWidth("Brewing");
  await shot(times, "times");
  const finding = page.getByTestId("filter-finding");
  assert.match(await finding.innerText(), /For Example Two Papers, brews with Example Abaca 02 finished about 0:3\d sooner and rated .*higher than with Example Tabbed 02/s);
  await shot(page.getByTestId("brewing-findings"), "finding");
  for (const [width, height] of [[320, 568], [700, 500], [1280, 800], [393, 780]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150);
    await fitsWidth(`${width} wide`);
    const clash = await panels.evaluateAll((l) => l.some((f) => { const r = [...f.querySelectorAll(".bd-tick")].map((t) => t.getBoundingClientRect()); return r.some((x, i) => x.height > 30 || (i && x.left < r[i - 1].right)); }));
    assert.equal(clash, false, `${width} wide: the times under the chart don't touch`);
    assert.ok(await panels.first().locator('.bd-name').first().evaluate((n) => n.getBoundingClientRect().height < 40), `${width} wide: a filter's name stays on one line`);
    if (width !== 320) await shot(times, `times-${width}`);
    else if (shots) { await panels.first().scrollIntoViewIfNeeded(); await page.screenshot({ path: `${shots}/times-320.png` }); }
  }
  await panels.first().getByRole("listitem").first().click();
  const sheet = page.getByRole("dialog"); await sheet.waitFor();
  assert.match(await sheet.innerText(), /Example Abaca 02 · brew time/);
  await sheet.getByRole("button", { name: "Back" }).click(); await sheet.waitFor({ state: "detached" });
  await times.getByTestId("filter-times-same").click();
  assert.match(await times.getByTestId("filter-times-about").innerText(), /recipe together/);
  await times.getByTestId("filter-times-same").click();

  // Brew setup: another filter than the recipe's says what your own brews did; the slow brew's suggestion is that filter.
  const suggested = (await send("GET", "/brews")).find((b) => b.processTags.includes("clogged filter"));
  await send("POST", `/brews/${suggested.id}/suggestion`, {});
  await go("brew/recipes");
  await page.getByTestId(`recipe-${recipe.id}`).getByTestId("recipe-brew").click();
  await page.locator("#sd-filter").waitFor();
  assert.equal(await page.getByTestId("sd-filter-note").count(), 0);
  await page.selectOption("#sd-filter", String(abaca.id));
  assert.match(await page.getByTestId("sd-filter-note").innerText(), /The recipe uses Example Tabbed 02\. Your brews of this recipe finished about 0:3\d sooner with it\./);
  await fitsWidth("Brew setup");
  await shot(page, "setup-line");
  await page.selectOption("#sd-filter", String(tabbed.id));
  const banner = page.getByTestId("next-time");
  assert.match(await banner.innerText(), /Filter: Example Tabbed 02 → Example Abaca 02/);
  await shot(banner, "banner");
  await banner.getByTestId("next-time-apply").click();
  await page.waitForFunction((id) => document.querySelector("#sd-filter")?.value === id, String(abaca.id));
  await page.getByRole("button", { name: "Log brew" }).click();
  await page.locator("#lg-filter").waitFor();
  await page.getByRole("radio", { name: "4.5 stars" }).first().click();
  await page.getByRole("button", { name: "Save brew" }).click();
  const follow = page.getByTestId("follow-up"); await follow.waitFor();
  assert.match(await follow.getByTestId("follow-up-edits").innerText(), /Filter: Example Tabbed 02 → Example Abaca 02/);
  await shot(follow, "keep");
  await follow.getByTestId("follow-up-save").click();
  await follow.waitFor({ state: "detached" });
  assert.equal((await send("GET", "/recipes")).find((r) => r.id === recipe.id).filters[0].name, "Example Abaca 02");
  assert.deepEqual(errors, []);
  console.log("filter-insights: ok");
} finally { await browser.close(); }
