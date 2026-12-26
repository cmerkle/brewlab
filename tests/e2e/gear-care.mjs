// Gear care reminders and "What should I brew?", through the screens. On an install with demo data:
// BASE=http://127.0.0.1:3160 node gear-care.mjs
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";

const BASE = process.env.BASE || "http://127.0.0.1:3160";
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices["iPhone 13"], serviceWorkers: "block" });
const page = await ctx.newPage();
page.setDefaultTimeout(8000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const api = async (m, p, b) => { const r = await fetch(BASE + p, { method: m, headers: { "content-type": "application/json" }, body: b && JSON.stringify(b) }); return r.json(); };
const gear = await api("GET", "/api/gear");
const grinder = gear.find((g) => g.type === "grinder");
const line = page.getByTestId(`care-${grinder.id}-grinder`);

// Off by default: nothing on the Gear tab.
await page.goto(`${BASE}/#/brew/gear/grinders`);
await page.getByTestId(`gear-${grinder.id}`).waitFor();
assert.equal(await page.locator(".care-line").count(), 0);

// Settings: on, and a global interval.
await page.goto(`${BASE}/#/more/settings/brewing-care`);
const card = page.getByTestId("gear-care-settings");
await card.getByRole("switch", { name: "Gear care reminders" }).check();
const grams = card.getByRole("textbox", { name: "Grinders: every grams ground" });
await grams.fill("20");
await card.getByRole("button", { name: "Save", exact: true }).click();
await card.getByRole("button", { name: "Back to the starting values" }).waitFor();
assert.equal((await api("GET", "/api/setup")).settings.gearCare.intervals.grinder.amount, 20);

// A brew on it makes the task due: the card, and the dot on the tab.
await api("POST", "/api/brews", { doseG: 25, waterG: 400, grinderId: grinder.id });
await page.reload();
await page.getByTestId("care-dot").first().waitFor();
await page.goto(`${BASE}/#/brew/gear/grinders`);
await line.getByText("Due").waitFor();
assert.match(await line.innerText(), /25 of 20 g/);

// Its own interval, in the gear editor.
await page.getByTestId(`gear-${grinder.id}`).getByRole("button", { name: "Edit" }).click();
await page.locator("#ge-care-grinder").selectOption("own");
assert.equal(await page.locator("#ge-care-grinder-amount").inputValue(), "20", "starts from Settings' value");
await page.locator("#ge-care-grinder-amount").fill("");
await page.locator("#ge-care-grinder-days").fill("");
await page.getByRole("button", { name: "Save", exact: true }).click();
await page.getByText("Clean the grinder: enter how often, or choose Off.").waitFor();
await page.locator("#ge-care-grinder-amount").fill("1000");
await page.getByRole("button", { name: "Save", exact: true }).click();
await line.waitFor({ state: "detached" }); // nothing due: the folded card doesn't list it
await page.getByTestId(`gear-${grinder.id}`).getByTestId("gear-toggle").click();
await line.getByText(/25 of 1,000 g/).waitFor();
assert.equal(await line.getByText("Due").count(), 0);

// Done, then taken back.
await page.getByTestId(`care-${grinder.id}`).getByRole("button").click();
const task = page.getByTestId("care-task-grinder");
await task.getByRole("button", { name: "Mark done" }).click();
await task.getByText(/^0 of 1,000 g/).waitFor();
await task.getByRole("button", { name: /^Remove/ }).click();
await task.getByText(/^25 of 1,000 g/).waitFor();
await page.getByRole("button", { name: "Back" }).first().click();

// An espresso machine: the global reminder off, a backflush, a descale and one of its own, each on the card.
assert.deepEqual(await page.locator('[data-testid^="care-setting-"]').count(), 0);
const machine = await api("POST", "/api/gear", { name: "Test Machine", type: "brewer", category: "espresso-machine", defaultMethod: "espresso" });
await page.getByTestId("gear-tab-brewers").click();
await page.reload();
const edit = () => page.getByTestId(`gear-${machine.id}`).getByRole("button", { name: "Edit" }).click();
const unfold = () => page.getByTestId(`gear-${machine.id}`).getByTestId("gear-toggle").click();
await unfold();
await page.getByTestId(`care-${machine.id}-machine`).waitFor();
await edit();
await page.locator("#ge-care-machine").selectOption("off");
await page.locator("#ge-care-add").selectOption("backflush");
assert.equal(await page.locator("#ge-care-backflush-days").inputValue(), "14");
await page.locator("#ge-care-add").selectOption("descale");
await page.locator("#ge-care-add").selectOption("own-");
await page.getByRole("button", { name: "Save", exact: true }).click();
await page.getByText("Name each care reminder you add, or remove it.").waitFor();
await page.getByLabel("Reminder", { exact: true }).fill("Replace the gasket");
await page.locator('[id^="ge-care-own-"][id$="-days"]').fill("365");
await page.getByRole("button", { name: "Save", exact: true }).click();
await page.getByTestId(`care-${machine.id}`).getByText("Replace the gasket").waitFor();
assert.deepEqual(await page.getByTestId(`care-${machine.id}`).locator(".care-words span").allInnerTexts(), ["Backflush with detergent", "Descale", "Replace the gasket"]);
await edit();
await page.getByRole("button", { name: "Remove reminder: Descale" }).click();
await page.getByRole("button", { name: "Save", exact: true }).click();
await page.getByTestId(`care-${machine.id}-descale`).waitFor({ state: "detached" });
assert.equal(await page.getByTestId(`care-${machine.id}`).locator(".care-line").count(), 2);

// Two due at once: Done on one line leaves the other, Undo puts it back, and the keyboard keeps its place.
await api("PUT", `/api/gear/${machine.id}`, { name: "Test Machine", type: "brewer", category: "espresso-machine", defaultMethod: "espresso", care: { machine: { amount: 1, days: null }, backflush: { amount: 1, days: null } } });
await api("POST", "/api/brews", { doseG: 18, waterG: 36, brewerId: machine.id });
await page.reload();
const both = page.getByTestId(`care-${machine.id}`);
await both.getByText("Due", { exact: true }).nth(1).waitFor();
await both.getByRole("button", { name: "Done: Backflush with detergent" }).click();
const undo = both.getByRole("button", { name: "Undo: Backflush with detergent" });
await undo.waitFor();
await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Undo: Backflush with detergent");
assert.equal(await both.getByText("Due", { exact: true }).count(), 1);
const at = async () => (await api("GET", "/api/care")).items.filter((i) => i.gearId === machine.id).map((i) => [i.task, i.due, i.history.length]);
assert.deepEqual(await at(), [["machine", true, 0], ["backflush", false, 1]]);
if (process.env.SHOTS) await both.screenshot({ path: `${process.env.SHOTS}/care-done.png` });
await undo.click();
await both.getByRole("button", { name: "Done: Backflush with detergent" }).waitFor();
assert.deepEqual(await at(), [["machine", true, 0], ["backflush", true, 0]]);

// A brew logged elsewhere: coming back to the Gear tab shows what it made due.
await api("PUT", `/api/gear/${machine.id}`, { name: "Test Machine", type: "brewer", category: "espresso-machine", defaultMethod: "espresso", care: { machine: { amount: 3, days: null } } });
await page.reload();
await unfold();
await both.getByText(/of 3 brews/).waitFor();
assert.equal(await both.getByText("Due", { exact: true }).count(), 0);
for (let i = 0; i < 3; i++) await api("POST", "/api/brews", { doseG: 18, waterG: 36, brewerId: machine.id });
await page.evaluate(() => { location.hash = "#/brew/stash"; });
await both.waitFor({ state: "detached" });
await page.evaluate(() => { location.hash = "#/brew/gear"; });
await both.getByText("Due", { exact: true }).waitFor();

// Off in Settings: gone from the Gear tab, and the gear keeps its own interval for next time.
await page.goto(`${BASE}/#/more/settings/brewing-care`);
await card.getByRole("switch", { name: "Gear care reminders" }).uncheck();
await grams.waitFor({ state: "detached" });
await page.goto(`${BASE}/#/brew/gear/grinders`);
await page.getByTestId(`gear-${grinder.id}`).waitFor();
assert.equal(await page.locator(".care-line").count(), 0);
assert.equal((await api("GET", "/api/gear")).find((g) => g.id === grinder.id).care.grinder.amount, 1000);

// What should I brew?: a pick, more on request, Brew opens Brew setup with that bag; off in Settings.
await page.goto(`${BASE}/#/brew/stash`);
const next = page.getByTestId("brew-next");
await next.waitFor();
assert.equal(await next.locator("li").count(), 1);
await next.getByRole("button", { name: /^Show \d+ more/ }).click();
assert.ok((await next.locator("li").count()) > 1);
const picked = await next.locator("li").first().getAttribute("data-testid");
await next.getByRole("button", { name: /^Brew / }).first().click();
await page.getByRole("button", { name: "Ready to brew" }).waitFor();
assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("brewlab.activeBrew")).inventoryId), Number(picked.slice(5)));
await page.getByRole("button", { name: "Back" }).last().click();
await api("PUT", "/api/settings", { brewNext: { enabled: false, lowCups: 2, lowDays: 7 } });
await page.reload();
await page.getByRole("searchbox").or(page.getByLabel("Search your stash")).first().waitFor();
assert.equal(await next.count(), 0);

assert.deepEqual(errors, []);
await browser.close();
console.log("gear-care: ok");
