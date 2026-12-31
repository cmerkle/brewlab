// Sync with a Fellow Aiden, on a disposable install with demo data whose server was started with FELLOW_API_URL pointing at the stand-in this
// script runs (never the real one): Drops and Fellow's own become recipes to log, and changes go both ways. SHOTS=<dir> keeps pictures.
import assert from "node:assert/strict";
import { chromium, webkit, devices } from "playwright";
import { startFellowStub } from "../fixtures/fellow-stub.mjs";
import { checkSpacing } from "./spacing.mjs";

const base = process.env.BASE ?? "http://127.0.0.1:3175";
const stub = await startFellowStub({ port: Number(process.env.FELLOW_STUB_PORT ?? 3196) });
const program = { profileType: 0, title: "Morning Cup", ratio: 16, bloomEnabled: true, bloomRatio: 3, bloomDuration: 45, bloomTemperature: 94,
  ssPulsesEnabled: true, ssPulsesNumber: 2, ssPulsesInterval: 30, ssPulseTemperatures: [94, 94], batchPulsesEnabled: true, batchPulsesNumber: 2, batchPulsesInterval: 30, batchPulseTemperatures: [94, 94] };
stub.state.machine = [
  { ...program, id: "d1", folder: "drops", title: "Lantern Roasters, Hillside", ratio: 17, ssPulsesNumber: 3, ssPulsesInterval: 2, ssPulseTemperatures: [96, 95, 94] },
  { ...program, id: "d2", folder: "drops", title: "Old Harbor Coffee, Juniper Street", ratio: 16.5 },
  { ...program, id: "plocal1", folder: "Fellow", isDefaultProfile: true, title: "Light Roast", ratio: 17, batchPulsesNumber: 1, batchPulsesInterval: null, batchPulseTemperatures: [99] },
  { id: "plocal4", folder: "Fellow", isDefaultProfile: true, profileType: 1, title: "Cold Brew", ratio: 14, duration: 1.5 },
  { ...program, id: "plocal9", folder: "Fellow", isDefaultProfile: true, title: "Odd One", ratio: 9 },
];
stub.state.profiles.set("p70", program);
const request = async (method, path, body) => {
  const r = await fetch(`${base}/api/${path}`, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  assert.ok(r.ok, `${method} ${path}: ${r.status}`);
  return r.json();
};
const browser = await (process.env.BROWSER === "webkit" ? webkit : chromium).launch();
const page = await (await browser.newContext({ ...devices["iPhone 13"] })).newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
let passed = 0;
const ok = (cond, what) => { assert.ok(cond, what); passed++; console.log(`✓ ${what}`); };
const shot = async (name) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };
const recipes = async () => page.goto(`${base}/#/brew/recipes`).then(() => page.reload());
const openSync = async () => { await recipes(); await page.getByRole("button", { name: "New recipe" }).first().click(); await page.getByTestId("add-aiden-sync").click(); await page.getByTestId("aiden-sync").waitFor(); };
const brew = async (id) => { await recipes(); const card = page.getByTestId(`recipe-${id}`); await card.getByTestId("recipe-brew").click(); await page.getByTestId("aiden-setup").waitFor(); };
/** Another bloom time, set in the recipe editor. */
const bloom = async (id, time) => {
  await recipes();
  const card = page.getByTestId(`recipe-${id}`);
  await card.getByTestId("recipe-toggle").click();
  await card.getByRole("button", { name: "Edit", exact: true }).click();
  await page.fill("#ap-bdur", time);
  await page.locator("#ap-bdur").blur();
  await page.getByRole("button", { name: "Save recipe" }).click();
  await page.locator("#re-name").waitFor({ state: "detached" });
};
try {
  await request("POST", "gear/from-catalog", { catalogId: "fellow-aiden" });
  await request("POST", "inventory", { name: "Hillside", roaster: "Lantern Roasters", amountG: 250 });
  await openSync();
  await page.fill("#as-email", "pat@example.com");
  await page.fill("#as-password", "correct horse");
  await page.getByRole("button", { name: "Connect" }).click();
  await page.getByTestId("aiden-group-drops").waitFor();
  ok(await page.getByTestId("aiden-group-yours").getByRole("checkbox").count() === 1 && await page.getByTestId("aiden-group-drops").getByRole("checkbox").count() === 2 && await page.getByTestId("aiden-group-fellow").getByRole("checkbox").count() === 3, "after connecting: yours, the Drops and Fellow's own");
  ok(await page.getByLabel(/Odd One/).isDisabled(), "one Brewlab can't take can't be picked, and says why");
  await shot("1-list");
  await page.getByLabel(/Hillside/).first().check();
  await page.getByLabel(/Light Roast/).check();
  await page.getByLabel(/Cold Brew/).check();
  const link = page.getByTestId("aiden-sync-bags").getByRole("switch");
  ok(await link.count() === 1 && !(await link.isChecked()), "a coffee in the Stash is offered, off");
  await link.click();
  // A phone folding reloads the page: the sheet comes back with what was picked.
  await page.reload();
  await page.getByTestId("aiden-group-drops").waitFor();
  ok(await page.getByLabel(/Light Roast/).isChecked() && await link.isChecked() && /Add 3 recipes/.test(await page.getByTestId("aiden-sync-add").innerText()), "after a reload it's still open, with the same ones picked");
  await page.getByTestId("aiden-sync").getByTestId("aiden-sync-same").scrollIntoViewIfNeeded().catch(() => {});
  await checkSpacing(page, "sync with Aiden");
  await shot("2-picked");
  await page.getByTestId("aiden-sync-add").click();
  await page.getByTestId("aiden-sync").waitFor({ state: "detached" });
  const all = await request("GET", "recipes"), drop = all.find((r) => r.aidenProfile?.deviceProfileId === "d1");
  ok(drop?.coffee === "Hillside" && all.some((r) => r.name === "Cold Brew" && r.method === "coldbrew"), "added as recipes, the Drop with its coffee");

  // A Drop is brewed as it is: nothing to send.
  await brew(drop.id);
  await page.getByText(/is on Kitchen Aiden/).waitFor();
  ok(await page.getByTestId("aiden-setup-send").count() === 0 && await page.getByRole("button", { name: "Ready to brew" }).count() === 1, "Brew setup knows a Drop is on the Aiden");
  await page.getByRole("button", { name: "Ready to brew" }).click();
  await page.getByTestId("aiden-log").click();
  await page.getByRole("button", { name: /^Save/ }).last().click();
  await page.waitForFunction(async (id) => (await (await fetch("/api/brews")).json()).some((b) => b.recipeId === id), drop.id);
  ok(true, "and it's logged");

  // Tapped before the Aiden has answered: it waits for that, and goes on by itself when no answer comes.
  let answer = () => {};
  const slow = (route) => new Promise((go) => { answer = go; }).then(() => route.continue()).catch(() => {});
  await page.route("**/api/aiden/profiles", slow);
  await brew(drop.id);
  await page.getByRole("button", { name: "Ready to brew" }).click();
  await page.getByRole("button", { name: "Checking your Aiden…" }).waitFor();
  await page.getByTestId("aiden-log").waitFor({ timeout: 6000 });
  ok(true, "Ready to brew waits a moment for the Aiden, not longer");
  answer();
  await page.getByRole("button", { name: "Back" }).last().click();
  await page.getByRole("button", { name: "Back" }).last().click();
  // Fellow took the Drop away.
  const kept = stub.state.machine;
  stub.state.machine = kept.filter((x) => x.id !== "d1");
  await page.unroute("**/api/aiden/profiles", slow);
  await openSync();
  await page.getByTestId("aiden-group-drops").waitFor();
  await page.getByRole("button", { name: "Back" }).last().click();
  await page.route("**/api/aiden/profiles", slow);
  await brew(drop.id);
  await page.getByRole("button", { name: "Ready to brew" }).click();
  await page.getByRole("button", { name: "Checking your Aiden…" }).waitFor();
  answer();
  await page.getByText(/isn't on Kitchen Aiden any more/).waitFor();
  const at = await page.getByText(/isn't on Kitchen Aiden any more/).boundingBox();
  ok(await page.getByTestId("aiden-setup-send").isVisible() && at.y > 60 && at.y < page.viewportSize().height - 90, "a Drop that was taken away: Brew setup stays, and says so");
  await shot("2b-drop-gone");
  await page.unroute("**/api/aiden/profiles", slow);
  await page.getByRole("button", { name: "Back" }).last().click();
  stub.state.machine = kept;

  // Your own, added, then changed on the Aiden.
  await openSync();
  await page.getByLabel(/Morning Cup/).check();
  await page.getByTestId("aiden-sync-add").click();
  await page.getByTestId("aiden-sync").waitFor({ state: "detached" });
  const mine = (await request("GET", "recipes")).find((r) => r.aidenProfile?.deviceProfileId === "p70");
  const change = (patch) => stub.state.profiles.set("p70", { ...stub.state.profiles.get("p70"), ...patch });
  change({ ratio: 17, bloomDuration: 30 });
  await openSync();
  const card = page.getByTestId(`aiden-changed-${mine.id}`);
  ok(/Changed on your Aiden/.test(await card.innerText()) && /Ratio: 1:16 → 1:17/.test(await card.innerText()), "a change on the Aiden shows, before and after");
  ok(!/water/.test(await card.innerText()), "its water stays, so it isn't mentioned");
  await shot("3-changed");
  await card.getByTestId("aiden-take").click();
  await card.waitFor({ state: "detached" });
  ok((await request("GET", "recipes")).find((r) => r.id === mine.id).aidenProfile.profile.ratio === 17, "one tap updates the recipe");

  // Seen in Brew setup too, where it can be taken over.
  await new Promise((r) => setTimeout(r, 50));
  change({ ratio: 15 });
  await page.getByRole("button", { name: "Done" }).click();
  await openSync(); // looks again, so Brew setup doesn't use the list from a moment ago
  await page.getByRole("button", { name: "Back" }).last().click();
  await brew(mine.id);
  const keep = page.getByTestId("aiden-keep");
  await keep.waitFor();
  ok(/Changed on your Aiden/.test(await keep.innerText()) && /Ratio: 1:17 → 1:15/.test(await keep.innerText()), "Brew setup asks which one to keep as it opens");
  await checkSpacing(page, "which one to keep");
  await shot("4a-keep");
  await page.getByRole("button", { name: "Back" }).last().click();
  await keep.waitFor({ state: "detached" });
  ok((await request("GET", "recipes")).find((r) => r.id === mine.id).aidenProfile.profile.ratio === 17 && stub.state.profiles.get("p70").ratio === 15, "Back leaves both as they are");
  await page.getByTestId("aiden-setup-take").waitFor();
  await page.getByTestId("aiden-setup").scrollIntoViewIfNeeded();
  await shot("4-setup");
  ok(await page.getByTestId("aiden-setup-send").innerText() === "Update on Aiden", "Brew setup says it changed, and offers both ways");
  await page.getByTestId("aiden-setup-take").click();
  await page.getByRole("button", { name: "Ready to brew" }).waitFor();
  ok(await page.locator("#sd-ratio").inputValue() === "15", "taken over: Brew setup has the new ratio");
  await page.getByRole("button", { name: "Back" }).last().click();

  // Both changed: the send asks.
  const now = (await request("GET", "recipes")).find((r) => r.id === mine.id);
  await request("PUT", `recipes/${mine.id}/aiden`, { profile: { ...now.aidenProfile.profile, bloomDuration: 60 } });
  change({ ratio: 18 });
  await recipes();
  await page.getByTestId(`recipe-${mine.id}`).getByRole("button", { name: /^More actions/ }).click();
  await page.getByTestId("recipe-aiden").dispatchEvent("click");
  await page.getByTestId("aiden-send").click();
  await page.getByTestId("aiden-conflict").waitFor();
  await checkSpacing(page, "changed on both sides");
  await shot("5-both");
  ok(stub.state.profiles.get("p70").ratio === 18, "changed on both sides: nothing is written over before you choose");
  await page.getByTestId("aiden-keep-brewlab").click();
  await page.getByTestId("aiden-done").waitFor();
  ok(stub.state.profiles.get("p70").ratio === 15 && stub.state.profiles.get("p70").bloomDuration === 60, "Update Aiden puts Brewlab's there");

  // Opening it asks too: the editor (what else was typed stays) and a new log.
  const recipeNow = async () => (await request("GET", "recipes")).find((r) => r.id === mine.id), look = async () => { await openSync(); await page.getByRole("button", { name: "Back" }).last().click(); };
  change({ ratio: 16, bloomDuration: 40 });
  await page.getByTestId("aiden-done").click();
  await look();
  await recipes();
  await page.getByTestId(`recipe-${mine.id}`).getByTestId("recipe-toggle").click();
  await page.getByTestId(`recipe-${mine.id}`).getByRole("button", { name: "Edit", exact: true }).click();
  await keep.waitFor();
  await page.getByTestId("aiden-keep-take").click();
  await keep.waitFor({ state: "detached" });
  ok((await recipeNow()).aidenProfile.profile.bloomDuration === 40 && await page.locator("#ap-bdur").inputValue() === "0:40", "the editor asks as it opens; Update recipe fills in the Aiden's settings");
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.locator("#re-name").waitFor({ state: "detached" });
  ok(true, "and nothing is left unsaved");
  change({ ratio: 18 });
  await look();
  await page.goto(`${base}/#/brew/log`);
  await page.getByRole("button", { name: "Add to your log" }).click();
  await page.getByTestId("add-new").dispatchEvent("click");
  await page.selectOption("#bl-recipe", String(mine.id));
  await keep.waitFor();
  await page.getByTestId("aiden-keep-send").click();
  await keep.waitFor({ state: "detached" });
  ok(stub.state.profiles.get("p70").ratio === 16 && (await recipeNow()).aidenProfile.profile.ratio === 16, "a log asks too; Update Aiden puts Brewlab's there");
  page.once("dialog", (d) => d.accept()); // the log isn't saved
  await page.getByRole("button", { name: "Back" }).last().click();
  await page.locator("#bl-recipe").waitFor({ state: "detached" });
  // An app left open since an earlier build of the same version is told.
  await page.route("**/api/about", async (r) => { const x = await r.fetch(); await r.fulfill({ response: x, json: { ...(await x.json()), build: "/assets/index-newer.js" } }); });
  await page.evaluate(() => sessionStorage.setItem("brewlab.reloadedFor", "/assets/index-newer.js")); // reloaded for it once already (stale-app.mjs has that part)
  await page.reload();
  ok(/An update is available/.test(await page.getByTestId("update-bar").innerText()), "a newer build of the same version offers Reload");
  await page.unroute("**/api/about");
  await page.reload();
  await page.getByTestId("update-bar").waitFor({ state: "detached" });

  // One of Fellow's stays as it is. What the Aiden doesn't run saves on it as always; a change to its brew asks, and is a copy.
  const named = async (n) => (await request("GET", "recipes")).find((r) => r.name === n), onIt = (n) => [...stub.state.profiles.values()].filter((x) => x.title === n);
  const light = await named("Light Roast"), asked = [];
  let answerYes = false;
  const askedTimes = async (n) => { for (let i = 0; i < 50 && asked.length < n; i++) await page.waitForTimeout(100); await page.waitForTimeout(200); };
  page.on("dialog", (d) => { asked.push(d.message()); return answerYes ? d.accept() : d.dismiss(); });
  const edit = async (id) => { await recipes(); const card = page.getByTestId(`recipe-${id}`); await card.getByTestId("recipe-toggle").click(); await card.getByRole("button", { name: "Edit", exact: true }).click(); await page.locator("#re-name").waitFor(); };
  /** Asked which one to keep: not now. */
  const later = async () => { await keep.waitFor(); await page.getByRole("button", { name: "Back" }).last().click(); await keep.waitFor({ state: "detached" }); };
  const saveIt = () => page.getByRole("button", { name: "Save recipe" }).click(), closed = () => page.locator("#re-name").waitFor({ state: "detached" });
  await edit(light.id);
  await page.fill("#re-notes", "Good in the morning");
  ok(await page.getByTestId("save-send").count() === 0, "a note isn't for the Aiden: only Save is offered");
  await saveIt(); await closed();
  ok(!asked.length && (await named("Light Roast")).notes === "Good in the morning" && !(await named("Light Roast")).aidenProfile.stale, "notes save on Fellow's own without asking");
  await edit(light.id);
  await page.fill("#ap-bdur", "1:00"); await page.locator("#ap-bdur").blur();
  ok(await page.getByTestId("save-send").count() === 1, "another bloom is: Save and send is there");
  await saveIt();
  await askedTimes(1);
  ok(asked.length === 1 && /can't be changed/.test(asked[0]) && /Light Roast \(mine\)/.test(asked[0]) && await page.locator("#re-name").isVisible() && !(await named("Light Roast (mine)")), "changing how it brews asks; Cancel stays in the editor and saves nothing");
  answerYes = true;
  await saveIt(); await closed();
  const own = await named("Light Roast (mine)"), orig = await named("Light Roast");
  ok(own.id !== light.id && own.aidenProfile.profile.bloomDuration === 60 && own.aidenProfile.profile.title === "Light Roast (mine)" && !own.aidenProfile.deviceProfileId, "OK saves a copy, Light Roast (mine)");
  ok(orig.id === light.id && orig.aidenProfile.deviceProfileId === "plocal1" && !orig.aidenProfile.stale && JSON.stringify(orig.aidenProfile.profile) === JSON.stringify(light.aidenProfile.profile), "and Fellow's stays as it was");
  const sendIt = async (id) => { await recipes(); await page.getByTestId(`recipe-${id}`).getByRole("button", { name: /^More actions/ }).click(); await page.getByTestId("recipe-aiden").dispatchEvent("click"); await page.getByTestId("aiden-done").waitFor(); };
  await sendIt(own.id);
  await bloom(own.id, "0:50");
  await sendIt(own.id);
  ok(asked.length === 2 && onIt("Light Roast (mine)").length === 1 && onIt("Light Roast (mine)")[0].bloomDuration === 50, "your copy is changed and sent as any recipe, once on the Aiden");

  // Put back as it was: nothing to send either.
  await edit(own.id);
  await page.fill("#ap-bdur", "0:40"); await page.locator("#ap-bdur").blur();
  await saveIt(); await closed();
  ok((await named("Light Roast (mine)")).aidenProfile.stale, "changed: it isn't what's on the Aiden");
  // The Aiden answers after you've started typing: what's typed stays.
  const lateList = async (r) => { await new Promise((ok) => setTimeout(ok, 1500)); await r.continue(); };
  await page.route("**/api/aiden/profiles*", lateList);
  await edit(own.id);
  await page.fill("#ap-bdur", "0:50"); await page.locator("#ap-bdur").blur();
  const early = [await page.locator("#ap-bdur").inputValue(), await page.getByTestId("save-send").count()];
  await later(); await page.unroute("**/api/aiden/profiles*", lateList);
  ok(early[0] === "0:50" && !early[1] && await page.locator("#ap-bdur").inputValue() === "0:50", `typed before it asks: kept ${JSON.stringify(early)}`);
  ok(await page.getByTestId("save-send").count() === 0, "changed back: nothing to send");
  await saveIt(); await closed();
  ok(!(await named("Light Roast (mine)")).aidenProfile.stale, "and it's on the Aiden again");
  // A name that's taken on the Aiden.
  stub.state.profiles.set("p90", { ...program, title: "Taken" });
  await edit(own.id);
  await page.fill("#re-name", "Taken");
  await page.getByTestId("save-send").click();
  await page.getByText(/There's already a “Taken” on your Aiden\. Rename this recipe/).waitFor();
  ok(true, "a name that's taken on the Aiden says what to do");
  await shot("6b-taken");
  await page.getByRole("button", { name: "Back" }).last().click(); await closed();
  stub.state.profiles.delete("p90");
  await edit(own.id);
  await later();
  await page.fill("#re-name", "Light Roast (mine)");
  await saveIt(); await closed();

  // Changed for a brew, in Brew setup: the same, and the brew is the copy's.
  await brew(light.id);
  await page.getByText(/is on Kitchen Aiden/).waitFor();
  await page.fill("#sd-temp", "90"); await page.locator("#sd-temp").blur();
  answerYes = false;
  await page.getByTestId("aiden-setup-send").click();
  await askedTimes(3);
  ok(asked.length === 3 && /mine 2/.test(asked[2]) && await page.getByTestId("aiden-setup").isVisible() && !(await named("Light Roast (mine 2)")), "a change in Brew setup asks before anything is sent");
  answerYes = true;
  await page.getByTestId("aiden-setup-send").click();
  await page.getByTestId("aiden-log").click();
  await page.getByRole("button", { name: /^Save/ }).last().click();
  const second = await named("Light Roast (mine 2)");
  await page.waitForFunction(async (id) => (await (await fetch("/api/brews")).json()).some((b) => b.recipeId === id && b.recipeName === "Light Roast (mine 2)"), second.id);
  const after = await named("Light Roast");
  ok(second.tempC === 90 && second.aidenProfile.deviceProfileId && !second.aidenProfile.oneOff && onIt("Light Roast (mine 2)").length === 1 && after.aidenProfile.deviceProfileId === "plocal1" && after.tempC === light.tempC, "it's brewed and logged as your copy, and Fellow's is still there");

  // A name only the Aiden has (its recipe was deleted here) isn't used again.
  const count = asked.length;
  await recipes();
  await page.getByTestId(`recipe-${second.id}`).getByRole("button", { name: /^More actions/ }).click();
  await page.getByRole("menuitem", { name: "Delete" }).dispatchEvent("click");
  await page.getByTestId("aiden-delete-sheet").waitFor();
  const alsoThere = page.getByTestId("aiden-delete-sheet").getByRole("switch");
  ok(!(await alsoThere.isChecked()) && await page.getByTestId("aiden-delete").innerText() === "Delete", "deleting a recipe on the Aiden offers to delete it there too, off");
  await checkSpacing(page, "delete, also from the Aiden");
  await shot("6d-delete");
  await page.getByTestId("aiden-delete").click();
  await page.getByTestId(`recipe-${second.id}`).waitFor({ state: "detached" });
  ok(onIt("Light Roast (mine 2)").length === 1 && asked.length === count, "left off, it stays on the Aiden");
  answerYes = false;
  await edit(light.id);
  await page.fill("#ap-bdur", "0:30"); await page.locator("#ap-bdur").blur();
  await saveIt();
  await askedTimes(count + 1);
  ok(asked.length === count + 1 && /\(mine 3\)/.test(asked[count]), "a copy's name isn't one that's still on the Aiden");
  answerYes = true;

  // A better trial of one of Fellow's: kept as a recipe of your own.
  const cup = { recipeId: light.id, recipeName: light.name, brewerId: light.brewerId, method: light.method, doseG: light.doseG, waterG: light.waterG, tempC: light.tempC, steps: light.steps, aidenProgram: light.aidenProfile.profile };
  const thin = await request("POST", "brews", { ...cup, rating: 2.5, sliders: { extraction: 3, strength: 1 }, brewedAt: new Date(Date.now() - 7200_000).toISOString() });
  const tip = (await request("POST", `brews/${thin.id}/suggestion`, {})).advice.changes[0];
  ok(tip.kind === "dose", `a weak cup gets a coffee trial (${tip.from} → ${tip.to} g)`);
  const richer = { ...light.aidenProfile.profile, ratio: Math.round(light.waterG / tip.to * 2) / 2 };
  const nicer = await request("POST", "brews", { ...cup, doseG: tip.to, aidenProgram: richer, rating: 4.5, suggestionFrom: thin.id });
  ok(nicer.followUp?.better, "the trial rated higher");
  await page.goto(`${base}/#/brew/log/brew-${nicer.id}`); await page.reload();
  const follow = page.getByTestId("follow-up").first();
  await follow.waitFor();
  ok(/Fellow's own recipes can't be changed/.test(await follow.innerText()) && await follow.getByTestId("follow-up-save").count() === 0, "it isn't saved to Fellow's");
  await follow.scrollIntoViewIfNeeded();
  await checkSpacing(page, "a better trial of Fellow's");
  await shot("6c-trial");
  const refused = await fetch(`${base}/api/brews/${nicer.id}/follow-up/keep`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ edits: [{ field: "doseG", from: light.doseG, to: tip.to }] }) });
  ok(refused.status === 409, "and the server refuses it too");
  await follow.getByTestId("follow-up-save-new").click();
  await saveIt(); await closed();
  const kept2 = (await request("GET", "recipes")).filter((r) => /^Light Roast/.test(r.name));
  ok(kept2.some((r) => r.id !== light.id && r.id !== own.id && r.doseG === tip.to) && kept2.find((r) => r.id === light.id).doseG === light.doseG, "it's a new recipe, and Fellow's stays");

  // Deleted on both, after it was changed on the Aiden.
  const [pid] = [...stub.state.profiles].find(([, x]) => x.title === "Light Roast (mine)");
  stub.state.profiles.set(pid, { ...stub.state.profiles.get(pid), ratio: 15 });
  await recipes();
  await page.getByTestId(`recipe-${own.id}`).getByRole("button", { name: /^More actions/ }).click();
  await page.getByRole("menuitem", { name: "Delete" }).dispatchEvent("click");
  await alsoThere.click();
  await page.getByTestId("aiden-delete").click();
  await page.getByTestId("aiden-delete-changed").waitFor();
  await checkSpacing(page, "delete, changed on the Aiden");
  await shot("6e-delete-changed");
  ok(stub.state.profiles.has(pid) && await named("Light Roast (mine)"), "changed there since: shown before anything is deleted");
  await page.getByTestId("aiden-delete").click();
  await page.getByTestId(`recipe-${own.id}`).waitFor({ state: "detached" });
  ok(!stub.state.profiles.has(pid) && !(await named("Light Roast (mine)")), "then it's deleted on both");

  // One changed by an older app: added as your own under another name, and the original can be added again.
  const d = (await request("GET", "recipes")).find((r) => r.id === drop.id);
  await request("PUT", `recipes/${d.id}/aiden`, { profile: { ...d.aidenProfile.profile, bloomDuration: 60 } });
  await openSync();
  const give = page.getByTestId(`aiden-changed-${d.id}`).getByTestId("aiden-give");
  ok(await give.innerText() === "Add as your own", "one changed before: Add as your own");
  await give.click();
  await page.getByTestId("aiden-as-own").waitFor();
  await checkSpacing(page, "added as your own");
  await shot("6a-fit");
  await page.getByTestId("aiden-send").click();
  await page.getByTestId(`aiden-changed-${d.id}`).waitFor({ state: "detached" });
  await shot("6-own");
  await page.getByTestId("aiden-group-drops").getByRole("checkbox", { name: /Hillside/ }).check();
  await page.getByTestId("aiden-sync-add").click();
  await page.getByTestId("aiden-sync").waitFor({ state: "detached" });
  const drops = (await request("GET", "recipes")).filter((r) => /Hillside/.test(r.name));
  ok(drops.length === 2 && drops.find((r) => r.id === d.id).name.endsWith("(mine)") && drops.find((r) => r.id !== d.id).aidenProfile.deviceProfileId === "d1", "and the Drop can be added again beside it");

  // A ratio the recipe's water doesn't suit: the new amount is listed before it's taken over.
  const big = (await request("GET", "recipes")).find((r) => r.id === mine.id);
  await request("PUT", `recipes/${mine.id}`, { ...big, method: "batch", waterG: 1500, doseG: 81.1, aiden: { profile: { ...big.aidenProfile.profile, ratio: 18.5 } } });
  change({ ratio: 14 });
  await openSync();
  await card.waitFor();
  ok(/The recipe's water: 1500 ml → \d+ ml/.test(await card.innerText()), "water that has to change is listed with the rest");
  await checkSpacing(page, "a change with water");
  await shot("7-water");
  await page.getByRole("button", { name: "Back" }).last().click();

  stub.state.profiles.delete("p70");
  await openSync();
  await page.getByTestId(`aiden-gone-${mine.id}`).waitFor();
  ok(true, "one removed on the Aiden says so");
  ok(!stub.state.requests.some((r) => r.method !== "GET" && /\/profiles\/(d\d|plocal)/.test(r.path)), "Fellow's own were never written to");
  assert.deepEqual(errors, []);
  console.log(`\nAll ${passed} checks passed.`);
} catch (e) { await shot("failed"); throw e; }
finally { await browser.close(); await stub.close(); }
