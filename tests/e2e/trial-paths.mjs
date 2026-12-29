// Trials and the after-brew card, end to end on demo data (sign-in off), without AI:
// - a trial that rated lower offers "Go back next time", and Brew setup then offers the earlier grind;
// - a trial for another coffee says so in Brew setup and switches the coffee on a tap;
// - "Save to recipe" after a better water trial changes only the water (pour steps scaled with it);
// - with no recipe, "Save as a new recipe…" opens the recipe editor with the brewed setup;
// - saving a brew says how much caffeine that day comes to against the limit;
// - Settings → Data → Backups keeps a copy of photos when ticked.
// Uses a fresh demo install (it adds brews):  BASE=http://localhost:3110 node trial-paths.mjs  (BROWSER=webkit for WebKit)
import { chromium, webkit, devices } from "playwright";
// The grind field shows an Ode's thirds as fractions ("7⅓").
const grindOf = async (p, id = "#sd-grind") => { const t = await p.locator(id).inputValue(), f = { "⅓": 1 / 3, "⅔": 2 / 3 }[t.at(-1)]; return t === "" ? NaN : f ? Number(t.slice(0, -1)) + f : Number(t); };
const grindUntil = async (p, ok) => { for (let i = 0; i < 80; i++) { if (ok(await grindOf(p))) return true; await p.waitForTimeout(100); } return false; };

const BASE = process.env.BASE ?? "http://localhost:3103";
const browser = await (process.env.BROWSER === "webkit" ? webkit : chromium).launch();
const p = await (await browser.newContext({ ...devices["iPhone 13"] })).newPage();
const errors = [];
p.on("dialog", (d) => d.accept());
p.on("pageerror", (e) => errors.push(e.message));
let pass = 0, fail = 0;
const check = (ok, what) => { console.log(`${ok ? "✓" : "✗"} ${what}`); ok ? pass++ : fail++; };
const api = (method, url, body) => fetch(BASE + url, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) }).then((r) => r.json());
const hoursAgo = (h) => new Date(Date.now() - h * 3600_000).toISOString();

const openBrewPage = async (id) => {
  // Brews made through the API: reload so the app has them.
  await p.goto(`${BASE}/#/brew/log`);
  await p.reload();
  await p.locator(`[data-testid="brew-${id}"]`).getByTestId("brew-details-open").click();
};
const closeSetup = async () => {
  await p.getByRole("button", { name: "Back", exact: true }).first().click();
  await p.getByRole("button", { name: "Ready to brew" }).waitFor({ state: "detached" });
};
const openSetup = async (recipeId) => {
  await p.goto(`${BASE}/#/brew/recipes`);
  await p.reload();
  await p.locator(`[data-testid="recipe-${recipeId}"] [data-testid="recipe-brew"]`).click();
  await p.getByRole("button", { name: "Ready to brew" }).waitFor();
};

const setup = await api("GET", "/api/setup");
const adviceBefore = setup.settings.brewAdvice;
try {
  const recipe = (await api("GET", "/api/recipes")).find((r) => r.id === 1002);
  const fields = { recipeId: recipe.id, method: recipe.method, brewerId: recipe.brewerId, grinderId: recipe.grinderId, doseG: recipe.doseG,
    waterG: recipe.waterG, tempC: recipe.tempC, steps: recipe.steps, inventoryId: recipe.inventoryId ?? null };

  // 1. A trial that rated lower → Go back next time → Brew setup offers the earlier grind.
  const first = await api("POST", "/api/brews", { ...fields, grindSetting: recipe.grindSetting, rating: 3, tasteTags: ["sour"], processTags: ["fast drawdown"], brewedAt: hoursAgo(5) });
  const trial = (await api("POST", `/api/brews/${first.id}/suggestion`, {})).advice.changes[0];
  check(trial?.kind === "grind", `the first brew gets a grind trial (${trial?.from} → ${trial?.to})`);
  const worse = await api("POST", "/api/brews", { ...fields, grindSetting: trial.to, rating: 2, suggestionFrom: first.id, brewedAt: hoursAgo(4) });
  check(worse.followUp?.better === false, "the trial rated lower");
  await openBrewPage(worse.id);
  const card = p.getByTestId("follow-up-worse").first();
  await card.waitFor();
  check(/3★ → 2★/.test(await card.innerText()), "the brew page says the trial rated lower");
  await card.getByTestId("follow-up-revert").click();
  await card.waitFor({ state: "detached" });
  await openSetup(recipe.id);
  const banner = p.getByTestId("next-time");
  await banner.waitFor();
  check(/Go back to what you had/.test(await banner.innerText()), "Brew setup offers to go back");
  await p.getByTestId("next-time-apply").click();
  await grindUntil(p, (n) => Math.abs(n - recipe.grindSetting) < 1e-9);
  check(Math.abs(await grindOf(p) - recipe.grindSetting) < 1e-9, `Apply sets the grind back to ${recipe.grindSetting}`);
  await closeSetup();

  // 2. A trial brewed with another coffee: Brew setup says which and switches to it.
  const bags = (await api("GET", "/api/inventory")).filter((b) => !b.finishedDate && b.id !== fields.inventoryId);
  const other = bags[0];
  const elsewhere = await api("POST", "/api/brews", { ...fields, inventoryId: other.id, grindSetting: recipe.grindSetting, rating: 3, tasteTags: ["sour"], processTags: ["fast drawdown"], brewedAt: hoursAgo(3) });
  await api("POST", `/api/brews/${elsewhere.id}/suggestion`, {});
  await openSetup(recipe.id);
  await banner.waitFor();
  if (fields.inventoryId != null || await p.locator("#sd-bag").inputValue() !== String(other.id)) {
    check((await banner.innerText()).includes(other.name), `the banner names the trial's coffee (${other.name})`);
    check(await p.getByTestId("next-time-apply").count() === 0, "Apply waits until that coffee is chosen");
    await p.getByTestId("next-time-pick-bag").click();
    check(await p.locator("#sd-bag").inputValue() === String(other.id), "the button switches Brew setup to that coffee");
    await p.waitForFunction(() => { const b = document.querySelector('[data-testid="next-time-apply"]'); return b && !b.disabled; }, null, { timeout: 8000 }).catch(() => {});
    const ok = await p.getByTestId("next-time-apply").isEnabled().catch(() => false);
    if (!ok) console.log("   banner:", (await banner.innerText()).replace(/\n/g, " | "));
    check(ok, "then the trial can be applied");
  } else check(false, "Brew setup started with the trial's coffee already chosen; the test needs a different bag");
  await closeSetup();

  // 3. Save to recipe after a better water trial: only the water changes, the pour steps scale with it.
  const water = await api("POST", "/api/recipes", { name: "E2E water trial", method: "pourover", doseG: 20, waterG: 320, tempC: 91,
    steps: [{ label: "Bloom", atSec: 0, targetWaterG: 60 }, { label: "Pour", atSec: 45, targetWaterG: 320 }] });
  const wBase = { recipeId: water.id, method: "pourover", doseG: 20, waterG: 320, tempC: 91, steps: water.steps };
  const weak = await api("POST", "/api/brews", { ...wBase, rating: 2.5, sliders: { extraction: 4, strength: 2 }, brewedAt: hoursAgo(2) });
  const wTrial = (await api("POST", `/api/brews/${weak.id}/suggestion`, {})).advice.changes[0];
  check(wTrial?.kind === "water", `a weak, bitter cup gets a water trial (${wTrial?.to} g)`);
  const scale = (steps, from, to) => steps.map((s) => ({ ...s, targetWaterG: s.targetWaterG == null ? s.targetWaterG : Math.round(s.targetWaterG * to / from * 10) / 10 }));
  const better = await api("POST", "/api/brews", { ...wBase, waterG: wTrial.to, steps: scale(wBase.steps, 320, wTrial.to), rating: 4, suggestionFrom: weak.id, brewedAt: hoursAgo(1) });
  check(better.followUp?.better === true, "the water trial rated higher");
  await openBrewPage(better.id);
  const follow = p.getByTestId("follow-up").first();
  await follow.waitFor();
  const edits = await follow.getByTestId("follow-up-edits").innerText();
  check(/^Water: 320 g → 300\.8 g$/m.test(edits) && edits.trim().split("\n").length === 1, `only the water is listed (${edits.replace(/\n/g, "; ")})`);
  await follow.getByTestId("follow-up-save").click();
  let saved = null;
  for (let i = 0; i < 20 && saved?.waterG !== wTrial.to; i++) { await p.waitForTimeout(250); saved = (await api("GET", "/api/recipes")).find((r) => r.id === water.id); }
  check(saved.waterG === wTrial.to && saved.doseG === 20 && saved.tempC === 91, `the recipe's water is ${saved.waterG} g; dose and temperature unchanged`);
  check(saved.steps.at(-1).targetWaterG === wTrial.to && saved.steps[0].targetWaterG < 60, `the pour steps scale with it (${saved.steps.map((s) => s.targetWaterG).join(" → ")})`);

  // 3b. A better trial with no recipe: Save as a new recipe… opens the recipe editor with the brewed setup; saving it keeps the trial.
  const nBase = { method: "pourover", coffee: "E2E loose coffee", doseG: 20, waterG: 320, tempC: 91, steps: water.steps };
  const nWeak = await api("POST", "/api/brews", { ...nBase, rating: 2.5, sliders: { extraction: 4, strength: 2 }, brewedAt: hoursAgo(1.5) });
  const nTrial = (await api("POST", `/api/brews/${nWeak.id}/suggestion`, {})).advice.changes[0];
  const nBetter = await api("POST", "/api/brews", { ...nBase, waterG: nTrial.to, steps: scale(nBase.steps, 320, nTrial.to), rating: 4, suggestionFrom: nWeak.id, brewedAt: hoursAgo(0.5) });
  check(nBetter.followUp?.better === true, "a trial without a recipe rated higher");
  await openBrewPage(nBetter.id);
  const nFollow = p.getByTestId("follow-up").first();
  await nFollow.waitFor();
  check(await nFollow.getByTestId("follow-up-save").count() === 0, "no Save to recipe without a recipe");
  await nFollow.getByTestId("follow-up-save-new").click();
  const nameField = p.locator("#re-name");
  await nameField.waitFor();
  check((await nameField.inputValue()).includes("E2E loose coffee"), `the recipe editor opens named after the coffee (${await nameField.inputValue()})`);
  await p.getByRole("button", { name: "Save recipe" }).click();
  let made = null;
  for (let i = 0; i < 20 && !made; i++) { await p.waitForTimeout(250); made = (await api("GET", "/api/recipes")).find((r) => r.name?.includes("E2E loose coffee")); }
  check(made?.waterG === nTrial.to && made?.doseG === 20, `the new recipe keeps the brewed setup (${made?.doseG} g → ${made?.waterG} g)`);
  await nFollow.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
  check(await p.getByTestId("follow-up").count() === 0, "and the trial is marked kept");

  // 4. After saving a brew: that day's caffeine against the limit.
  await api("PUT", "/api/settings", { brewAdvice: { ...adviceBefore, enabled: true, useAi: false } });
  await openSetup(1001);
  await p.getByRole("button", { name: "Ready to brew" }).click();
  await p.getByRole("button", { name: "Start timer" }).click();
  await p.waitForTimeout(1200);
  await p.getByRole("button", { name: "Finish" }).click();
  await p.getByRole("radio", { name: "4 stars", exact: true }).click();
  await p.getByRole("button", { name: "Save brew" }).click();
  const line = p.getByText(/mg of caffeine today, (over your|your limit is) [\d,]+ mg/).first();
  await line.waitFor({ timeout: 8000 }).catch(() => {});
  check(await line.count() > 0, `saving says the day's caffeine against the limit (${await line.textContent().catch(() => "not shown")})`);

  // 5. Keep a copy of photos with the backups.
  await p.goto(`${BASE}/#/more/settings/data`);
  const box = p.getByTestId("backup-photos").locator("input");
  await box.waitFor();
  check(!(await box.isChecked()), "photo copy is off by default");
  await box.check();
  await p.waitForFunction(async () => (await (await fetch("/api/backups")).json()).photos === true);
  check(await p.getByText(/copies new and changed photos/).count() > 0, "ticking it explains where the copy goes");
  await box.uncheck();
  await p.waitForFunction(async () => (await (await fetch("/api/backups")).json()).photos === false);
  check(true, "and it can be turned off again");
} catch (e) {
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT });
  check(false, `unexpected: ${e.message}`);
} finally {
  await api("PUT", "/api/settings", { brewAdvice: adviceBefore });
  check(!errors.length, `no page errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
  console.log(`\n${pass} passed, ${fail} failed`);
  await browser.close();
  process.exit(fail ? 1 : 0);
}
