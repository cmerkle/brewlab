// Brew improvement suggestions ("For next time"), end to end on demo data (sign-in off), without AI:
// tag a brew, get the rules-of-thumb suggestion after saving, see it in Brew setup next time, apply
// it, and keep the change in the recipe when the next brew rates higher. Turns the setting off again.
//   BASE=http://localhost:3110 node advice.mjs
import { chromium, devices } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:3103";
const browser = await chromium.launch();
const p = await (await browser.newContext({ ...devices["iPhone 13"] })).newPage();
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
let pass = 0, fail = 0;
const check = (ok, what) => { console.log(`${ok ? "✓" : "✗"} ${what}`); ok ? pass++ : fail++; };
const api = (method, url, body) => fetch(BASE + url, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) }).then((r) => r.json());

try {
  const before = (await api("GET", "/api/setup")).settings.brewAdvice;
  check(before.enabled === false && before.when === "off", "suggestions are off by default, 'only when something's off'");
  // The setting.
  await p.goto(`${BASE}/#/more/settings/discover`);
  const card = p.locator('[data-testid="brew-advice-settings"]');
  await card.getByRole("group", { name: "Brew improvement suggestions" }).getByRole("button", { name: "On" }).click();
  await card.getByRole("group", { name: "Use AI for suggestions" }).getByRole("button", { name: "Rules of thumb only" }).click();
  await p.waitForFunction(async () => (await (await fetch("/api/setup")).json()).settings.brewAdvice.useAi === false);
  check(true, "turned on in Settings → Discover & AI (rules of thumb only)");

  const recipe = (await api("GET", "/api/recipes")).find((r) => r.id === 1002);
  await p.goto(`${BASE}/#/more/settings/brewing`);
  await p.getByLabel("Per trial: grinder", { exact: true }).selectOption(recipe.grinderId);
  const trial = p.locator(".card").filter({ has: p.getByRole("heading", { name: "For next time grind", exact: true }) });
  const trialMove = trial.getByLabel("Per trial", { exact: true });
  await trialMove.fill("1");
  await trial.getByRole("button", { name: "Save", exact: true }).click();
  await p.waitForFunction(async (id) => (await (await fetch("/api/setup")).json()).settings.brewAdvice.grindMoves?.[id]?.pourover === 1 / 3, recipe.grinderId);
  check(true, "a native grind movement saves for the selected grinder and method");

  const brew = async (stars, taste, proc) => {
    await p.getByRole("button", { name: "Ready to brew" }).click();
    await p.getByRole("button", { name: "Start timer" }).click();
    await p.waitForTimeout(1200);
    await p.getByRole("button", { name: "Finish" }).click();
    await p.getByRole("radio", { name: `${stars} stars`, exact: true }).click();
    for (const t of taste) { await p.fill("#lg-taste", t); await p.press("#lg-taste", "Enter"); }
    for (const t of proc) { await p.fill("#lg-process", t); await p.press("#lg-process", "Enter"); }
    await p.getByRole("button", { name: "Save brew" }).click();
  };
  const openRecipe = async () => {
    await p.goto(`${BASE}/#/brew/recipes`);
    await p.locator('[data-testid="recipe-1002"] [data-testid="recipe-brew"]').click();
  };

  // A sour, fast brew → For next time: one grind trial.
  await openRecipe();
  check(!(await p.locator('[data-testid="next-time"]').count()), "no suggestion in Brew setup before any");
  await p.fill("#sd-temp", "91");
  await brew(3, ["sour"], ["fast drawdown"]);
  const adv = p.locator('[data-testid="advice-card"]');
  await adv.waitFor();
  const text = await adv.innerText();
  check(/Fast flow/.test(text) && /Grind finer/.test(text) && !/hotter water/.test(text), "after saving: For next time says grind finer");
  check(/rule of thumb/.test(text), "labelled as a rule of thumb");
  const logged = (await api("GET", "/api/brews"))[0];
  check(JSON.stringify([logged.tasteTags, logged.processTags]) === JSON.stringify([["sour"], ["fast drawdown"]]), "the brew keeps how it tasted and went");
  check(logged.timeline?.steps?.length > 0 && logged.timeline.finishSec != null, "and the timer's step timing");
  await p.getByTestId("advice-done").click();

  // Brew setup offers it; Apply fills the fields.
  await openRecipe();
  const banner = p.locator('[data-testid="next-time"]');
  await banner.waitFor();
  check(/Last time's suggestion/.test(await banner.innerText()), "Brew setup shows last time's suggestion");
  await p.getByTestId("next-time-apply").click();
  await p.waitForFunction((expected) => Number(document.querySelector("#sd-temp")?.value) === expected, 91);
  const tempField = Number(await p.locator("#sd-temp").inputValue());
  const odeTicks = (dial) => Math.trunc(dial) * 3 + Math.round((dial % 1) * 10);
  check(tempField === 91 && odeTicks(Number(await p.locator("#sd-grind").inputValue())) === odeTicks(logged.grindSetting) - 1,
    "Apply uses the configured single detent and keeps the actual brew temperature");
  await brew(4.5, ["sweet"], []);
  const follow = p.locator('[data-testid="follow-up"]');
  await follow.waitFor();
  check(/3★ → 4.5★/.test(await follow.innerText()), "a better brew offers to keep the change");
  await p.getByTestId("follow-up-save").click();
  let saved = null;
  for (let i = 0; i < 20 && !(saved?.grindSetting < recipe.grindSetting); i++) { await p.waitForTimeout(250); saved = (await api("GET", "/api/recipes")).find((r) => r.id === 1002); }
  check(saved.tempC === recipe.tempC && saved.grindSetting < recipe.grindSetting, `Save to recipe updates the recipe (${recipe.tempC} → ${saved.tempC}°C, grind ${recipe.grindSetting} → ${saved.grindSetting})`);
  await p.getByTestId("advice-done").click();

  // On the brew's Details page.
  await p.goto(`${BASE}/#/brew/log`);
  await p.locator(`[data-testid="brew-${logged.id}"]`).getByTestId("brew-details-open").click();
  await p.locator('[data-testid^="brew-page-"] [data-testid="advice-card"]').first().waitFor();
  await p.getByTestId("brew-rate").click();
  await p.locator('[data-testid="brew-details"] [data-testid="advice-card"]').waitFor();
  check(/Saved to the recipe/.test(await p.locator('[data-testid="brew-details"] [data-testid="advice-card"]').innerText()), "the Details page shows the suggestion and that it was kept");

  // Typing the original grind back cancels the only experimental change.
  const base = (await api("GET", "/api/recipes")).find((r) => r.id === 1002);
  await openRecipe();
  await brew(3, ["sour"], ["fast drawdown"]);
  await p.locator('[data-testid="advice-card"]').waitFor();
  await p.getByTestId("advice-done").click();
  await openRecipe();
  await p.getByTestId("next-time-apply").click();
  await p.waitForFunction((expected) => Number(document.querySelector("#sd-grind")?.value) < expected, base.grindSetting);
  await p.fill("#sd-grind", String(base.grindSetting));
  await brew(4.5, [], []);
  await p.getByRole("heading", { name: "Brew setup" }).waitFor({ state: "detached" });
  check(!(await p.getByTestId("follow-up").count()), "undoing the trial leaves nothing to save to the recipe");

  // Interrupted: Apply, start the timer, reload (the brew resumes), finish and save: still counts.
  await openRecipe();
  await brew(3, ["bitter"], []);
  await p.locator('[data-testid="advice-card"]').waitFor();
  await p.getByTestId("advice-done").click();
  await openRecipe();
  await p.getByTestId("next-time-apply").click();
  await p.getByRole("button", { name: "Ready to brew" }).click();
  await p.getByRole("button", { name: "Start timer" }).click();
  await p.waitForTimeout(800);
  await p.reload();
  await p.getByRole("button", { name: "Finish" }).click();
  await p.getByRole("radio", { name: "5 stars", exact: true }).click();
  await p.getByRole("button", { name: "Save brew" }).click();
  await p.locator('[data-testid="follow-up"]').waitFor();
  check(true, "a brew resumed after a reload still carries the suggestion it applied");
  await p.getByRole("button", { name: "No thanks" }).click();
  await p.getByTestId("advice-done").click();

  // Put things back.
  await api("PUT", `/api/recipes/1002`, recipe);
  await api("PUT", "/api/settings", { brewAdvice: before });
} catch (e) {
  check(false, e.message.split("\n")[0]);
  await p.screenshot({ path: "advice-fail.png" }).catch(() => {});
}
check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
console.log(`\n${pass} passed, ${fail} failed`);
await browser.close();
process.exit(fail ? 1 : 0);
