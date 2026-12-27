// First-run setup, end to end, on an EMPTY install (no seed data):
//   BASE=http://localhost:3103 node onboarding.mjs
// A stranger adds a V60 and a custom Comandante (calibrated from one setting), picks °F,
// and gets Hoffmann's V60 in Comandante clicks. Then More → Settings → Run setup again.
import { chromium, webkit, devices } from "playwright";

const BASE = process.env.BASE || "http://localhost:3103";
const engine = process.env.BROWSER === "webkit" ? webkit : chromium;
const browser = await engine.launch();
const ctx = await browser.newContext({ ...devices["iPhone 13"] });
const p = await ctx.newPage();
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
let pass = 0, fail = 0;
// Closing a dialog goes back one history entry; a reload racing that navigation is aborted.
// Wait for dialogs to close and the page to settle, and retry once if the reload is aborted.
const reload = async () => {
  await p.locator('[role="dialog"]').first().waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
  await p.waitForLoadState("load");
  await p.reload().catch(async (e) => {
    if (!/ERR_ABORTED|detached/.test(e.message)) throw e;
    await p.waitForTimeout(300);
    await reload();
  });
};
const check = (ok, msg) => { console.log(`${ok ? "✓" : "✗"} ${msg}`); ok ? pass++ : fail++; };
const step = () => p.locator('[data-testid="setup"]').getAttribute("data-step");
const next = () => p.locator(".setup-nav").getByRole("button").first().click();

try {
  const setup0 = await (await fetch(`${BASE}/api/setup`)).json();
  if (!setup0.empty || setup0.onboarded) throw new Error("needs an empty, un-onboarded install (SEED_DIR with no seed files)");

  await p.goto(BASE);
  await p.locator('[data-testid="setup"]').waitFor();
  check((await step()) === "Welcome", "an empty install opens first-run setup");
  check(await p.getByRole("button", { name: /Explore with demo data/ }).isVisible(), "offers demo data and restore");
  await p.getByRole("button", { name: /Set up my gear/ }).click();

  // Brewers
  check((await step()) === "Brewers", "step: brewers");
  // Next / Skip stay on the bottom edge while the long list scrolls under them (nothing of the list shows below).
  await p.locator("main").evaluate((m) => m.scrollTo(0, m.scrollHeight / 3));
  await p.waitForTimeout(150);
  const gap = await p.evaluate(() => document.querySelector("main").getBoundingClientRect().bottom - document.querySelector(".setup-nav").getBoundingClientRect().bottom);
  check(Math.abs(gap) <= 1, `setup's Next / Skip sit on the bottom edge mid-list (gap ${Math.round(gap)} px)`);
  await p.locator("main").evaluate((m) => m.scrollTo(0, 0));
  await p.getByLabel("Search the brewer library").fill("v60 02");
  await p.getByRole("button", { name: "Add Hario V60 02" }).click();
  await p.getByRole("button", { name: "Remove Hario V60 02" }).waitFor();
  check(true, "V60 02 added from the library");
  await next();

  // Grinders — back works, then a custom grinder with the calibration helper
  check((await step()) === "Grinders", "step: grinders");
  await p.getByRole("button", { name: "Back" }).click();
  check((await step()) === "Brewers", "Back returns to the previous step");
  await next();
  await p.getByRole("button", { name: /add your own grinder/i }).click();
  await p.fill("#cg-name", "Comandante C40");
  await p.selectOption("#cg-units", "clicks");
  await p.fill("#cg-v60", "25");
  await p.locator('[data-testid="calibration"]').waitFor();
  const low = await p.inputValue("#cg-low"), high = await p.inputValue("#cg-high");
  check(low === "22" && high === "28", `calibration proposes a pour-over range around 25 clicks (${low}–${high})`);
  await p.getByRole("button", { name: "Add grinder" }).click();
  await p.locator('[data-testid="setup-yours"]').filter({ hasText: "Comandante C40" }).waitFor();
  check(true, "custom grinder added");
  await next();

  // Filters — only those that fit the brewers just added; a second tap takes one off again
  check((await step()) === "Filters", "step: filters, on its own page after the grinders");
  await p.getByRole("button", { name: "Add Hario V60 White 02" }).click();
  await p.getByRole("button", { name: "Remove Hario V60 White 02" }).waitFor();
  const offered = await p.getByTestId("filter-library").innerText();
  check(!/Chemex|Kalita/.test(offered) && !(await p.getByRole("group", { name: "Which filters" }).count()), "only filters that fit the V60 are offered");
  p.once("dialog", (d) => d.accept());
  await p.getByRole("button", { name: "Remove Hario V60 White 02" }).click();
  await p.getByRole("button", { name: "Add Hario V60 White 02" }).click();
  await p.getByTestId("setup-filters").getByText(/Hario V60/).waitFor();
  await next();

  // Preferences
  check((await step()) === "Preferences", "step: preferences");
  await p.getByRole("group", { name: "Temperature" }).getByRole("button", { name: "°F" }).click();
  await p.waitForTimeout(300);
  await next();

  // Starter recipes
  check((await step()) === "Starter recipes", "step: starter recipes");
  const hoff = p.locator('li[data-template="hoffmann-v60"]');
  await hoff.waitFor();
  const detail = await hoff.innerText();
  check(/Comandante C40 at 24 clicks/.test(detail), `Hoffmann's V60 in Comandante clicks: ${detail.replace(/\s+/g, " ")}`);
  check(/°F/.test(detail), "temperatures shown in °F");
  check(!(await p.locator('li[data-template="aeropress-default"]').count()), "no recipes for gear they don't have");
  check(await hoff.locator("input").isChecked(), "pre-ticked");
  const tplBoxes = p.locator('li[data-template] input[type=checkbox]:not([disabled])');
  await p.getByTestId("tpl-bulk").getByRole("button", { name: "Deselect all" }).click();
  check((await p.locator('li[data-template] input:checked').count()) === 0 && (await p.locator(".setup-nav").getByRole("button", { name: "Next" }).isVisible()), "Deselect all unticks every recipe");
  await p.getByTestId("tpl-bulk").getByRole("button", { name: "Select all", exact: true }).click();
  check((await p.locator('li[data-template] input:checked').count()) === (await tplBoxes.count()), "Select all ticks every recipe you don't have yet");
  await p.locator(".setup-nav").getByRole("button", { name: /^Add \d+ recipes?$/ }).click();

  // Discover
  await p.waitForFunction(() => document.querySelector('[data-testid="setup"]')?.getAttribute("data-step") === "Discover");
  check(true, "step: Discover");
  check(await p.getByTestId("reset-prefs").isVisible(), "setup's Discover step has Reset preferences");
  await p.locator('[data-testid="pref-processes-prefer"]').getByRole("button", { name: "Washed", exact: true }).click();
  await p.waitForTimeout(300);
  const sp = (await (await fetch(`${BASE}/api/setup`)).json()).settings.prefs;
  check(sp.processes.prefer.find((t) => t.label === "Washed")?.on === true, "optional taste tags save (tap Washed under preferred processes)");
  check(await p.locator('[data-testid="ai-provider"]').isVisible(), "AI provider can be set up here (optional)");
  check(Object.values(sp).every((x) => x.exclude.every((t) => !t.on)), "a new install starts with nothing under Do not include");
  await p.getByRole("button", { name: "Finish setup" }).click();
  await p.locator("main").getByText("Hoffmann V60").first().waitFor();
  check(true, "setup finished → Recipes, with the starter recipes");
  const recipes = await (await fetch(`${BASE}/api/recipes`)).json();
  const r = recipes.find((x) => x.name === "Hoffmann V60");
  check(r?.grindSetting === 24 && r?.grinderName === "Comandante C40", `recipe saved with ${r?.grinderName} ${r?.grindSetting}`);
  check((await (await fetch(`${BASE}/api/setup`)).json()).onboarded === true, "onboarded");

  // Step chime: every step change chimes (including the first one after Start), the bell mutes
  // it, and unmuting plays it once. A fake clock and a counter on the oscillators (2 per chime).
  {
    const steps = r.steps.filter((s) => s.atSec != null).map((s) => s.atSec);
    const cctx = await browser.newContext({ ...devices["iPhone 13"] });
    const cp = await cctx.newPage();
    await cp.clock.install();
    await cp.addInitScript(() => {
      window.__osc = 0;
      const AC = window.AudioContext || window.webkitAudioContext;
      const orig = AC.prototype.createOscillator;
      AC.prototype.createOscillator = function () { window.__osc++; return orig.call(this); };
    });
    const chimes = async () => (await cp.evaluate(() => window.__osc)) / 2;
    await cp.goto(`${BASE}/#/brew/recipes`);
    await cp.locator(`[data-testid="recipe-${r.id}"] [data-testid="recipe-brew"]`).click();
    await cp.getByRole("button", { name: "Ready to brew" }).click();
    await cp.getByRole("button", { name: "Start timer" }).click();
    await cp.clock.runFor((steps[1] + 1) * 1000);
    await cp.waitForTimeout(100);
    check(steps.length >= 3 && (await chimes()) === 1, `chime when step 1 → 2 (${await chimes()} chime(s) by ${steps[1] + 1}s)`);
    await cp.getByRole("button", { name: "Mute step chime" }).click();
    await cp.clock.runFor((steps[2] - steps[1]) * 1000);
    await cp.waitForTimeout(100);
    check((await chimes()) === 1, "muted: no chime at the next step");
    await cp.getByRole("button", { name: "Unmute step chime" }).click();
    await cp.waitForTimeout(100);
    check((await chimes()) === 2, "unmuting plays the chime once");

    // Next step now / Wait: the clock stays real; the rest of the schedule moves, durations kept.
    const fmtT = (x) => `${Math.floor(x / 60)}:${String(x % 60).padStart(2, "0")}`;
    const clockSec = async () => { const [m, sec] = (await cp.getByTestId("clock").innerText()).split(":").map(Number); return m * 60 + sec; };
    const atTimes = async () => (await cp.locator('[data-testid="steps"] .at').allInnerTexts());
    const label = async () => cp.locator('[data-testid="steps"] li').evaluateAll((lis) => lis.findIndex((li) => li.classList.contains("active")));
    if (steps.length >= 3) {
      await cp.evaluate(() => localStorage.removeItem("brewlab.activeBrew"));
      await cp.goto(`${BASE}/#/brew/recipes`);
      await cp.reload();
      await cp.locator(`[data-testid="recipe-${r.id}"] [data-testid="recipe-brew"]`).click();
      await cp.getByRole("button", { name: "Ready to brew" }).click();
      await cp.getByRole("button", { name: "Start timer" }).click();
      await cp.clock.runFor(5000);
      await cp.waitForTimeout(100);
      const c0 = await chimes();
      const before = await label();
      const t0 = await clockSec();
      await cp.getByRole("button", { name: "Next step now" }).click();
      await cp.clock.runFor(300); // the page's timers are fake: let it render
      const ats = await atTimes();
      check((await label()) === before + 1 && (await clockSec()) - t0 <= 1 && (await chimes()) === c0 + 1, `Next step now: next step on screen at ${t0}s, clock unchanged, chimed (step ${before}→${await label()}, clock ${await clockSec()}, chimes ${c0}→${await chimes()})`);
      check(ats[2] === fmtT(steps[2] - (steps[1] - t0)), `later steps moved earlier, same gaps (${ats.join(" ")})`);
      await cp.getByRole("button", { name: "Wait" }).click();
      check((await cp.getByRole("button", { name: "Wait" }).getAttribute("aria-pressed")) === "true", "Wait is armed");
      await cp.clock.runFor(120 * 1000);
      await cp.waitForTimeout(100);
      check(await cp.getByTestId("wait-count").isVisible() && (await chimes()) === c0 + 1, `Wait holds the next step past its time, no chime (${await chimes()} vs ${c0 + 1})`);
      const held = await label();
      await cp.getByRole("button", { name: "Next step now" }).click();
      await cp.clock.runFor(300); // the page's timers are fake: let it render
      check((await label()) === held + 1 && !(await cp.getByTestId("wait-count").count()), "Next step now ends the wait");
      const kept = await atTimes();
      await cp.reload();
      await cp.getByTestId("clock").waitFor();
      const after = await atTimes();
      check(after.join(" ") === kept.join(" "), `moved times survive a reload (${after.join(" ")})`);
    }
    await cctx.close();
  }

  // Brew setup: numeric grind, nudged for the dose (drip) and the bag's roast; temperature editable; timer waits for Start.
  const lightBag = await (await fetch(`${BASE}/api/inventory`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Roast Test Light", roaster: "Example Roasters", roastLevel: "light", amountG: 250 }) })).json();
  // Off by default with every shift 0; switch it on with a light −5% / dark +15% for this part.
  const putSettings = (b) => fetch(`${BASE}/api/settings`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
  const { doseNudge: dn0, roastNudge: rn0 } = (await (await fetch(`${BASE}/api/setup`)).json()).settings;
  await putSettings({ doseNudge: { ...dn0, percentages: { [r.grinderId]: { pourover: 8 } } } });
  check(!rn0.enabled && !Object.keys(rn0.shifts).length, "the roast adjustment is off by default");
  await putSettings({ roastNudge: { ...rn0, enabled: true, shifts: { light: -5, dark: 15 } } });
  await p.goto(`${BASE}/#/brew/recipes`);
  await p.reload();
  await p.locator(`[data-testid="recipe-${r.id}"] [data-testid="recipe-brew"]`).click();
  await p.getByRole("heading", { name: "Brew setup" }).waitFor();
  check(true, "Brew opens “Brew setup”");
  check((await p.inputValue("#sd-grind")) === "24", `grind is a plain number: ${await p.inputValue("#sd-grind")}`);
  check((await p.inputValue("#sd-temp")) === "212", `recipe temperature shown in °F: ${await p.inputValue("#sd-temp")}`);
  await p.fill("#sd-dose", "15");
  await p.waitForTimeout(200);
  const nudge = p.locator('[data-testid="grind-nudge"]');
  check((await p.inputValue("#sd-grind")) === "22" && /Smaller dose.*finer: 22 clicks instead of 24 clicks/.test(await nudge.innerText()),
    `half the dose on a V60 → a touch finer (${await p.inputValue("#sd-grind")})`);
  // A light-roast bag on a recipe with no roast (counts as medium-light) → finer still; both reasons shown.
  await p.selectOption("#sd-bag", String(lightBag.id));
  await p.waitForTimeout(200);
  const both = await nudge.innerText();
  check(Number(await p.inputValue("#sd-grind")) <= 23 && /Light roast \(recipes count as medium-light unless set\), so finer; smaller dose/.test(both) && /instead of 24 clicks/.test(both),
    `light bag → finer for the roast as well (${await p.inputValue("#sd-grind")}: ${both.replace(/\s+/g, " ").slice(0, 160)})`);
  await p.selectOption("#sd-bag", "");
  await p.waitForTimeout(200);
  check((await p.inputValue("#sd-grind")) === "22", "no bag → only the dose nudge again");
  await p.selectOption("#sd-bag", String(lightBag.id));
  await nudge.getByRole("button", { name: "Use 24 clicks" }).click();
  await nudge.waitFor({ state: "detached" });
  await p.waitForFunction(() => document.querySelector("#sd-grind")?.value === "24");
  check((await p.inputValue("#sd-grind")) === "24" && !(await nudge.count()), "one tap back to the recipe's grind");
  await p.selectOption("#sd-bag", "");
  // The ratio calculator holds the ratio like Brew setup: typing coffee or water moves the other one.
  const calcHolds = async (where) => {
    // The ratio is locked (read-only) to start with; its quick ratios still set it.
    await p.getByRole("group", { name: "Ratio quick toggles" }).last().getByRole("button", { name: "1:16", exact: true }).click();
    await p.fill("#rc-dose", "20");
    await p.waitForTimeout(100);
    const x = [await p.inputValue("#rc-water"), await p.inputValue("#rc-ratio")];
    await p.fill("#rc-water", "300");
    await p.waitForTimeout(100);
    const y = [await p.inputValue("#rc-dose"), await p.inputValue("#rc-ratio")];
    check(x[0] === "320" && x[1] === "16" && y[0] === "18.8" && y[1] === "16",
      `ratio calculator (${where}) keeps 1:16: coffee 20 → water ${x[0]} (1:${x[1]}); water 300 → coffee ${y[0]} (1:${y[1]})`);
    await p.getByRole("button", { name: "Back" }).last().click();
    await p.locator("#rc-ratio").waitFor({ state: "detached" });
  };
  const sdDose = await p.inputValue("#sd-dose");
  await p.getByRole("button", { name: "Ratio calculator" }).last().click();
  await calcHolds("from Brew setup");
  check((await p.inputValue("#sd-dose")) === sdDose, "Back from the calculator returns to Brew setup as it was");
  await p.fill("#sd-grind", "25.5");
  await p.fill("#sd-temp", "205");
  await p.getByRole("button", { name: "Ready to brew" }).click();
  await p.locator('[data-testid="timer-ready"]').waitFor();
  const clock0 = await p.locator('[data-testid="clock"]').innerText();
  await p.waitForTimeout(1300);
  check(clock0 === "0:00" && (await p.locator('[data-testid="clock"]').innerText()) === "0:00", "timer screen waits — it doesn't start on its own");
  check(!(await p.getByRole("button", { name: "Finish" }).count()), "no Finish before Start");
  await p.getByRole("button", { name: "Start timer" }).click();
  await p.waitForTimeout(1300);
  check((await p.locator('[data-testid="clock"]').innerText()) !== "0:00", "Start timer starts it");
  await p.getByRole("button", { name: "Finish" }).click();
  check((await p.inputValue("#lg-temp")) === "205" && (await p.inputValue("#lg-grind")) === "25.5", "log step carries the temperature and grind");
  await p.fill("#lg-temp", "203");
  await p.getByRole("button", { name: "Save brew" }).click();
  await p.getByText("Brew saved to the log").waitFor();
  const logged = (await (await fetch(`${BASE}/api/brews`)).json())[0];
  check(logged.grindSetting === 25.5 && Math.round(logged.tempC * 10) / 10 === 95, `brew logged with grind ${logged.grindSetting} and ${logged.tempC} °C (203 °F)`);

  // The calculator is a tab (in More on a phone) and in Brew setup, not the Recipes title bar.
  await p.goto(`${BASE}/#/brew/recipes`);
  check(!(await p.locator('.head-actions button[aria-label="Ratio calculator"]').count()), "no calculator in the Recipes title bar");
  await p.goto(`${BASE}/#/more`);
  await p.getByTestId("more-pages").getByText("Ratio calculator").click();
  check(p.url().endsWith("#/brew/ratio"), "More → Ratio calculator opens its page");
  await calcHolds("from More");

  // Settings: run setup again keeps data — and Discover's taste tags (resetting them is a separate button)
  const before = (await (await fetch(`${BASE}/api/setup`)).json()).settings.prefs;
  before.notes.prefer[0].on = true;
  await fetch(`${BASE}/api/settings`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ prefs: before }) });
  await p.goto(`${BASE}/#/more`);
  await p.getByTestId("more-pages").waitFor();
  // The tabs keep one order; the last ones that don't fit the bar are in More, each tab in exactly one place (every device).
  const ORDER = ["Recipes", "Stash", "Log", "Gear", "Water", "Insights", "Discover", "Guide", "Ratio", "Settings"];
  const MORE_NAMES = { "Brew Log": "Log", "Grind guide & converter": "Guide", "Ratio calculator": "Ratio" };
  const navState = async (pg) => {
    const bar = (await pg.locator("nav.nav > a").allInnerTexts()).map((t) => t.trim());
    const list = (await pg.getByTestId("more-pages").count()) ? (await pg.getByTestId("more-pages").locator("li").allInnerTexts()).map((t) => t.replace(/\s*›\s*$/, "").trim()).map((t) => MORE_NAMES[t] ?? t) : [];
    return { bar, list };
  };
  const inOrder = ({ bar, list }) => {
    const tabs = bar.filter((t) => t !== "More");
    const all = [...tabs, ...list];
    const expected = ORDER.filter((t) => all.includes(t));
    return JSON.stringify(all) === JSON.stringify(expected) && expected.length >= ORDER.length - 1 && (list.length ? bar.at(-1) === "More" : !bar.includes("More"));
  };
  {
    const st = await navState(p);
    check(inOrder(st) && st.bar.length >= 5 && st.bar.length <= 7 && st.list.length > 0,
      `on a phone, the bar shows what fits and More lists the rest, in order: bar ${st.bar.join(", ")} · More ${st.list.join(", ")}`);
  }
  {
    const dctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const d = await dctx.newPage();
    await d.goto(`${BASE}/#/more`);
    await d.locator("nav.nav > a").first().waitFor();
    await d.waitForTimeout(200);
    const wide = await navState(d);
    check(inOrder(wide) && !wide.list.length && !wide.bar.includes("More"), `on a wide desktop every tab is in the top bar, no More: ${wide.bar.join(", ")}`);
    // A narrower desktop window: the last tabs move into More.
    for (const w of [1000, 920]) {
      await d.setViewportSize({ width: w, height: 800 });
      await d.waitForTimeout(200);
      const st = await navState(d);
      const fits = await d.locator("nav.nav").evaluate((n) => n.scrollWidth <= n.clientWidth);
      check(fits && inOrder(st) && st.list.includes("Settings"), `${w}px desktop: bar ${st.bar.join(", ")} · More ${st.list.join(", ")} (each tab in one place, in order, bar fits)`);
    }
    await d.goto(`${BASE}/#/brew/ratio`);
    await d.getByRole("button", { name: "Back", exact: true }).waitFor({ timeout: 3000 }).then(() => check(true, "a tab moved into More gets ‹ Back on desktop"), () => check(false, "a tab moved into More gets ‹ Back on desktop"));
    await dctx.close();
  }
  await p.getByRole("link", { name: /^Settings/ }).click();
  await p.getByTestId("settings").waitFor();
  check(p.url().endsWith("#/more/settings") && (await p.locator("h1").first().innerText()) === "Settings", "More → Settings opens the settings page");
  // Settings is in tabs; Brewing first.
  check(await p.getByTestId("settings-tabs").getByRole("link", { name: "Brewing" }).getAttribute("aria-current") === "page", "Settings opens on its Brewing tab");
  await p.getByTestId("settings-tabs").getByRole("link", { name: "App" }).click();
  await p.getByRole("group", { name: "Theme" }).waitFor();
  check(p.url().endsWith("#/more/settings/app"), "a Settings tab has its own address");
  // Appearance: dark by default, light for this device when picked (kept across reloads), back to dark.
  {
    const theme = () => p.evaluate(() => [document.documentElement.dataset.theme, getComputedStyle(document.body).backgroundColor,
      document.querySelector('meta[name="theme-color"]').content]);
    const t0 = await theme();
    const themes = p.getByRole("group", { name: "Theme" });
    await themes.getByRole("button", { name: "Light" }).click();
    const t1 = await theme();
    await p.reload();
    await p.getByTestId("settings").waitFor();
    const t2 = await theme();
    await p.getByRole("group", { name: "Theme" }).getByRole("button", { name: "Dark" }).click();
    const t3 = await theme();
    check(t0[0] === "dark" && t0[2] === "#12100e" && t1[0] === "light" && t1[1] !== t0[1]
      && t2[0] === "light" && t2[2] === "#f5f0ea" && t3[0] === "dark",
      `theme: dark by default (${t0.join(" ")}), Light → ${t1.join(" ")}, kept after reload (${t2[0]}), Dark again (${t3[0]})`);
  }
  await p.getByRole("button", { name: "Back", exact: true }).click();
  await p.getByTestId("more-pages").waitFor();
  check(p.url().endsWith("#/more"), "Settings → Back returns to More");
  await p.goto(`${BASE}/#/more/settings/data`);
  await p.getByRole("button", { name: "Run setup again" }).click();
  await p.locator('[data-testid="setup"]').waitFor();
  check((await (await fetch(`${BASE}/api/setup`)).json()).settings.prefs.notes.prefer[0].on === true, "re-running setup keeps Discover's taste tags");
  check(/Nothing you already have is removed/.test(await p.locator("main").innerText()), "re-run explains nothing is removed");
  await p.getByRole("button", { name: "Exit setup" }).click();
  await p.locator('[data-testid="settings"]').waitFor({ timeout: 5000 }).catch(() => {});
  const after = await (await fetch(`${BASE}/api/recipes`)).json();
  check(after.length === recipes.length, "re-running setup kept every recipe");

  // Phase 5: suggest the custom grinder to the library (nothing is sent; a ready-to-submit entry).
  const gear = await (await fetch(`${BASE}/api/gear`)).json();
  const c40 = gear.find((g) => g.name === "Comandante C40");
  await p.goto(`${BASE}/#/brew/gear/grinders`);
  await p.locator(`[data-testid="gear-${c40.id}"]`).waitFor();
  check(!(await p.getByRole("heading", { name: /^Other/ }).count()), "Gear page lists only grinders and brewers");
  await p.locator(`[data-testid="gear-${c40.id}"]`).getByRole("button", { name: "Edit" }).click();
  check(!(await p.locator('#ge-type option[value="other"]').count()), "gear editor has no Other type");
  await p.locator('[data-testid="suggest-open"]').click();
  await p.locator('[data-testid="suggest-json"]').waitFor();
  const issues = await p.locator('[data-testid="suggest-issues"]').innerText();
  check(/already has "comandante-c40"/.test(issues), "a custom grinder that's already in the library is pointed at the library entry");
  check(/source/i.test(issues), "grind ranges without a source can't be submitted");
  check((await p.locator('[data-testid="suggest-github"]').getAttribute("aria-disabled")) === "true", "GitHub link disabled until it passes");
  const json = JSON.parse(await p.locator('[data-testid="suggest-json"]').innerText());
  check(json.name === "Comandante C40" && json.grindRanges?.methods?.pourover?.low === 22, "entry carries the grinder and its calibrated range");
  await p.fill("#sg-source", "https://example.com/c40-chart");
  await p.waitForTimeout(600);
  check(!/source/i.test(await p.locator('[data-testid="suggest-issues"]').innerText()), "adding an https source clears the source problem");
  await p.getByRole("button", { name: "Back" }).last().click(); // the top dialog's Back
  await p.locator('[data-testid="suggest"]').waitFor({ state: "detached" });
  check(await p.locator("#ge-name").isVisible(), "Back closes the suggestion and returns to the gear editor");

  // Grind ranges: the brew-method rows, and an editable source for a custom grinder.
  const rows = await p.locator('[data-testid="range-table"] .rl').allInnerTexts();
  check(JSON.stringify(rows.map((x) => x.replace(/est\.$/, "").trim())) === JSON.stringify(["Turkish", "Espresso", "Moka pot", "AeroPress", "Rapid Brewer", "Pour-over (V60)", "Drip coffee maker", "French press / immersion", "Cold brew"]),
    `range rows follow the grind chart: ${rows.join(" · ")}`);
  check(!(await p.locator('[data-testid="range-source"]').count()) && (await p.inputValue("#ge-source")) === "", "no summary box; a custom grinder starts with an empty source");
  check((await p.locator('[data-testid="range-table"] input[type=checkbox]:checked').count()) === 9, "a new grinder can do every brew method until you untick one");
  await p.getByLabel("Can do Turkish").uncheck();
  check((await p.getByLabel("Turkish low").count()) === 0 && /Can't do/.test(await p.locator('[data-testid="range-table"] [data-method="turkish"]').innerText()), "unticking a method hides its range");
  await p.fill("#ge-source", "https://example.com/my-c40-chart");
  await p.fill("#ge-source-note", "Calibrated against my V60.");
  // Custom gear has every field library gear has: per-method notes, dial notation, divisor.
  await p.getByLabel("Espresso note").fill("Too slow to dial in for espresso.");
  await p.selectOption("#ge-notation", "thirds");
  await p.fill("#ge-divisor", "10");
  await p.getByRole("button", { name: "Save", exact: true }).click();
  await p.locator(`[data-testid="gear-${c40.id}"]`).waitFor();
  const c40r = (await (await fetch(`${BASE}/api/gear`)).json()).find((g) => g.id === c40.id).grindRanges;
  check(c40r.notes?.espresso === "Too slow to dial in for espresso." && c40r.notation === "thirds" && c40r.dialDivisor === 10 && c40r.unsupported?.join() === "turkish",
    `custom grinder saves notes, notation, divisor and what it can't do: ${JSON.stringify({ n: c40r.notes, t: c40r.notation, d: c40r.dialDivisor, u: c40r.unsupported })}`);
  await p.locator(`[data-testid="gear-${c40.id}"]`).getByRole("button", { name: "Edit" }).click();
  // (put the C40 back on a decimal dial for the rest of the run)
  await p.selectOption("#ge-notation", "decimal");
  await p.fill("#ge-divisor", "");
  check((await p.inputValue("#ge-source")) === "https://example.com/my-c40-chart" && (await p.inputValue("#ge-source-note")) === "Calibrated against my V60." && (await p.inputValue("#ge-confidence")) === "",
    "source, note and 'my own' saved");
  await p.getByLabel("Can do Turkish").check();
  await p.getByRole("button", { name: "Save", exact: true }).click();
  await p.locator(`[data-testid="gear-${c40.id}"]`).waitFor();
  // A library grinder brings its source and marks the extrapolated rows.
  const k6 = await (await fetch(`${BASE}/api/gear/from-catalog`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ catalogId: "k6" }) })).json();
  await reload();
  await p.locator(`[data-testid="gear-${k6.id}"]`).getByRole("button", { name: "Edit" }).click();
  check((await p.inputValue("#ge-confidence")) === "manufacturer" && /^https:/.test(await p.inputValue("#ge-source")) && (await p.locator('[data-testid="library-same"]').count()) === 1,
    "a library grinder brings where its ranges come from, in the fields");
  check((await p.locator('[data-testid="range-table"] .est-badge').count()) === 4, "est. badges on the four estimated rows");
  check((await p.getByLabel("Turkish low").inputValue()) === "28", "Turkish from the K6 manual (28–40)");
  check(!(await p.locator('[data-testid="library-ranges"]').count()), "an untouched library grinder doesn't claim to differ from the library");
  await p.getByLabel("Cold brew low").fill("150");
  check((await p.locator('[data-testid="range-table"] .est-badge').count()) === 3, "typing your own value clears that row's est. badge");
  p.once("dialog", (d) => d.accept()); // discard that edit
  await p.getByRole("button", { name: "Cancel" }).click();

  // Add gear: each tab's own library, kind chips, grinders grouped by brand, search.
  await p.goto(`${BASE}/#/brew/gear/brewers`);
  await p.getByRole("button", { name: "Add gear" }).click().then(() => p.getByTestId("add-new").click());
  {
    const lib = p.getByTestId("gear-library");
    await lib.locator("li").first().waitFor();
    const groups = async () => (await lib.locator('[data-testid="lib-group"] h2').allInnerTexts()).map((t) => t.replace(/\s+\d+$/, "").toLowerCase());
    const brewerGroups = await groups();
    const onlyBrewers = !(await lib.locator('li[data-lib="comandante-c40"]').count());
    await p.getByRole("button", { name: "Back" }).last().click();
    await p.goto(`${BASE}/#/brew/gear/grinders`);
    await p.getByRole("button", { name: "Add gear" }).click().then(() => p.getByTestId("add-new").click());
    await lib.locator("li").first().waitFor();
    const grinderGroups = await groups();
    check(brewerGroups.includes("cone drippers") && brewerGroups.includes("espresso machines") && onlyBrewers
      && grinderGroups.includes("1zpresso") && grinderGroups.includes("kingrinder") && grinderGroups.includes("timemore"),
      `Add gear: brewers grouped by kind (${brewerGroups.slice(0, 3).join(", ")}…), grinders by brand (${grinderGroups.slice(0, 3).join(", ")}…)`);
    await lib.getByRole("group", { name: "Kind of grinder" }).getByRole("button", { name: /^Hand/ }).click();
    const handOnly = (await lib.locator('li[data-lib="niche-zero"]').count()) === 0 && (await lib.locator('li[data-lib="comandante-c40"]').count()) === 1;
    await lib.getByRole("group", { name: "Kind of grinder" }).getByRole("button", { name: "All" }).click();
    check(handOnly && (await lib.locator('li[data-lib="niche-zero"]').count()) === 1, "the Hand chip leaves out electric grinders; All brings them back");
    await p.getByLabel("Search the grinder library").fill("comandante");
    check((await lib.locator("li").count()) >= 1 && (await lib.locator('li[data-lib="comandante-c40"]').count()) === 1, "search finds a grinder by brand");
    await p.getByLabel("Search the grinder library").fill("nothing like this");
    check(/Add it as a custom grinder/.test(await p.getByTestId("lib-empty").innerText()), "nothing found: add your own");
    await p.getByLabel("Search the grinder library").fill("");
  }
  // "Estimate the empty rows": the library's rules fill ticked rows from the grinder's own ranges.
  await p.getByRole("button", { name: "Add custom grinder" }).click();
  await p.fill("#ge-name", "Estimate Mill");
  await p.getByLabel("Can do Turkish").uncheck();
  for (const [m, lo, hi] of [["Espresso", 10, 20], ["Pour-over (V60)", 30, 40], ["French press / immersion", 50, 60]]) {
    await p.getByLabel(`${m} low`).fill(String(lo));
    await p.getByLabel(`${m} high`).fill(String(hi));
  }
  await p.getByRole("button", { name: "Estimate the empty rows" }).click();
  const estRes = p.locator('[data-testid="estimate-result"]');
  await estRes.waitFor();
  check(/Estimated Moka pot, AeroPress, Rapid Brewer, Drip coffee maker, Cold brew/.test(await estRes.innerText()), `estimate result: ${await estRes.innerText()}`);
  const v = async (m) => `${await p.getByLabel(`${m} low`).inputValue()}–${await p.getByLabel(`${m} high`).inputValue()}`;
  check(await v("AeroPress") === "20–30" && await v("Moka pot") === "20–25" && await v("Drip coffee maker") === "30–40" && await v("Cold brew") === "55–65" && await v("Rapid Brewer") === "25–35",
    `rules applied: AeroPress ${await v("AeroPress")}, moka ${await v("Moka pot")}, drip ${await v("Drip coffee maker")}, cold brew ${await v("Cold brew")}, Rapid ${await v("Rapid Brewer")}`);
  check((await p.locator('[data-testid="range-table"] .est-badge').count()) === 5 && /cold brew: the French press range moved half its width coarser/.test(await p.inputValue("#ge-estimate-note")),
    "estimated rows are marked est. and the explanation is written");
  await p.getByRole("button", { name: "Save", exact: true }).click();
  await p.locator(".card h3", { hasText: "Estimate Mill" }).waitFor();
  const em = (await (await fetch(`${BASE}/api/gear`)).json()).find((g) => g.name === "Estimate Mill");
  check(em.rangeInfo?.estimated?.join() === "moka,aeropress,rapid,batch,coldbrew" && !em.grindRanges.methods.turkish && em.grindRanges.unsupported?.join() === "turkish",
    `saved with its estimates, and nothing for the method it can't do: ${JSON.stringify(em.rangeInfo?.estimated)}`);

  // Library gear is fully replicable: install an entry, rebuild it by hand in the gear editor,
  // and every field matches.
  const LABEL = { turkish: "Turkish", espresso: "Espresso", moka: "Moka pot", aeropress: "AeroPress", pourover: "Pour-over (V60)",
    batch: "Drip coffee maker", immersion: "French press / immersion", coldbrew: "Cold brew", rapid: "Rapid Brewer" };
  const FIELDS = ["brand", "type", "category", "details", "units", "burrs", "variants", "defaultMethod", "automatic", "profiles", "filterFits", "coffeejsonId", "grindRanges", "rangeInfo"];
  const norm = (v) => Array.isArray(v) ? (v.length ? v.map(norm) : undefined)
    : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, norm(v[k])]).filter(([, x]) => x !== undefined))
    : v === null || v === "" ? undefined : typeof v === "number" ? Math.round(v * 1e9) / 1e9 : v;
  const numText = (n) => { for (const d of [1, 3, 6, 7, 9, 12]) { const k = Math.round(n * d); if (Math.abs(k / d - n) < 1e-9) return d === 1 ? String(k) : Math.abs(Math.round(n * 1000) / 1000 - n) < 1e-9 ? String(n) : `${k}/${d}`; } return String(n); };
  for (const libId of ["k-ultra", "ode-gen2", "fellow-ode", "df64-gen2", "hario-v60-02", "fellow-aiden"]) {
    const lib = await (await fetch(`${BASE}/api/gear/from-catalog`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ catalogId: libId }) })).json();
    const name = `${lib.name} (by hand)`;
    // The one saved before is back on its own tab first (the page goes there once its dialog has closed).
    // A new brewer's offer of recipes and filters is closed on the way.
    for (let i = 0; i < 100 && await p.evaluate(() => Boolean(document.querySelector('[role="dialog"]') || history.state?.brewlabDialogDepth)); i++) {
      const back = p.getByTestId("library-recipes").count().then((n) => n && p.getByRole("dialog").last().getByRole("button", { name: "Back", exact: true }).click({ timeout: 1000 }).catch(() => {}));
      await back; await p.waitForTimeout(100);
    }
    await p.waitForTimeout(100);
    await p.goto(`${BASE}/#/brew/gear/${lib.type}s`);
    await p.getByRole("button", { name: "Add gear" }).click().then(() => p.getByTestId("add-new").click());
    await p.getByRole("button", { name: `Add custom ${lib.type}` }).click();
    await p.fill("#ge-name", name);
    await p.selectOption("#ge-cat", lib.category);
    await p.fill("#ge-brand", lib.brand ?? "");
    await p.fill("#ge-details", lib.details ?? "");
    await p.fill("#ge-coffeejson", lib.coffeejsonId ?? "");
    if (lib.type === "grinder") {
      const r = lib.grindRanges, i = lib.rangeInfo;
      await p.selectOption("#ge-units", lib.units ?? "");
      for (const m of r.unsupported ?? []) await p.getByLabel(`Can do ${LABEL[m]}`).uncheck();
      await p.fill("#ge-burrs", lib.burrs ?? "");
      for (const [i, v] of (lib.variants ?? []).entries()) { await p.getByTestId("ge-var-add").click(); await p.fill(`#ge-var-${i}`, v); }
      for (const [m, v] of Object.entries(r.methods)) {
        await p.getByLabel(`${LABEL[m]} low`).fill(numText(v.low));
        await p.getByLabel(`${LABEL[m]} high`).fill(numText(v.high));
      }
      for (const [m, t] of Object.entries(r.notes ?? {})) await p.getByLabel(`${LABEL[m]} note`).fill(t);
      await p.selectOption("#ge-confidence", i.confidence ?? "");
      await p.fill("#ge-source", i.source ?? "");
      await p.fill("#ge-source-note", i.note ?? "");
      for (const m of i.estimated ?? []) await p.getByLabel(`${LABEL[m]} is estimated`).check();
      if (i.estimated?.length) await p.fill("#ge-estimate-note", i.estimateNote ?? "");
      if (r.step != null) await p.fill("#ge-step", numText(r.step));
      if (r.min != null) await p.fill("#ge-min", numText(r.min));
      if (r.max != null) await p.fill("#ge-max", numText(r.max));
      if (r.contactDial != null) await p.fill("#ge-contact", numText(r.contactDial));
      if (r.safeMin != null || r.safeMax != null) {
        await p.getByText("Advanced grind adjustments", { exact: true }).click();
        if (r.safeMin != null) await p.fill("#ge-safe-min", numText(r.safeMin));
        if (r.safeMax != null) await p.fill("#ge-safe-max", numText(r.safeMax));
      }
      await p.fill("#ge-scale", r.scale ?? "");
      await p.selectOption("#ge-notation", r.notation ?? "decimal");
      if (r.dialDivisor != null) await p.fill("#ge-divisor", numText(r.dialDivisor));
    } else {
      for (const [i, v] of (lib.variants ?? []).entries()) { await p.getByTestId("ge-var-add").click(); await p.fill(`#ge-var-${i}`, v); }
      await p.selectOption("#ge-dm", lib.defaultMethod);
      await p.selectOption("#ge-profiles", lib.profiles ?? "");
      for (const [i, v] of (lib.filterFits ?? []).entries()) {
        await p.getByTestId("ge-fits-add").click();
        await p.selectOption(`#ge-fits-${i}`, v.fit);
        if (v.methods) await p.selectOption(`#ge-fits-${i}-method`, v.methods[0]);
      }
    }
    await p.getByRole("button", { name: "Save", exact: true }).click();
    await p.locator(".card h3", { hasText: name }).waitFor({ timeout: 5000 }).catch(() => {});
    const mine = (await (await fetch(`${BASE}/api/gear`)).json()).find((g) => g.name === name);
    const diff = mine ? FIELDS.filter((k) => JSON.stringify(norm(mine[k])) !== JSON.stringify(norm(lib[k]))) : ["(not saved)"];
    check(diff.length === 0, `${libId} rebuilt by hand in the gear editor matches the library copy${diff.length ? ` — differs: ${diff.map((k) => `${k}: ${JSON.stringify(norm(mine?.[k]))} ≠ ${JSON.stringify(norm(lib[k]))}`).join("; ").slice(0, 600)}` : ""}`);
  }

  // More → Settings → Grind for a different dose: on/off, how much, which methods.
  await p.goto(`${BASE}/#/more/settings/brewing-adjust`);
  const dnCard = p.locator('[data-testid="dose-nudge-settings"]');
  await dnCard.waitFor();
  await dnCard.getByLabel("Per doubling of the dose: grinder", { exact: true }).selectOption(r.grinderId);
  const dosePercent = dnCard.getByLabel("Per doubling of the dose", { exact: true });
  check(await dosePercent.inputValue() === "8", "dose setting shows the saved percentage");
  await dosePercent.fill("5");
  await dnCard.getByRole("button", { name: "Save", exact: true }).click();
  const dnTable = dnCard.getByTestId("dose-nudge-table");
  await dnTable.getByText("5% coarser", { exact: true }).waitFor();
  check((await dnTable.getByText("5% finer", { exact: true }).count()) === 1, "doubling and halving move the same percentage in opposite directions");
  await dnCard.getByLabel("French press / immersion").check();
  await p.waitForFunction(async (id) => {
    const { settings: { doseNudge: d } } = await (await fetch("/api/setup")).json();
    return d.percentages?.[id]?.pourover === 5 && d.methods.includes("immersion");
  }, r.grinderId);
  let dn;
  await dnCard.getByRole("button", { name: /Back to the defaults/ }).click();
  await dnCard.getByRole("switch", { name: "Adjust the grind for the dose" }).uncheck();
  await p.waitForTimeout(400);
  dn = (await (await fetch(`${BASE}/api/setup`)).json()).settings.doseNudge;
  check(!dn.enabled && dn.percent === 20 && !dn.methods.includes("immersion") && !(await dosePercent.count()), `defaults restored, then switched off: ${JSON.stringify(dn)}`);
  await dnCard.getByRole("switch", { name: "Adjust the grind for the dose" }).check();
  await p.waitForTimeout(300);

  // More → Settings → Grind for the roast: a shift per roast level, the baseline, on/off.
  const rnCard = p.locator('[data-testid="roast-nudge-settings"]');
  const rnHead = await rnCard.locator('[data-testid="roast-nudge-table"] thead').innerText();
  await rnCard.getByLabel("Per roast level: grinder", { exact: true }).selectOption(r.grinderId);
  await rnCard.getByLabel("Per roast level", { exact: true }).fill("4");
  await rnCard.getByRole("button", { name: "Save", exact: true }).click();
  await p.waitForFunction(async (id) => (await (await fetch("/api/setup")).json()).settings.roastNudge.percentages?.[id]?.pourover === 4, r.grinderId);
  await rnCard.getByRole("button", { name: "Use automatic" }).click();
  await rnCard.getByText("Automatic roast offsets", { exact: true }).click();
  const lightSel = rnCard.getByLabel("Light: grind", { exact: true });
  check((await lightSel.inputValue()) === "-5" && (await rnCard.getByLabel("Dark: grind", { exact: true }).inputValue()) === "15" && /Recipe for medium-light/i.test(await rnCard.locator("caption").innerText()),
    `the roast card lists each level's shift with a worked example (${rnHead.replace(/\s+/g, " ")})`);
  await p.route("**/api/settings", async (route) => { await new Promise((resolve) => setTimeout(resolve, 800)); await route.continue(); }, { times: 1 });
  await lightSel.selectOption("-8");
  await p.selectOption("#rn-baseline", "medium");
  for (let i = 0; i < 100; i++) {
    const r = (await (await fetch(`${BASE}/api/setup`)).json()).settings.roastNudge;
    if (r.shifts.light === -8 && r.baseline === "medium") break;
    await p.waitForTimeout(100);
  }
  let rn = (await (await fetch(`${BASE}/api/setup`)).json()).settings.roastNudge;
  check(rn.shifts.light === -8 && rn.baseline === "medium", `shift and baseline saved: ${JSON.stringify(rn)}`);
  await rnCard.getByRole("button", { name: "Back to the starting values" }).click();
  await rnCard.getByRole("switch", { name: "Adjust the grind for the roast" }).uncheck();
  await p.waitForTimeout(400);
  rn = (await (await fetch(`${BASE}/api/setup`)).json()).settings.roastNudge;
  check(!rn.enabled && !Object.keys(rn.shifts).length && rn.baseline === "medium-light" && !(await rnCard.locator("#rn-baseline").count()),
    `starting values restored, then switched off: ${JSON.stringify(rn)}`);
  await rnCard.getByRole("switch", { name: "Adjust the grind for the roast" }).check();
  await p.waitForTimeout(300);
  await putSettings({ roastNudge: { ...rn0, enabled: true, shifts: { light: -5, dark: 15 } } });

  // A recipe written for a light roast: a light bag needs no roast change.
  await p.goto(`${BASE}/#/brew/recipes`);
  const rCard = p.locator(`[data-testid="recipe-${r.id}"]`);
  await rCard.getByTestId("recipe-toggle").click();
  await rCard.getByRole("button", { name: "Edit" }).click();
  // Picking a stash bag fills an empty roast from it; a roast you chose stays, with a button for the bag's.
  const coffee0 = await p.locator("#re-coffee").count() ? await p.inputValue("#re-coffee") : "";
  await p.selectOption("#re-roast", "");
  await p.selectOption("#re-bag", String(lightBag.id));
  check((await p.inputValue("#re-roast")) === "Light" && !(await p.getByTestId("re-roast-from-bag").count()), "picking a light bag fills the recipe's roast");
  await p.selectOption("#re-roast", "Dark");
  await p.selectOption("#re-bag", "");
  await p.selectOption("#re-bag", String(lightBag.id));
  const fromBag = p.getByTestId("re-roast-from-bag");
  check((await p.inputValue("#re-roast")) === "Dark" && /Set to Roast Test Light's roast \(light\)/.test(await fromBag.innerText()), "a roast you chose is kept; a button offers the bag's");
  await fromBag.click();
  check((await p.inputValue("#re-roast")) === "Light" && !(await fromBag.count()), "one tap sets the bag's roast");
  await p.selectOption("#re-bag", "");
  if (coffee0) { await p.selectOption("#re-bag", "custom"); await p.fill("#re-coffee", coffee0); }
  await p.getByRole("button", { name: "Save recipe" }).click();
  await p.getByRole("heading", { name: "Edit recipe" }).waitFor({ state: "detached" });
  if ((await rCard.getByTestId("recipe-toggle").getAttribute("aria-expanded")) !== "true") await rCard.getByTestId("recipe-toggle").click();
  const rText = await rCard.innerText();
  check(/Roast\s*Light/i.test(rText), `the recipe card shows the roast it's for (${rText.replace(/\s+/g, " ").slice(0, 120)})`);
  await rCard.getByTestId("recipe-brew").click();
  await p.getByRole("heading", { name: "Brew setup" }).waitFor();
  await p.selectOption("#sd-bag", String(lightBag.id));
  await p.waitForTimeout(200);
  check((await p.inputValue("#sd-grind")) === "24" && !(await p.getByTestId("grind-nudge").count()), "light bag + light recipe → the recipe's grind");
  await p.getByRole("button", { name: "Back" }).first().click();
  await fetch(`${BASE}/api/inventory/${lightBag.id}`, { method: "DELETE" });
  await p.goto(`${BASE}/#/more/settings/app`);
  await p.reload();

  // More → About: version, bug report / gear links, update check off by default (not clicked:
  // "Check now" would call GitHub).
  const about = p.locator('[data-testid="about"]');
  await about.waitFor();
  const ver = (await (await fetch(`${BASE}/api/about`)).json()).version;
  check(/^\d+\.\d+\.\d+/.test(ver) && (await about.getByTestId("app-version").innerText()) === ver, `About shows the version (${ver})`);
  check(!(await about.getByTestId("update-check").isChecked()) && /Not checked yet/.test(await about.getByTestId("update-status").innerText()),
    "the update check is off by default and hasn't run");

  // A newer server than this page (iOS keeps a Home Screen app in memory): a bar offers a reload.
  check(!(await p.getByTestId("update-bar").count()), "no update bar when the page matches the server");
  const realAbout = await (await fetch(`${BASE}/api/about`)).json();
  await p.route("**/api/about", (rt) => rt.fulfill({ json: { ...realAbout, version: "99.0.0" } }));
  await p.reload();
  const bar = p.getByTestId("update-bar");
  await bar.waitFor();
  check(/Brewlab 99\.0\.0 is available/.test(await bar.innerText()), `the update bar names the server's version (${await bar.innerText()})`);
  await p.unroute("**/api/about");
  await bar.getByRole("button", { name: "Reload" }).click();
  await p.waitForLoadState("load");
  await p.getByTestId("settings").waitFor();
  await p.waitForTimeout(500);
  check(!(await p.getByTestId("update-bar").count()), "Reload loads the page again; the bar is gone");
  const bug = await about.getByTestId("report-bug").getAttribute("href");
  check(/\/issues\/new\?template=bug_report\.yml&version=/.test(bug) && bug.includes(encodeURIComponent(ver)) && /device=/.test(bug),
    "Report a bug opens GitHub's bug form with the version and device filled in");
  check(/template=gear\.yml/.test(await about.getByTestId("request-gear").getAttribute("href")), "Ask for gear opens the gear form");

  // More → Backups: make three, keep 2 (confirm), delete one (confirm), back to the default.
  await p.goto(`${BASE}/#/more/settings/data`);
  const bk = p.locator('[data-testid="backups"]');
  await bk.waitFor();
  const bkRows = bk.locator(".backup-row");
  const bkBefore = await bkRows.count();
  for (let i = 0; i < 3; i++) {
    await bk.getByRole("button", { name: "Back up now" }).click();
    await bkRows.nth(bkBefore + i).waitFor();
    await p.waitForTimeout(1100); // manual backups are named to the second
  }
  const keepDefault = (await (await fetch(`${BASE}/api/backups`)).json()).keepDefault;
  await p.fill("#backup-keep", "2");
  let bkMsg = "";
  p.once("dialog", (d) => { bkMsg = d.message(); d.accept(); });
  await bk.getByRole("button", { name: "Save" }).click();
  await bk.getByRole("button", { name: "Use the default" }).waitFor();
  let bks = await (await fetch(`${BASE}/api/backups`)).json();
  check(/deletes the \d+ oldest backup/.test(bkMsg) && bks.keep === 2 && bks.backups.length === 2 && (await bkRows.count()) === 2, `keeping 2 asks first, then removes the older backups (${bkMsg})`);
  const victim = bks.backups[1].name;
  p.once("dialog", (d) => d.dismiss());
  await bk.getByRole("button", { name: `Delete ${victim}` }).click();
  await p.waitForTimeout(300);
  check((await bkRows.count()) === 2, "cancelling the delete keeps the backup");
  p.once("dialog", (d) => d.accept());
  await bk.getByRole("button", { name: `Delete ${victim}` }).click();
  await bk.getByRole("button", { name: `Delete ${victim}` }).waitFor({ state: "detached" });
  bks = await (await fetch(`${BASE}/api/backups`)).json();
  check(bks.backups.length === 1 && !bks.backups.some((b) => b.name === victim), `a backup can be deleted (${victim})`);
  await bk.getByRole("button", { name: "Use the default" }).click();
  await bk.getByRole("button", { name: "Use the default" }).waitFor({ state: "detached" });
  bks = await (await fetch(`${BASE}/api/backups`)).json();
  check(bks.keep === keepDefault && !bks.custom && (await p.inputValue("#backup-keep")) === String(keepDefault), `"Use the default" goes back to ${keepDefault}`);

  // More → Water: a library water, one of your own (a salt + an additive you describe), set as a
  // recipe's default; Brew setup starts with it; deleting it keeps the name on the recipe.
  const getJ = async (u) => (await fetch(`${BASE}${u}`)).json();
  await p.goto(`${BASE}/#/more`);
  await p.getByRole("link", { name: /^Water/ }).click();
  await p.getByRole("button", { name: "Add water" }).click().then(() => p.getByTestId("add-new").click());
  await p.getByRole("button", { name: "Add Rao/Perger (Lotus drops)" }).click();
  await p.locator('[data-testid="water-lib-lotus-rao-perger"]', { hasText: "added" }).waitFor();
  await p.getByRole("button", { name: "Back" }).last().click();
  let wl = await getJ("/api/water");
  check(wl.length === 1 && wl[0].hardness.gh === 90 && wl[0].catalogId === "lotus-rao-perger", `library water added as your copy (GH ${wl[0]?.hardness.gh}, KH ${wl[0]?.hardness.kh})`);
  await p.getByRole("button", { name: "Add water" }).click().then(() => p.getByTestId("add-blank").click());
  await p.fill("#wr-name", "E2E soft water");
  await p.selectOption("#wr-volunit", "gal");
  await p.getByRole("button", { name: "+ Add an additive" }).click();
  await p.selectOption("#wr-add-0", "epsom-salt");
  await p.fill("#wr-amt-0", "0.5");
  await p.getByRole("button", { name: "+ Add an additive" }).click();
  await p.selectOption("#wr-add-1", "__custom");
  await p.fill("#wr-lname-1", "Mystery drops");
  await p.fill("#wr-amt-1", "3");
  await p.selectOption("#wr-unit-1", "drops");
  const wres = p.locator('[data-testid="water-result"]');
  await p.waitForTimeout(150);
  check(/GH — · KH —/.test(await wres.innerText()) && /Mystery drops: enter what it adds/.test(await wres.innerText()), "an additive with unknown strength leaves GH/KH unknown and says why");
  await p.fill("#wr-lgh-1", "5");
  await p.fill("#wr-lkh-1", "2");
  await p.waitForTimeout(150);
  check(/GH 59 · KH 2/.test(await wres.innerText()), `0.5 g Epsom salt in a gallon + what you entered: ${(await wres.innerText()).split("\n")[0]}`);
  await p.getByRole("button", { name: "Save water" }).click();
  await p.locator('[data-testid="water-form"]').waitFor({ state: "detached" });
  wl = await getJ("/api/water");
  const soft = wl.find((w) => w.name === "E2E soft water");
  check(soft && soft.additives.length === 2 && soft.hardness.gh === 58.6, `your own water saved (GH ${soft?.hardness.gh})`);
  // Set it as a recipe's default water
  const wr = (await getJ("/api/recipes"))[0];
  await p.goto(`${BASE}/#/brew/recipes`);
  await p.locator(`[data-testid="recipe-${wr.id}"] [data-testid="recipe-toggle"]`).click();
  await p.locator(`[data-testid="recipe-${wr.id}"]`).getByRole("button", { name: "Edit" }).click();
  await p.selectOption("#re-waterrec", { label: "E2E soft water" });
  await p.getByRole("button", { name: "Save recipe" }).click();
  await p.locator(`[data-testid="recipe-${wr.id}"] [data-testid="recipe-water"]`, { hasText: "E2E soft water" }).waitFor();
  check(true, "the recipe shows its default water");
  await p.locator(`[data-testid="recipe-${wr.id}"] [data-testid="recipe-brew"]`).first().click();
  await p.locator("#sd-waterrec").waitFor();
  check((await p.inputValue("#sd-waterrec")) === String(soft.id), "Brew setup starts with the recipe's water");
  await p.getByRole("button", { name: "Back" }).last().click();
  // Delete the water: the recipe keeps the name
  await p.goto(`${BASE}/#/brew/water`);
  await p.locator(`[data-testid="water-${soft.id}"]`).getByRole("button", { name: "Edit" }).click();
  p.once("dialog", (d) => d.accept());
  await p.getByRole("button", { name: "Delete" }).click();
  await p.locator(`[data-testid="water-${soft.id}"]`).waitFor({ state: "detached" });
  const wr2 = (await getJ("/api/recipes")).find((x) => x.id === wr.id);
  check(wr2.waterId === null && wr2.waterName === "E2E soft water", "deleting a water keeps its name on the recipe");
  // Your own concentrate (a stock solution), then a water that adds it by the gram.
  await p.getByRole("button", { name: "Add water" }).click().then(() => p.getByTestId("add-blank").click());
  await p.fill("#wr-name", "E2E Ca stock");
  await p.check("#wr-concentrate");
  await p.getByRole("button", { name: "+ Add an additive" }).click();
  await p.selectOption("#wr-add-0", "calcium-chloride-dihydrate");
  await p.fill("#wr-amt-0", "6.8");
  await p.getByRole("button", { name: "Save water" }).click();
  await p.locator('[data-testid="water-form"]').waitFor({ state: "detached" });
  const stockW = (await getJ("/api/water")).find((w) => w.name === "E2E Ca stock");
  check(stockW?.concentrate && stockW.hardness.gh === 4629.4, `a concentrate is saved with its stock strength (GH ${stockW?.hardness.gh})`);
  await p.getByRole("button", { name: "Add water" }).click().then(() => p.getByTestId("add-blank").click());
  await p.fill("#wr-name", "E2E Ca water");
  await p.getByRole("button", { name: "+ Add an additive" }).click();
  await p.selectOption("#wr-add-0", `c:${stockW.id}`);
  await p.fill("#wr-amt-0", "10");
  await p.waitForTimeout(150);
  check(/GH 46 · KH 0/.test(await p.locator('[data-testid="water-result"]').innerText()), "10 g of the stock in 1 L → GH 46");
  await p.getByRole("button", { name: "Save water" }).click();
  await p.locator('[data-testid="water-form"]').waitFor({ state: "detached" });
  const opts = await (async () => { await p.goto(`${BASE}/#/brew/recipes`); await p.locator(`[data-testid="recipe-${wr.id}"] [data-testid="recipe-brew"]`).first().click(); await p.locator("#sd-waterrec").waitFor(); return p.locator("#sd-waterrec option").allInnerTexts(); })();
  check(opts.includes("E2E Ca water") && !opts.includes("E2E Ca stock"), `you brew with waters, not concentrates: ${opts.join(" | ")}`);
  await p.getByRole("button", { name: "Back" }).last().click();

  // Stash → Archive: a finished bag leaves the Stash and waits in the Archive; "Back to stash" undoes it.
  const arcBag = await (await fetch(`${BASE}/api/inventory`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "E2E Archive Bag", openedDate: "2026-01-02" }) })).json();
  await p.goto(`${BASE}/#/brew/stash`);
  await reload(); // the bag was added through the API
  const arcCard = p.locator(`[data-testid="bag-${arcBag.id}"]`);
  await arcCard.getByRole("button", { name: "More actions for E2E Archive Bag" }).click();
  await arcCard.getByRole("menuitem", { name: "Mark finished" }).click();
  await p.getByRole("button", { name: "Finish without logging" }).click();
  await arcCard.waitFor({ state: "detached" });
  check(/Archive \(1\)/.test(await p.getByRole("tab", { name: /Archive/ }).innerText()), "a finished bag leaves the Stash (Archive (1))");
  await p.getByRole("tab", { name: /Archive/ }).click();
  await arcCard.waitFor();
  check(p.url().endsWith("#/brew/stash/archive") && /finished/i.test(await arcCard.locator('[data-testid="bag-status"]').innerText()), "…and is in the Archive, marked finished");
  await arcCard.getByRole("button", { name: "Back to stash" }).click();
  await arcCard.waitFor({ state: "detached" });
  await p.getByRole("tab", { name: /In your stash/ }).click();
  await arcCard.waitFor();
  const back = (await (await fetch(`${BASE}/api/inventory`)).json()).find((b) => b.id === arcBag.id);
  check(back.status === "open" && back.finishedDate === null, `"Back to stash" undoes it (${back.status})`);
  // Edit what's left (coffee used without logging a brew)
  await fetch(`${BASE}/api/inventory/${arcBag.id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ amountG: 250 }) });
  await reload();
  await arcCard.getByRole("button", { name: "More actions for E2E Archive Bag" }).click();
  await p.getByRole("menuitem", { name: "Edit" }).click();
  check((await p.inputValue("#bf-left")) === "250", `the bag editor shows the coffee left (${await p.inputValue("#bf-left")} g)`);
  await p.fill("#bf-amount", "300");
  check((await p.inputValue("#bf-left")) === "300", "…which follows the bag size until you type your own");
  await p.fill("#bf-amount", "250");
  await p.fill("#bf-left", "180");
  await p.getByRole("button", { name: "Save bag" }).click();
  await arcCard.getByTestId("bag-open").click();
  const profile = p.getByTestId(`coffee-${arcBag.id}`);
  await profile.getByTestId("bag-unlogged").waitFor();
  check(/180 g/.test(await profile.getByTestId("bag-remaining").innerText()) && /^70 g without a brew$/.test(await profile.getByTestId("bag-unlogged").innerText()),
    "coffee left is edited in the bag editor; the coffee page says how much was used without a brew");
  await p.getByRole("button", { name: "Back to Stash" }).click();
  // Sort and search the Stash
  for (const [name, roaster, roastDate] of [["E2E Zebra Natural", "Aardvark Roasters", "2026-10-01"], ["E2E Apple Washed", "Zulu Coffee", "2026-11-05"]])
    await fetch(`${BASE}/api/inventory`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, roaster, roastDate }) });
  await reload();
  const firstBag = async () => (await p.locator(".cards .bag h3").first().innerText()).trim();
  await p.getByLabel("Search your stash").fill("e2e");
  await p.selectOption('select[aria-label="Sort by"]', "name");
  const n1 = await firstBag();
  await p.getByTestId("sort-dir").click();
  const n2 = await firstBag();
  await p.selectOption('select[aria-label="Sort by"]', "roaster");
  const r1 = await firstBag();
  await p.selectOption('select[aria-label="Sort by"]', "roastDate");
  const d1 = await firstBag();
  check(n1 === "E2E Apple Washed" && n2 === "E2E Zebra Natural" && r1 === "E2E Zebra Natural" && d1 === "E2E Apple Washed",
    `sort by name (A→Z, then Z→A), roaster, roast date (newest first): ${[n1, n2, r1, d1].join(" / ")}`);
  await p.getByLabel("Search your stash").fill("zulu");
  check((await p.locator(".cards .bag").count()) === 1 && (await firstBag()) === "E2E Apple Washed", "search finds a bag by its roaster");
  await p.getByLabel("Search your stash").fill("october");
  check((await p.locator(".cards .bag").count()) === 1 && (await firstBag()) === "E2E Zebra Natural", "…and by its roast month");
  await p.getByLabel("Search your stash").fill("no such coffee");
  check(await p.getByTestId("stash-no-match").isVisible(), "no match says so");
  // Stash filters: the button in the search box; a roaster pick narrows the cards, the chip undoes it.
  await p.getByLabel("Search your stash").fill("");
  const allCards = await p.locator(".cards .bag").count();
  await p.getByRole("button", { name: /^Filters/ }).click();
  const zChip = p.getByTestId("facet-roaster").getByRole("button", { name: /^Zulu Coffee, 1 bag$/ });
  await zChip.click();
  check((await p.getByTestId("filter-show").innerText()) === "Show 1 bag", "the sheet counts the bags a pick leaves");
  await p.getByTestId("filter-show").click();
  check((await p.locator(".cards .bag").count()) === 1 && (await firstBag()) === "E2E Apple Washed" && /1 of \d+ bags/.test(await p.getByTestId("stash-count").innerText()),
    "filter by roaster: one bag, and how many of the stash that is");
  await p.getByRole("button", { name: "Remove filter Roaster: Zulu Coffee" }).click();
  check((await p.locator(".cards .bag").count()) === allCards, "removing the chip brings every bag back");
  await reload();
  check((await p.inputValue('select[aria-label="Sort by"]')) === "roastDate", "the sort is remembered on this device");
  // A bag with the lists: roast level, a listed process, your own origin, tasting-note tags
  await p.getByRole("button", { name: "Add a bag" }).click().then(() => p.getByTestId("add-new").click());
  await p.fill("#bf-name", "E2E Tagged");
  await p.selectOption("#bf-roastLevel", "Light");
  await p.selectOption("#bf-processMethod", "Washed");
  await p.selectOption("#bf-origin", "__custom");
  await p.fill("#bf-origin-custom", "Finca Imaginaria, Huila");
  await p.fill("#bf-tags", "Strawberry");
  await p.press("#bf-tags", "Enter");
  await p.fill("#bf-tags", "citrus,");
  const rd = new Date(Date.now() - 5 * 86400000).toLocaleDateString("en-CA");
  await p.fill("#bf-roastDate", rd);
  await p.getByRole("button", { name: "Save bag" }).click();
  await p.locator('[data-testid="bag-form"], [role="dialog"]').first().waitFor({ state: "detached" });
  const tb = (await (await fetch(`${BASE}/api/inventory`)).json()).find((b) => b.name === "E2E Tagged");
  check(tb && tb.roastLevel === "Light" && tb.processMethod === "Washed" && tb.origin === "Finca Imaginaria, Huila" && tb.tastingNotes.join() === "strawberry,citrus",
    `roast level, process, your own origin and tags saved: ${JSON.stringify(tb && [tb.roastLevel, tb.processMethod, tb.origin, tb.tastingNotes])}`);
  await p.getByLabel("Search your stash").fill("strawberry");
  const tcard = p.locator(`[data-testid="bag-${tb.id}"]`);
  await tcard.waitFor();
  check(await tcard.getByRole("img", { name: /resting; usually best from about day 14 for a light roast/ }).isVisible() && /strawberry/.test(await tcard.locator('[data-testid="bag-tags"]').innerText()),
    "the card shows the tags and a light roast's rest (day 14); search finds a tag");
  // Your own rest window for light roasts
  await p.goto(`${BASE}/#/more/settings/brewing-stash`);
  const rest = p.locator('[data-testid="rest-settings"]');
  await rest.getByLabel("Light: best from day", { exact: true }).fill("4");
  await rest.getByRole("button", { name: "Save" }).click();
  await rest.getByRole("button", { name: "Back to the starting values" }).waitFor();
  await p.goto(`${BASE}/#/brew/stash`);
  await p.getByLabel("Search your stash").fill("strawberry");
  check(await tcard.getByRole("img", { name: /in its peak window for a light roast/ }).isVisible(), "with light roasts resting 4 days, the 5-day-old bag is in its peak window");
  await p.goto(`${BASE}/#/more/settings/brewing-stash`);
  await rest.getByRole("button", { name: "Back to the starting values" }).click();
  await rest.getByRole("button", { name: "Back to the starting values" }).waitFor({ state: "detached" });
  // Discover → Your taste: five tag sections × Preferred / Rather avoid / Do not include.
  await fetch(`${BASE}/api/discover/prefs/reset`, { method: "POST" }); // start from the built-in tags
  await p.goto(`${BASE}/#/discover/taste`);
  await reload();
  await p.locator('[data-testid="prefs-notes"]').waitFor();
  for (const sec of ["roasters", "processes", "roasts", "origins", "notes"]) check(await p.locator(`[data-testid="prefs-${sec}"]`).isVisible(), `section: ${sec}`);
  check(!(await p.locator('[data-testid="avoid-rules"], [data-testid="taste-quiz"]').count()), "no separate quiz or always-leave-out sections");
  check((await p.locator('[data-testid="prefs-notes"] .ptag.on').count()) === 0 && (await p.locator('[data-testid="prefs-notes"] .ptag').count()) > 20, "built-in tags are there, all off");
  check(await p.locator('[data-testid="pref-roasts-prefer"]').getByRole("button", { name: "Ultra light", exact: true }).isVisible(), "roast level includes Ultra light");
  const tagIn = (id) => p.locator(`[data-testid="${id}"]`);
  // Hold the first save while subsequent edits are made: its stale response must not
  // replace newer local edits or cause the queued saves to discard them.
  await p.route("**/api/settings", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 800));
    await route.continue();
  }, { times: 1 });
  // Toggle a built-in "Do not include" tag on
  await tagIn("pref-notes-exclude").getByRole("button", { name: "Cinnamon", exact: true }).click();
  // Add your own tags
  for (const [id, text] of [["pref-origins-exclude", "Peaberries"], ["pref-roasters-prefer", "Good Roasters"], ["pref-origins-avoid", "Sumatra"], ["pref-notes-prefer", "Strawberry jam"]]) {
    await p.fill(`#${id}`, text);
    await p.press(`#${id}`, "Enter");
  }
  // Remove a built-in tag, then restore it
  await tagIn("pref-origins-exclude").getByRole("button", { name: "Remove Blend" }).click();
  for (let i = 0; i < 100; i++) {
    const prefs = (await (await fetch(`${BASE}/api/setup`)).json()).settings.prefs;
    if (prefs.origins.exclude.some((t) => t.label === "Peaberries" && t.on)
      && !prefs.origins.exclude.some((t) => t.id === "blends")) break;
    await p.waitForTimeout(100);
  }
  let pr = (await (await fetch(`${BASE}/api/setup`)).json()).settings.prefs;
  const onL = (sec, list) => pr[sec][list].filter((t) => t.on).map((t) => t.label);
  check(onL("notes", "exclude").join() === "Cinnamon" && onL("origins", "exclude").join() === "Peaberries" && onL("roasters", "prefer").join() === "Good Roasters"
    && onL("origins", "avoid").join() === "Sumatra" && onL("notes", "prefer").join() === "Strawberry jam" && !pr.origins.exclude.some((t) => t.id === "blends"),
    `tap toggles a tag, Enter adds one (switched on), × removes one: ${JSON.stringify([onL("notes", "exclude"), onL("origins", "exclude"), onL("roasters", "prefer"), onL("origins", "avoid"), onL("notes", "prefer"), pr.origins.exclude.some((t) => t.id === "blends")])}`);
  await p.locator('[data-testid="prefs-origins"]').getByRole("button", { name: /Restore 1 built-in tag you removed/ }).click();
  await p.waitForTimeout(400);
  pr = (await (await fetch(`${BASE}/api/setup`)).json()).settings.prefs;
  check(pr.origins.exclude.find((t) => t.id === "blends")?.on === false, "a removed built-in tag can be restored (off)");
  // Tag suggestions show as you type (not a <datalist>: iOS pops its whole list on an empty box after Enter).
  {
    const sug = p.locator("#pref-origins-prefer-suggest");
    await p.focus("#pref-origins-prefer");
    check(!(await sug.isVisible()) && !(await p.locator("datalist").count()), "no suggestions on an empty tag box");
    await p.fill("#pref-origins-prefer", "bol");
    check((await sug.getByRole("option").allInnerTexts()).includes("Bolivia"), `typing suggests matches (${(await sug.getByRole("option").allInnerTexts()).join(", ")})`);
    await sug.getByRole("option", { name: "Bolivia" }).click();
    check((await p.inputValue("#pref-origins-prefer")) === "" && !(await sug.isVisible()) && (await tagIn("pref-origins-prefer").getByRole("button", { name: "Bolivia", exact: true }).isVisible()),
      "tapping a suggestion adds it; the box is empty and no list pops up");
    // iOS order on a tap: pointerdown, the box blurs (preventDefault doesn't stop it), then click.
    await p.fill("#pref-origins-prefer", "bur");
    await sug.getByRole("option", { name: "Burundi" }).evaluate((li) => {
      li.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
      document.getElementById("pref-origins-prefer").blur();
      li.click();
    });
    await p.waitForTimeout(200);
    const originTags = await tagIn("pref-origins-prefer").locator(".ptag-toggle").allInnerTexts();
    check(originTags.includes("Burundi") && !originTags.some((t) => t.toLowerCase() === "bur"), `a tap that blurs the box first still adds the suggestion (${originTags.join(", ")})`);
    await p.fill("#pref-origins-prefer", "Kenya AA");
    await p.press("#pref-origins-prefer", "Enter");
    check(!(await sug.isVisible()) && (await tagIn("pref-origins-prefer").getByRole("button", { name: "Kenya AA", exact: true }).isVisible()), "Enter adds what you typed, no list after");
  }
  await tagIn("pref-roasters-prefer").getByRole("button", { name: "Good Roasters", exact: true }).click();
  await p.waitForTimeout(400);
  pr = (await (await fetch(`${BASE}/api/setup`)).json()).settings.prefs;
  check(pr.roasters.prefer.find((t) => t.label === "Good Roasters")?.on === false, "your own tags toggle off too");
  await tagIn("pref-roasters-prefer").getByRole("button", { name: "Good Roasters", exact: true }).click();
  await p.waitForTimeout(400);
  const dropped = await (await fetch(`${BASE}/api/discover/rules/check`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ kind: "pick", name: "Kenya Peaberry", roaster: "R", origin: "Kenya", processMethod: "Washed", tastingNotes: "blackcurrant", roastLevel: "Light", priceAmount: 20, priceText: "$20", url: "", whyFit: "", brewTip: "", funkRisk: "low" }) })).json();
  check(/peaberries/.test(dropped.dropped?.[0]?.reason ?? ""), `Do not include leaves matching coffees out: ${dropped.dropped?.[0]?.reason}`);
  await p.reload();
  await p.getByRole("button", { name: /Show what the weekly research is told/ }).click();
  const told = await p.locator('[data-testid="taste-prompt"]').innerText();
  check(/Roasters: Good Roasters/.test(told) && /Origins: Sumatra/.test(told) && /Tasting notes: Strawberry jam/.test(told) && /Peaberries/.test(told), "the research is told about the tags that are on");
  // Reset preferences: cancel keeps them; OK puts every section back to the built-in tags, all off
  p.once("dialog", (d) => d.dismiss());
  await p.getByTestId("reset-prefs").click();
  await p.waitForTimeout(300);
  check((await (await fetch(`${BASE}/api/setup`)).json()).settings.prefs.roasters.prefer.length === 1, "cancelling Reset preferences keeps them");
  let resetMsg = "";
  p.once("dialog", (d) => { resetMsg = d.message(); d.accept(); });
  await p.getByTestId("reset-prefs").click();
  await p.locator('[data-testid="pref-roasters-prefer"] .ptag').first().waitFor({ state: "detached" });
  const rp = (await (await fetch(`${BASE}/api/setup`)).json()).settings.prefs;
  check(/Reset your Discover preferences/.test(resetMsg) && rp.roasters.prefer.length === 0 && Object.values(rp).every((x) => Object.values(x).every((l) => l.every((t) => !t.on)))
    && rp.origins.exclude.some((t) => t.id === "blends"), "Reset preferences (after asking): built-in tags back, all off, your own removed");

  // More → Insights: the numbers agree with the data; period, table view and keyboard tooltip work.
  await p.goto(`${BASE}/#/more`);
  await p.getByRole("link", { name: /^Insights/ }).click();
  await p.getByTestId("insights").waitFor();
  const allBrews = await (await fetch(`${BASE}/api/brews`)).json();
  const since = (days) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + 1 - days); return allBrews.filter((b) => new Date(b.brewedAt) >= d); };
  await p.getByRole("button", { name: "30 days" }).click();
  const b30 = since(30);
  check((await p.getByTestId("hero-brews").innerText()) === String(b30.length), `hero shows ${b30.length} brews in 30 days`);
  const g30 = Math.round(b30.reduce((a, b) => a + (b.doseG ?? 0), 0));
  check((await p.getByTestId("kpi-grams").innerText()).includes(`${g30} g`), `coffee used: ${g30} g`);
  await p.getByRole("button", { name: "All time" }).click();
  check((await p.getByTestId("hero-brews").innerText()) === String(allBrews.length), "all time counts every brew");
  const tl = p.getByTestId("chart-timeline");
  // Day / week / month sits with the period (it changes every "per …" chart), not on one card.
  await p.getByTestId("insights-unit").getByRole("button", { name: "Week" }).click();
  check(/Brews per week/.test(await tl.innerText()) && /per week/.test(await p.getByTestId("chart-cost").innerText()), "Group by: Week changes every per-period chart");
  check(await tl.getByRole("group", { name: "Group by" }).count() === 0, "the timeline card has no grouping toggle of its own");
  await tl.getByRole("button", { name: "Table" }).click();
  const tableTotal = (await tl.locator("tbody tr td:nth-child(2)").allInnerTexts()).reduce((a, t) => a + Number(t), 0);
  check(tableTotal === allBrews.length, `the table view adds up (${tableTotal})`);
  await tl.getByRole("button", { name: "Chart" }).click();
  await tl.locator("rect.hit").last().focus();
  check(/brew/.test(await tl.locator(".tip").innerText()), "keyboard focus on a column shows its tooltip");
  // What you brew with lives on Insights' Setup tab.
  const tab = (name) => p.getByTestId("insights-tabs").getByRole("link", { name, exact: true }).click();
  await tab("Setup");
  const brewers = p.getByTestId("chart-brewers");
  check(/Hario V60 02/.test(await brewers.innerText()), "brews per brewer lists the V60");
  // Gear by coffee used: grams per grinder add up to the brews that recorded a grinder
  await p.getByRole("group", { name: "What you brew with by" }).getByRole("button", { name: "Coffee brewed" }).click();
  const gr = p.getByTestId("chart-grinders");
  await gr.getByRole("button", { name: "Table" }).click();
  const gSum = (await gr.locator("tbody tr td:nth-child(2)").allInnerTexts()).reduce((a, t) => a + Number(t.replace(/[^\d.]/g, "")), 0);
  const want = Math.round(allBrews.filter((b) => b.grinderName).reduce((a, b) => a + (b.doseG ?? 0), 0));
  check(Math.abs(gSum - want) <= 1 && /Coffee \(g\)/.test(await gr.locator("thead").innerText()), `coffee used per grinder adds up (${gSum} g of ${want} g)`);
  await gr.getByRole("button", { name: "Chart" }).click();
  await p.getByRole("group", { name: "What you brew with by" }).getByRole("button", { name: "Brews" }).click();
  await tab("Overview");
  await p.locator(".heatmap > .hm-cell").first().waitFor();
  const hm = await p.evaluate(() => {
    const cells = [...document.querySelectorAll(".heatmap > .hm-cell")].map((c) => c.getBoundingClientRect());
    const head = Math.max(...[...document.querySelectorAll(".hm-col")].map((c) => c.getBoundingClientRect().bottom));
    let overlaps = 0;
    for (let i = 0; i < cells.length; i++) for (let j = i + 1; j < cells.length; j++) { const a = cells[i], c = cells[j]; if (a.left < c.right - 0.5 && c.left < a.right - 0.5 && a.top < c.bottom - 0.5 && c.top < a.bottom - 0.5) overlaps++; }
    return { n: cells.length, overlaps, belowHead: cells.every((c) => c.top >= head - 0.5) };
  });
  check(hm.n === 168 && hm.overlaps === 0 && hm.belowHead, `heatmap: 168 separate cells (7 days × 24 hours), below the hour labels (${JSON.stringify(hm)})`);
  check(!(await p.locator(".insight-filters select").count()), "the top filter row holds only the period");
  // Running totals: the last value is the period total (the same as the headline tile)
  const cg = p.getByTestId("chart-cum-grams");
  await cg.getByRole("button", { name: "Table" }).click();
  const lastTotal = Number((await cg.locator("tbody tr").last().locator("td").last().innerText()).replace(/[^\d.]/g, ""));
  const allGrams = Math.round(allBrews.reduce((a, b) => a + (b.doseG ?? 0), 0));
  check(Math.round(lastTotal) === allGrams, `coffee used, running total ends at ${lastTotal} g (all brews: ${allGrams} g)`);
  await cg.getByRole("button", { name: "Chart" }).click();
  await cg.locator("svg").focus();
  await p.keyboard.press("ArrowLeft");
  check(/so far/.test(await cg.locator(".tip").innerText()), "the running total's crosshair moves with the arrow keys");
  const spentTile = await p.locator(".num-tile").filter({ hasText: "Spent on bags" }).locator(".num").innerText();
  const spentSub = await p.getByTestId("chart-cum-spend").locator(".insight-title .muted").innerText();
  check(spentTile.includes(spentSub.split("· ")[1] ?? "?") || (/—/.test(spentTile) && /\$0/.test(spentSub)), `spent on beans agrees with the headline (${spentSub.split("· ")[1]})`);
  // Your coffee by grams (the Coffee tab): each roaster's coffee adds up to the brews made from Stash bags with a roaster.
  await tab("Coffee");
  await p.selectOption('select[aria-label="Your coffee charts count"]', "grams");
  const cr = p.getByTestId("chart-coffee-roaster");
  await cr.locator(".insight-body").or(p.getByTestId("coffee-empty")).first().waitFor();
  // No coffee from a bag with a roaster in the period: nothing charted, so no table either.
  const crTable = cr.getByRole("button", { name: "Table" }), crShown = (await crTable.count()) > 0;
  if (crShown) await crTable.click();
  const crHead = crShown ? await cr.locator("thead").innerText() : "";
  const crSum = (await cr.locator("tbody tr td:nth-child(2)").allInnerTexts()).reduce((a, t) => a + Number(t.replace(/[^\d.]/g, "")), 0);
  const bagsNow = await (await fetch(`${BASE}/api/inventory`)).json();
  const roasterOf = new Map((Array.isArray(bagsNow) ? bagsNow : bagsNow.items ?? []).map((b) => [b.id, b.roaster]));
  const wantG = allBrews.filter((b) => b.inventoryId != null && roasterOf.get(b.inventoryId)).reduce((a, b) => a + (b.doseG ?? 0), 0);
  check((crShown ? /Coffee \(g\)/.test(crHead) : wantG === 0) && Math.abs(crSum - wantG) <= 4, `coffee used per roaster adds up: ${crSum} g (brews from bags with a roaster: ${wantG} g)`);
  if (crShown) await cr.getByRole("button", { name: "Chart" }).click();
  await p.selectOption('select[aria-label="Your coffee charts count"]', "stash");
  check(/Open and unopened bags/.test(await p.getByTestId("coffee-scope-hint").innerText()), "the Your coffee scope sits with its charts and says what it counts");

  // Half-star ratings: the left half of a star gives x.5.
  {
    const first = (await (await fetch(`${BASE}/api/brews`)).json())[0];
    await p.goto(`${BASE}/#/brew/log`);
    const entry = p.getByTestId(`brew-${first.id}`);
    await entry.getByRole("button", { name: "More actions for this entry" }).click();
    await entry.getByTestId("edit-brew").click();
    await p.getByRole("radio", { name: "3.5 stars" }).click();
    check((await p.locator(".stars.input .stars-val").innerText()) === "3.5", "the form shows 3.5 beside the stars");
    await p.getByRole("button", { name: "Save brew" }).click();
    await p.locator('[role="dialog"]').waitFor({ state: "detached" }).catch(() => {});
    const saved = (await (await fetch(`${BASE}/api/brews`)).json()).find((b) => b.id === first.id);
    check(saved.rating === 3.5 && (await p.locator(`[data-testid="brew-${first.id}"] .stars`).getAttribute("aria-label")) === "3.5 of 5 stars",
      `a half-star rating saves (${saved.rating}) and the card shows three and a half stars`);
  }
  // Brew log: the filter button in the search bar; picks narrow the list, chips undo them.
  const extra = await (await fetch(`${BASE}/api/brews`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ recipeName: "E2E Filter Brew", grinderName: "E2E Grinder", brewerName: "E2E Brewer", coffee: "E2E Coffee", doseG: 12, waterG: 200, rating: 2, brewedAt: new Date().toISOString() }) })).json();
  await p.goto(`${BASE}/#/brew/log`);
  await reload(); // the extra brew came in through the API
  await p.locator("ul.log > li").nth(1).waitFor();
  const logCount = () => p.locator("ul.log > li").count();
  const logBefore = await logCount();
  await p.getByRole("button", { name: /^Filters/ }).click();
  // The first facet the sheet shows (one with a single value is left out: it couldn't narrow anything).
  const facet = p.locator('[data-testid^="facet-"]').first();
  const facetName = await facet.locator("h3").innerText();
  const gChip = facet.locator("button.chip").first();
  const gLabel = await gChip.getAttribute("aria-label"); // "<value>, N brews"
  const [gName, gN] = [gLabel.replace(/, \d+ brews?$/, ""), Number(/(\d+) brews?$/.exec(gLabel)[1])];
  await gChip.click();
  const showText = await p.getByTestId("filter-show").innerText();
  await p.getByTestId("filter-show").click();
  check(await logCount() === gN && showText === `Show ${gN} brew${gN === 1 ? "" : "s"}` && gN < logBefore,
    `filter by ${facetName} ${gName}: ${gN} of ${logBefore} brews shown, as the sheet said`);
  check(/Filters \(1 on\)/.test(await p.getByRole("button", { name: /^Filters/ }).getAttribute("aria-label")), "the filter button shows how many are on");
  await p.getByLabel("Search brews").fill("zzzz-nothing");
  check(await p.getByTestId("no-matches").isVisible(), "search and filters combine; nothing matching says so");
  await p.getByLabel("Search brews").fill("");
  await p.getByRole("button", { name: `Remove filter ${facetName}: ${gName}` }).click();
  check(await logCount() === logBefore && !(await p.getByTestId("active-filters").count()), "removing the chip shows every brew again");
  await fetch(`${BASE}/api/brews/${extra.id}`, { method: "DELETE" });

  // Bag photos: take / choose / paste (no camera-only), converted to JPEG on the device.
  await p.goto(`${BASE}/#/brew/stash`);
  await p.getByRole("button", { name: "Add a bag" }).click().then(() => p.getByTestId("add-new").click());
  await p.getByTestId("bag-import").click();
  const picker = p.locator('[data-testid="bf-photo-picker"]');
  for (const b of ["Take photo", "Choose photo or file", "Paste image"]) check(await picker.getByRole("button", { name: b }).isVisible(), `photo option: ${b}`);
  check((await p.locator("#bf-photo-choose").getAttribute("capture")) === null, "Choose doesn't force the camera");
  const png = await p.evaluate(() => {
    const c = document.createElement("canvas"); c.width = 900; c.height = 600;
    const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, 900, 600); g.fillStyle = "#000"; g.font = "64px sans-serif"; g.fillText("TEST ROASTERS", 80, 300);
    return c.toDataURL("image/png").split(",")[1];
  });
  const uploads = [];
  p.on("request", (r) => { if (r.url().includes("/api/import/photo")) uploads.push(r.headers()["content-type"] ?? ""); });
  await p.setInputFiles("#bf-photo-choose", { name: "screenshot.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await p.locator('[data-testid="import-result"]').waitFor({ timeout: 90000 });
  check(uploads.length === 1, "a chosen image is uploaded and read");
  await p.locator("img.bag-photo").waitFor({ state: "visible" });
  check(await p.locator("img.bag-photo").isVisible(), "the photo is attached to the bag");
  check((await p.locator("img.bag-photo").getAttribute("src")).endsWith(".jpg"), "converted to JPEG on the device");
  check(!(await p.locator('[data-testid="lookup-online"]').count()), "no “look it up online” without a search-capable AI provider");
  // Paste (⌘V): an image on the clipboard goes through the same path.
  await p.getByRole("button", { name: "Remove photo" }).click();
  await p.evaluate((b64) => {
    const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], "pasted.png", { type: "image/png" }));
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true }));
  }, png);
  await p.locator("img.bag-photo").waitFor({ timeout: 90000 });
  check(uploads.length === 2, "pasting an image (⌘V) reads it too");
  await p.getByRole("button", { name: "Back" }).last().click();

  // Duplicate a bag (bought more than one): coffee details copied, a new unopened bag.
  const orig = await (await fetch(`${BASE}/api/inventory`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Twin Peaks", roaster: "Sample Roasters", origin: "Kenya", processMethod: "Washed", roastDate: "2026-11-01",
      purchaseDate: "2026-11-05", openedDate: "2026-11-06", amountG: 250, price: 19, rating: 4, notes: "Two bags bought", source: "manual" }) })).json();
  await p.goto(`${BASE}/#/brew/stash`);
  await reload(); // the bag was created through the API — load it
  await p.locator(`[data-testid="bag-${orig.id}"] .menu .icon-btn`).click();
  await p.getByRole("menuitem", { name: "Duplicate" }).click();
  await p.locator('[data-testid="bag-copy-note"]').waitFor();
  check(await p.getByRole("heading", { name: "Add another bag" }).isVisible(), "Duplicate opens “Add another bag”");
  const val = (id) => p.inputValue(id);
  check((await val("#bf-name")) === "Twin Peaks" && (await val("#bf-roaster")) === "Sample Roasters" && (await val("#bf-origin")) === "Kenya", "coffee details copied");
  check((await val("#bf-roastDate")) === "2026-11-01" && (await val("#bf-purchaseDate")) === "2026-11-05", "dates copied");
  check((await val("#bf-openedDate")) === "" && (await val("#bf-finishedDate")) === "", "opened/finished start empty (a new bag)");
  check(!(await p.locator('[data-testid="bf-photo-picker"]').count()), "no import section on a copy");
  await p.fill("#bf-roastDate", "2026-11-03");
  await p.getByRole("button", { name: "Save bag" }).click();
  await p.locator('[data-testid="bag-copy-note"]').waitFor({ state: "detached" });
  const twins = (await (await fetch(`${BASE}/api/inventory`)).json()).filter((b) => b.name === "Twin Peaks");
  const copy = twins.find((b) => b.id !== orig.id);
  check(twins.length === 2, "two bags of the same coffee in the Stash");
  check(copy && copy.status === "unopened" && copy.rating == null && copy.amountG === 250 && copy.price === 19 && copy.roastDate === "2026-11-03", "the copy: unopened, unrated, same size/price, edited roast date");
  const o2 = twins.find((b) => b.id === orig.id);
  check(o2.status === "open" && o2.rating === 4 && o2.roastDate === "2026-11-01", "the original is unchanged");
} catch (e) {
  check(false, `crashed: ${e.message}`);
  await p.screenshot({ path: "onboarding-fail.png" }).catch(() => {});
}
console.log(`\nPage errors: ${errors.length ? errors.join(" | ") : "none"}`);
console.log(`${pass}/${pass + fail} onboarding checks passed`);
await browser.close();
process.exit(fail ? 1 : 0);
