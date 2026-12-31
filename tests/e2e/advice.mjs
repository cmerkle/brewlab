// Brew improvement suggestions ("For next time"), end to end on demo data (sign-in off), without AI:
// tag a brew, get the rules-of-thumb suggestion after saving, see it in Brew setup next time, apply
// it, and keep the change in the recipe when the next brew rates higher. Turns the setting off again.
//   BASE=http://localhost:3110 node advice.mjs
import { chromium, devices } from "playwright";
// The grind field shows an Ode's thirds as fractions ("7⅓").
const grindOf = async (p, id = "#sd-grind") => { const t = await p.locator(id).inputValue(), f = { "⅓": 1 / 3, "⅔": 2 / 3 }[t.at(-1)]; return t === "" ? NaN : f ? Number(t.slice(0, -1)) + f : Number(t); };
const grindUntil = async (p, ok) => { for (let i = 0; i < 80; i++) { if (ok(await grindOf(p))) return true; await p.waitForTimeout(100); } return false; };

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
  await p.goto(`${BASE}/#/more/settings/brewing-advice`);
  const card = p.locator('[data-testid="brew-advice-settings"]');
  await card.getByRole("switch", { name: "Brew improvement suggestions" }).check();
  await card.getByRole("group", { name: "Use AI for suggestions" }).getByRole("button", { name: "Rules of thumb only" }).click();
  await p.waitForFunction(async () => (await (await fetch("/api/setup")).json()).settings.brewAdvice.useAi === false);
  check(true, "turned on in Settings → Brewing (rules of thumb only)");

  const recipe = (await api("GET", "/api/recipes")).find((r) => r.id === 1002);
  await p.goto(`${BASE}/#/more/settings/brewing-adjust`);
  await p.getByTestId("dose-nudge-settings").waitFor();
  check(await p.getByRole("heading", { name: "For next time grind", exact: true }).count() === 0, "there is no fixed grind amount for advice");

  const samplePhoto = { name: "cup.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNIMlMFAAG7AL48G7J8AAAAAElFTkSuQmCC", "base64") };
  const brew = async (stars, taste, proc, photo = false) => {
    await p.getByRole("button", { name: "Ready to brew" }).click();
    await p.getByRole("button", { name: "Start timer" }).click();
    await p.waitForTimeout(1200);
    await p.getByRole("button", { name: "Finish" }).click();
    await p.getByRole("radio", { name: `${stars} stars`, exact: true }).click();
    for (const t of taste) { await p.fill("#lg-taste", t); await p.press("#lg-taste", "Enter"); }
    for (const t of proc) { await p.fill("#lg-process", t); await p.press("#lg-process", "Enter"); }
    if (photo) {
      await p.locator("#lg-photos-choose").setInputFiles(samplePhoto);
      await p.getByTestId("brew-photo-fields").getByRole("img", { name: "Brew photo 1", exact: true }).waitFor();
    }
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
  await brew(3, ["sour"], ["fast drawdown"], true);
  const adv = p.locator('[data-testid="advice-card"]');
  await adv.waitFor();
  const text = await adv.innerText();
  check(/Fast flow/.test(text) && /Grind finer/.test(text) && !/hotter water/.test(text), "after saving: For next time says grind finer");
  check(/rule of thumb/.test(text), "labelled as a rule of thumb");
  const logged = (await api("GET", "/api/brews"))[0];
  check(JSON.stringify([logged.tasteTags, logged.processTags]) === JSON.stringify([["sour"], ["fast drawdown"]]), "the brew keeps how it tasted and went");
  check(logged.photos?.length === 1, "the timer saves a cup photo with the brew");
  check(logged.timeline?.steps?.length > 0 && logged.timeline.finishSec != null, "and the timer's step timing");
  await p.getByTestId("advice-done").click();

  // Brew setup offers it; Apply fills the fields.
  await openRecipe();
  const banner = p.locator('[data-testid="next-time"]');
  await banner.waitFor();
  check(/Last time's suggestion/.test(await banner.innerText()), "Brew setup shows last time's suggestion");
  const preview = p.getByTestId("trial-preview");
  check((await preview.innerText()).includes("Temperature:"), "the preview shows that the temperature will change");
  const originalTemp = await p.locator("#sd-temp").inputValue();
  await p.getByTestId("next-time-apply").click();
  await p.getByRole("button", { name: "Undo trial" }).click();
  await p.waitForFunction((expected) => document.querySelector("#sd-temp")?.value === expected, originalTemp);
  check(await p.locator("#sd-temp").inputValue() === originalTemp, "Undo restores the pre-trial temperature");
  await p.getByTestId("next-time-apply").click();
  await p.waitForFunction((expected) => Number(document.querySelector("#sd-temp")?.value) === expected, 91);
  const tempField = Number(await p.locator("#sd-temp").inputValue());
  check(tempField === 91 && await grindOf(p) < logged.grindSetting,
    "Apply changes the grind and keeps the actual brew temperature");
  await brew(4.5, ["sweet"], []);
  const follow = p.locator('[data-testid="follow-up"]');
  await follow.waitFor();
  check(/3★ → 4.5★/.test(await follow.innerText()), "a better brew offers to keep the change");
  const edits = await follow.getByTestId("follow-up-edits").innerText();
  check(/^Grind:/m.test(edits) && !/temperature/i.test(edits), `Save to recipe lists only the tested grind change (${edits.replace(/\n/g, "; ")})`);
  await p.getByTestId("follow-up-save").click();
  let saved = null;
  for (let i = 0; i < 20 && !(saved?.grindSetting < recipe.grindSetting); i++) { await p.waitForTimeout(250); saved = (await api("GET", "/api/recipes")).find((r) => r.id === 1002); }
  check(saved.tempC === recipe.tempC && saved.grindSetting < recipe.grindSetting && JSON.stringify(saved.steps) === JSON.stringify(recipe.steps)
    && saved.inventoryId === recipe.inventoryId && saved.doseG === recipe.doseG,
    `Save to recipe moves only the grind (${recipe.grindSetting} → ${saved.grindSetting}); temperature, steps, dose and coffee stay as they were`);
  await p.getByTestId("advice-done").click();

  // On the brew's Details page.
  await p.goto(`${BASE}/#/brew/log`);
  await p.locator(`[data-testid="brew-${logged.id}"]`).getByTestId("brew-details-open").click();
  await p.locator('[data-testid^="brew-page-"] [data-testid="advice-card"]').first().waitFor();
  await p.getByTestId("brew-photos").getByRole("button", { name: "Open brew photo 1" }).click();
  await p.getByTestId("brew-photo-large").waitFor();
  await p.getByTestId("brew-photo-large").evaluate((img) => img.decode());
  check(true, "the cup photo opens on the brew page");
  await p.getByRole("button", { name: "Back", exact: true }).last().click();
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
  if (!await grindUntil(p, (n) => n < base.grindSetting)) throw new Error("the grind did not move finer");
  await p.fill("#sd-grind", String(base.grindSetting));
  await brew(4.5, [], []);
  // Saved and closed (its history entry too), or the next recipe opened would close with it.
  await p.getByRole("heading", { name: "Save to Brew Log" }).waitFor({ state: "detached" });
  await p.waitForFunction(() => !document.querySelector("[role=dialog]") && !history.state?.brewlabDialogDepth);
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

  // Re-brew uses the recorded grind despite automatic roast adjustment for a different recipe roast.
  const setup = (await api("GET", "/api/setup")).settings;
  const bag = await api("POST", "/api/inventory", { name: "Roast Replay Fixture", roastLevel: "medium", amountG: 250, tastingNotes: ["Blueberry", "Vanilla"] });
  await api("PUT", "/api/settings", { roastNudge: { ...setup.roastNudge, enabled: true } });
  await api("PUT", "/api/recipes/1002", { ...recipe, roastLevel: "medium-light" });
  const past = await api("POST", "/api/brews", { recipeId: recipe.id, inventoryId: bag.id, method: "pourover",
    doseG: 20, waterG: 300, tempC: 91, grinderId: recipe.grinderId, grindSetting: 6, rating: 4 });
  await p.goto(`${BASE}/#/brew/log`);
  await p.reload();
  await p.getByTestId(`brew-${past.id}`).getByRole("button", { name: "Re-brew", exact: true }).click();
  check(await grindOf(p) === 6, "Re-brew keeps the recorded grind when the recipe roast differs");
  await p.getByRole("button", { name: "Back", exact: true }).last().click();
  await api("PUT", "/api/settings", { roastNudge: setup.roastNudge });

  // A manual entry can attach several photos and remove an individual photo in Edit brew.
  await p.getByRole("button", { name: "Add to your log" }).click(); await p.getByTestId("add-new").click();
  await p.locator("#bl-bag").selectOption(String(bag.id));
  await p.getByTestId("scale-acidity").getByRole("button").nth(3).click();
  await p.getByTestId("scale-body").getByRole("button").nth(1).click();
  const note = (name) => p.getByTestId("roaster-note-fields").getByRole("group", { name: new RegExp(`^${name}:`) });
  await note("Blueberry").getByRole("button", { name: "1/5 · Not detected" }).click();
  const vanilla = note("Vanilla").getByRole("button", { name: "5/5 · Dominant" });
  await vanilla.click();
  await vanilla.click();
  check(await vanilla.getAttribute("aria-pressed") === "false", "tapping a selected roaster note score clears it");
  await vanilla.click();
  await p.fill("#bl-dose", "18");
  await p.fill("#bl-water", "36");
  await p.locator("#bl-photos-choose").setInputFiles(samplePhoto);
  await p.getByTestId("brew-photo-fields").getByRole("img", { name: "Brew photo 1", exact: true }).waitFor();
  await p.locator("#bl-photos-choose").setInputFiles(samplePhoto);
  await p.getByTestId("brew-photo-fields").getByRole("img", { name: "Brew photo 2", exact: true }).waitFor();
  await p.getByRole("button", { name: "Save brew" }).click();
  await p.getByRole("heading", { name: "Log a brew" }).waitFor({ state: "detached" });
  const manual = (await api("GET", "/api/brews"))[0];
  check(manual.roasterNoteScore === 3 && manual.roasterNoteScores?.length === 2, "a manual brew saves both roaster note scores");
  check(manual.photos?.length === 2, "a manual log entry keeps both photos");
  const entry = p.getByTestId(`brew-${manual.id}`);
  await entry.getByRole("button", { name: /More actions/ }).click();
  await entry.getByTestId("edit-brew").dispatchEvent("click");
  await p.getByRole("button", { name: "Remove photo 1", exact: true }).click();
  await p.getByRole("button", { name: "Save brew" }).click();
  await p.waitForFunction(async (id) => (await (await fetch("/api/brews")).json()).find((b) => b.id === id)?.photos?.length === 1, manual.id);
  check(true, "editing a brew can remove an individual photo");
  await p.getByRole("button", { name: "Close", exact: true }).click();
  await p.goto(`${BASE}/#/brew/log/brew-${manual.id}`);
  const partialRadar = p.getByTestId("flavour-radar");
  await partialRadar.waitFor();
  check(await partialRadar.locator(".radar-point").count() === 3 && await partialRadar.locator(".radar-profile").count() === 1
    && await partialRadar.locator(".radar-segment").count() === 0,
  "three rated flavour axes form one connected radar shape");
  await api("PUT", `/api/brews/${manual.id}`, { sliders: { acidity: 4, body: 2 }, roasterNoteScores: [] });
  await p.reload();
  await p.getByTestId("flavour-radar").waitFor({ state: "detached" });
  check(await p.getByTestId("flavour-radar").count() === 0, "the radar is hidden when fewer than three scales are rated");
  await api("PUT", `/api/brews/${manual.id}`, { roasterNoteScores: manual.roasterNoteScores });

  // Put things back.
  await api("PUT", `/api/recipes/1002`, recipe);
  await api("PUT", "/api/settings", { brewAdvice: before });
  await openRecipe();
  await p.locator("#sd-bag").selectOption(String(bag.id));
  await p.getByRole("button", { name: "Ready to brew" }).click();
  await p.getByRole("button", { name: "Start timer" }).click();
  await p.getByRole("button", { name: "Finish" }).click();
  await note("Vanilla").getByRole("button", { name: "5/5 · Dominant" }).click();
  await note("Blueberry").getByRole("button", { name: "4/5 · Clear" }).click();
  await p.getByTestId("scale-aroma").getByRole("button", { name: "leaning pronounced", exact: true }).click();
  for (const [axis, score] of [["acidity", 5], ["body", 2], ["sweetness", 4], ["clarity", 3], ["extraction", 4], ["strength", 5]]) {
    await p.getByTestId(`scale-${axis}`).getByRole("button").nth(score - 1).click();
  }
  await p.getByRole("button", { name: "Save brew" }).click();
  await p.getByRole("button", { name: "Save brew" }).waitFor({ state: "detached" });
  const timed = (await api("GET", "/api/brews"))[0];
  check(timed.roasterNoteScore === 4.5 && timed.roasterNoteScores?.length === 2, "the timer saves both roaster note scores and their average");
  check(timed.sliders.aroma === 4 && manual.sliders.aroma == null, "aroma saves as an optional scale");
  await p.goto(`${BASE}/#/brew/log/brew-${timed.id}`);
  const savedNote = p.getByTestId("roaster-note-results").getByRole("listitem").filter({ hasText: "Vanilla: 5 of 5, Dominant" });
  await savedNote.waitFor();
  const cup = p.getByTestId("brew-page-cup");
  const headings = cup.getByRole("heading", { level: 4 });
  check((await headings.allTextContents()).join(" / ") === "Tasting scales / Roaster’s tasting notes"
    && await headings.evaluateAll((items) => items.every((item) => getComputedStyle(item).textAlign === "start")),
    "tasting scales and roaster notes have matching left-aligned group headings");
  const aroma = p.getByTestId("brew-sliders").getByRole("listitem").filter({ hasText: "Aroma intensity: leaning pronounced" });
  check(await aroma.getByText("Aroma intensity", { exact: true }).isVisible()
    && await aroma.locator(".dots i:nth-child(4).on").count() === 1, "the saved five-dot aroma scale has a visible name");
  const radar = p.getByRole("img", { name: /Flavor profile\. Acidity: 5 of 5/ });
  check(await radar.locator(".radar-profile").count() === 1 && await radar.locator(".radar-point").count() === 8,
    "the brew page shows all eight scored axes in the flavour radar");
  const profile = await radar.locator("title").textContent() ?? "";
  check(/Roaster notes tasted: 4\.5 of 5\. Extraction balance: 3 of 5\. Strength: 5 of 5/.test(profile),
    "the radar uses the note average, maps a bit bitter to 3/5 balance, and keeps the strength score");
  check(profile.includes("Aroma intensity: 4 of 5"), "the radar includes the aroma score");
  check(await savedNote.locator(".dots i").count() === 5 && await savedNote.locator(".dots i:nth-child(5).on").count() === 1,
    "the brew page marks the saved roaster note intensity on the five-dot scale");
  const viewport = p.viewportSize();
  await p.setViewportSize({ width: 313, height: viewport.height });
  check(await savedNote.locator(".slider-low").textContent() === "None"
    && await savedNote.evaluate((row) => row.scrollWidth <= row.clientWidth), "the saved note scale uses a short endpoint and fits a narrow screen");
  const scales = p.getByTestId("brew-sliders");
  function centeredScale(row) {
    if (row.scrollWidth > row.clientWidth) return false;
    const [title, low, dots, high] = [...row.children].filter((item) => !item.classList.contains("sr-only")).map((item) => item.getBoundingClientRect());
    const box = row.getBoundingClientRect();
    return title.bottom <= dots.top && low.right <= dots.left && dots.right <= high.left
      && Math.abs((box.left + box.right) - (dots.left + dots.right)) < 2;
  }
  check(await scales.getByRole("listitem").count() === 7 && await aroma.evaluate(centeredScale)
    && await savedNote.evaluate(centeredScale), "standard and roaster scales have titles and endpoints around centered dots on a narrow screen");
  const narrowTrackWidth = await aroma.locator(".dots").evaluate((dots) => dots.offsetWidth);
  check(await aroma.evaluate((row) => getComputedStyle(row.querySelector(".dots"), "::before").borderTopWidth === "1px"
    && getComputedStyle(row.querySelector(".dots i"), "::after").width === "8px"
    && getComputedStyle(row.querySelector(".dots i.on"), "::after").width === "12px"),
    "a line connects the dots and the selected dot is larger");
  const overflowingLabels = await radar.evaluate((chart) => {
    const { left, right } = chart.getBoundingClientRect();
    const { x: minX, y: minY, width, height } = chart.viewBox.baseVal;
    const outsideChart = [...chart.querySelectorAll("text")].flatMap((label) => {
      const { x, y, width: labelWidth, height: labelHeight } = label.getBBox();
      return x >= minX && y >= minY && x + labelWidth <= minX + width && y + labelHeight <= minY + height
        ? [] : [`${label.textContent} (${x}, ${y}, ${labelWidth}, ${labelHeight})`];
    });
    return left >= 0 && right <= window.innerWidth ? outsideChart : [...outsideChart, "chart exceeds the viewport"];
  });
  check(!overflowingLabels.length, `the radar and its labels fit a narrow screen${overflowingLabels.length ? `: ${overflowingLabels.join(", ")}` : ""}`);
  await p.setViewportSize({ width: 375, height: viewport.height });
  const phoneTrackWidth = await aroma.locator(".dots").evaluate((dots) => dots.offsetWidth);
  check(await aroma.evaluate(centeredScale) && phoneTrackWidth > 120 && phoneTrackWidth > narrowTrackWidth,
    "the centered track widens when the phone has room for its endpoints");
  await p.setViewportSize({ width: 1024, height: 626 });
  check(await p.getByTestId("brew-page-cup").evaluate((card) => {
    const chart = card.querySelector(".flavour-radar").getBoundingClientRect();
    const scales = card.querySelector(".cup-scales").getBoundingClientRect();
    return chart.right < scales.left && chart.width > 320 && Math.abs(chart.top - scales.top) < 2;
  }), "the larger radar sits to the left of the scales on a wide screen");
  check(await scales.getByRole("listitem").filter({ hasText: /^Sour or bitter:/ }).evaluate(centeredScale), "the dots stay centered on a wide screen");
  check(await aroma.locator(".dots").evaluate((dots) => dots.offsetWidth) > 200, "tasting tracks expand to fill the wider column");
  await p.setViewportSize(viewport);
  await p.goto(`${BASE}/#/brew/insights/taste`);
  const rollup = await p.getByTestId("taste-roaster-notes").innerText();
  check(/3\.8\s*\/5/.test(rollup) && /2 cups/.test(rollup) && !/Blueberry|Vanilla/.test(rollup), "Insights shows a single average across scored cups");
  const aromaDist = p.getByTestId("taste-dist-chart").filter({ hasText: "Aroma intensity" });
  check(await aromaDist.getByRole("button", { name: /4, Leaning pronounced: 1 cup/i }).count() === 1, "Insights includes the aroma scale and counts only scored cups");
  for (const selector of ["taste-compass-x", "taste-compass-y", "taste-break-scale"]) {
    const label = await p.getByTestId(selector).locator("option[value=aroma]").textContent();
    check(label === "Aroma intensity", `the aroma option is named in ${selector}`);
  }
  await p.goto(`${BASE}/#/brew/insights/brewing`);
  check(await p.getByTestId("taste-outcome").locator("option[value=aroma]").textContent() === "Aroma intensity", "Brewing names the aroma outcome");

  const trialBase = { inventoryId: bag.id, method: "pourover", doseG: 18, waterG: 300, tempC: 92, grinderId: recipe.grinderId, grindSetting: 6 };
  const trialStart = await api("POST", "/api/brews", { ...trialBase, rating: 3, tasteTags: ["sour"] });
  const trialAdvice = await api("POST", `/api/brews/${trialStart.id}/suggestion`, {});
  const change = trialAdvice.advice.changes.find((c) => c.kind === "grind");
  const trialCup = await api("POST", "/api/brews", { ...trialBase, grindSetting: change.to, rating: 4.5, suggestionFrom: trialStart.id });
  await api("PUT", `/api/brews/${trialStart.id}/suggestion`, { status: "kept" });
  await p.goto(`${BASE}/#/brew/stash/bag-${bag.id}`);
  await p.reload();
  await p.getByTestId("dial-tab-compare").click();
  await p.getByTestId("dial-trial-pick").selectOption(String(trialCup.id));
  const compared = await p.getByTestId("dial-compare-table").innerText();
  check(compared.includes("Trial brew") && compared.includes("Before trial") && compared.includes("4.5★"),
    "the coffee page can revisit a saved trial and compare it with the original brew");
} catch (e) {
  check(false, `${e.message.split("\n")[0]} ${/advice\.mjs:\d+/.exec(e.stack)?.[0] ?? ""}`);
  await p.screenshot({ path: "advice-fail.png" }).catch(() => {});
}
check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
console.log(`\n${pass} passed, ${fail} failed`);
await browser.close();
process.exit(fail ? 1 : 0);
