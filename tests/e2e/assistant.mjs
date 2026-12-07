// Run against a disposable install with demo data.
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone SE"] })).newPage();
const made = [], sent = [];
const get = async (path) => (await (await fetch(`${base}/api/${path}`)).json());
try {
  const bags = await get("inventory"), gear = await get("gear");
  const grinder = gear.find((g) => g.type === "grinder");
  const brewer = gear.find((g) => g.type === "brewer");
  const empty = { draft: null, recipeDraft: null, gearDraft: null, bagDraft: null };
  const libGrinder = (await get("catalog")).gear.find((g) => g.type === "grinder");
  const answers = {
    "Log a brew": { ...empty, draft: { coffee: bags[0].name, inventoryId: bags[0].id, recipeId: null, brewedOn: "2024-03-02", brewerId: null, grinderId: grinder.id, doseG: 18, waterG: 300, tempC: 94, grindSetting: 40, rating: 4, tasteTags: ["sweet"], processTags: [], notes: "Enjoyed it", totalTimeSec: null } },
    "Create a recipe": { ...empty, recipeDraft: { name: "Assistant test recipe", brewerId: brewer.id, grinderId: grinder.id, inventoryId: bags[0].id, method: "pourover", roastLevel: "Light", doseG: 19, waterG: 300, tempC: 93, grindSetting: 40, notes: "A test", steps: [{ label: "Bloom", detail: "Pour gently", atSec: 0, targetWaterG: 50 }, { label: "Pour", detail: "Pour more", atSec: 45, targetWaterG: 150 }, { label: "Finish", detail: "Pour the rest", atSec: 90, targetWaterG: 300 }, { label: "Draw down", detail: "Let it drain", atSec: null, targetWaterG: null }] } },
    "Add a library grinder": { ...empty, gearDraft: { name: libGrinder.name, type: "grinder", brand: libGrinder.brand, details: null, units: null, burrs: null, defaultMethod: null } },
    "Add a grinder": { ...empty, gearDraft: { name: "Assistant test grinder", type: "grinder", brand: "Test", details: null, units: "clicks", burrs: null, defaultMethod: null } },
    "Add coffee": { ...empty, sources: [{ title: "Roaster page", url: "https://roaster.example/coffee" }], bagDraft: { name: "Assistant test coffee", roaster: "Test roaster", origin: "Ethiopia", processMethod: "Washed", roastLevel: "Light", roastDate: null, purchaseDate: null, tastingNotes: ["peach"], amountG: 250, price: 20, url: "https://roaster.example/coffee", notes: null } },
  };
  await page.route("**/api/assistant", async (route) => {
    const msgs = route.request().postDataJSON().messages, last = msgs.at(-1).text;
    sent.push(msgs);
    if (last === "Slow") { await new Promise((r) => setTimeout(r, 4000)); return route.fulfill({ json: { answer: "Too late", ...empty } }).catch(() => {}); }
    return route.fulfill({ json: { answer: "Please **review** the draft.", warnings: last === "Log a brew" ? ["The brewer it named isn't in your gear, so pick one in the editor."] : [], ...answers[last] } });
  });
  // The button only shows with a usable AI provider; the demo install has none, so the check is stubbed.
  await page.route("**/api/ai", (route) => route.request().method() === "GET" ? route.fulfill({ json: { enabled: true, using: "household" } }) : route.continue());
  const before = { brews: (await get("brews")).length, recipes: (await get("recipes")).length, gear: gear.length, inventory: bags.length };
  await page.goto(`${base}/#/brew/stash`);
  await page.getByRole("button", { name: "Brewlab assistant", exact: true }).click();
  const aligned = await page.locator(".assistant-compose").evaluate((el) => { const [input, button] = [el.querySelector("textarea").getBoundingClientRect(), el.querySelector("button").getBoundingClientRect()]; return Math.abs((input.top + input.bottom) / 2 - (button.top + button.bottom) / 2) < 2; });
  assert.ok(aligned, "Send is vertically centered alongside the message field");
  // Examples fill the box and focus it; on a touch keyboard Enter is a new line, not Send.
  await page.getByRole("button", { name: "Log a brew", exact: true }).click();
  await page.waitForFunction(() => document.activeElement?.id === "assistant-message");
  await page.keyboard.press("Enter");
  assert.equal(await page.locator("#assistant-message").inputValue(), "Log a brew\n", "Enter adds a line on touch screens");
  // Stop cancels the wait and gives the message back.
  await page.locator("#assistant-message").fill("Slow");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  assert.equal(await page.locator("#assistant-message").inputValue(), "Slow");
  assert.equal(await page.locator(".assistant-message").count(), 0);
  const send = async (message, review) => { await page.locator("#assistant-message").fill(message); await page.getByRole("button", { name: "Send", exact: true }).click(); await page.getByRole("button", { name: review }).last().waitFor(); };
  await send("Log a brew", "Review brew");
  assert.equal((await get("brews")).length, before.brews);
  assert.equal(await page.locator(".assistant-message.assistant .assistant-bubble").first().innerText().then((t) => t.includes("**")), false, "Markdown marks aren't shown");
  await page.getByRole("button", { name: "Review brew" }).click();
  assert.equal(await page.locator("#bl-dose").inputValue(), "18");
  assert.match(await page.getByTestId("ai-draft-note").innerText(), /brewer it named isn't in your gear/, "the reply's notes show in the editor");
  // Edits survive closing and reopening the draft.
  await page.locator("#bl-dose").fill("17");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Review brew" }).click();
  assert.equal(await page.locator("#bl-dose").inputValue(), "17", "reopening a draft keeps your edits");
  assert.equal(await page.locator("#bl-date").inputValue(), "2024-03-02", "the draft's day fills Brewed on");
  await page.getByRole("button", { name: "Save brew" }).click();
  await page.getByText("Brew saved", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Review brew" }).count(), 0);
  await page.getByText("✓ Brew saved").waitFor();
  await page.locator("#assistant-message").fill("Create a recipe");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByRole("button", { name: "Review recipe" }).waitFor();
  const context = sent.at(-1).map((m) => m.text).join("\n");
  assert.match(context, /Saved to Brewlab \(Brew saved\): .*"doseG":17/, "the model is told what was actually saved");
  const brew = (await get("brews")).find((b) => b.notes === "Enjoyed it"); made.push(["brews", brew.id]);
  assert.match(brew.brewedAt, /^2024-03-0[23]/, "logged on the chosen day");
  assert.equal(brew.rating, 4); assert.deepEqual(brew.tasteTags, ["sweet"]);
  // ("Create a recipe" was sent above, after the brew was saved)
  assert.equal((await get("recipes")).length, before.recipes);
  await page.getByRole("button", { name: "Review recipe" }).click();
  assert.equal(await page.locator("#re-name").inputValue(), "Assistant test recipe");
  assert.equal(await page.getByLabel("Coffee", { exact: true }).inputValue(), String(bags[0].id));
  assert.equal(await page.locator("#re-coffee").count(), 0, "an inventory bag does not show redundant text input");
  await page.getByTestId("missing-step-time-3").waitFor();
  await page.getByRole("button", { name: "Save recipe" }).click();
  await page.waitForFunction(() => document.activeElement?.id === "re-sa3");
  assert.match(await page.locator("#re-sa3").locator("xpath=../../..").innerText(), /start time.*seconds/i);
  assert.equal((await get("recipes")).length, before.recipes, "the incomplete plan is not saved");
  await page.locator("#re-sa3").fill("120");
  await page.getByRole("button", { name: "Save recipe" }).click();
  await page.getByText("Recipe saved", { exact: true }).waitFor();
  const recipe = (await get("recipes")).find((r) => r.name === "Assistant test recipe"); made.push(["recipes", recipe.id]);
  assert.equal(recipe.coffee, bags[0].name, "a selected inventory bag supplies the recorded name");
  await page.getByRole("button", { name: "Brew now", exact: true }).waitFor();
  await page.getByRole("button", { name: "Back", exact: true }).last().click();
  await page.getByText("✓ Recipe saved").waitFor();
  await send("Add a grinder", "Review gear");
  assert.equal((await get("gear")).length, before.gear);
  await page.getByRole("button", { name: "Review gear" }).click();
  assert.equal(await page.locator("#ge-name").inputValue(), "Assistant test grinder");
  await page.getByRole("dialog", { name: "Add gear" }).getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText("Assistant test grinder saved", { exact: true }).waitFor();
  const newGear = (await get("gear")).find((g) => g.name === "Assistant test grinder"); made.push(["gear", newGear.id]);
  assert.equal(newGear.grindRanges, null, "AI does not invent grinder ranges");
  // Gear the library knows is offered from the library (with its cited ranges) before custom gear.
  const gearCount = (await get("gear")).length;
  await send("Add a library grinder", "Review as custom gear");
  await page.getByRole("button", { name: `Add ${libGrinder.name} from the library` }).click();
  await page.getByText("✓ Gear saved").waitFor();
  const added = (await get("gear")).filter((g) => g.name === libGrinder.name).at(-1); made.push(["gear", added.id]);
  assert.equal((await get("gear")).length, gearCount + 1);
  await send("Add coffee", "Review coffee");
  assert.equal(await page.getByRole("link", { name: "Roaster page" }).getAttribute("href"), "https://roaster.example/coffee", "search sources are listed as links");
  assert.equal((await get("inventory")).length, before.inventory);
  await page.getByRole("button", { name: "Review coffee" }).click();
  assert.equal(await page.locator("#bf-name").inputValue(), "Assistant test coffee");
  assert.equal(await page.locator("#bf-link").inputValue(), "https://roaster.example/coffee", "the draft's link is ready to Fetch");
  await page.getByRole("button", { name: "Save bag" }).click();
  await page.getByText("Bag added to the Stash", { exact: true }).waitFor();
  const bag = (await get("inventory")).find((b) => b.name === "Assistant test coffee"); made.push(["inventory", bag.id]);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  page.once("dialog", (d) => { assert.match(d.message(), /Start a new conversation/); d.accept(); });
  await page.getByRole("button", { name: "New conversation" }).click();
  assert.equal(await page.locator(".assistant-message").count(), 0, "New conversation clears the thread");
  await page.getByRole("heading", { name: "What would you like to brew?" }).waitFor();
  await page.locator("#assistant-message").fill("Log a brew");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByRole("button", { name: "Review brew" }).waitFor();
  page.once("dialog", (d) => { assert.match(d.message(), /conversation isn't kept/); d.accept(); });
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByTestId("assistant").waitFor({ state: "detached" });
  await page.goto(`${base}/#/more/settings/discover`);
  const toggle = page.getByTestId("assistant-settings").getByRole("group", { name: "Brewlab assistant" });
  await toggle.getByRole("button", { name: "Off" }).click();
  await page.waitForFunction(() => !document.querySelector('[aria-label="Brewlab assistant"].assistant-button'));
  await page.reload();
  assert.equal(await page.locator(".assistant-button").count(), 0, "the setting persists");
  await page.getByTestId("assistant-settings").getByRole("button", { name: "On" }).click();
  await page.locator(".assistant-button").waitFor();
  console.log("Header assistant and all four reviewed draft flows passed.");
} finally { for (const [path, id] of made.reverse()) await fetch(`${base}/api/${path}/${id}`, { method: "DELETE" }); await browser.close(); }
