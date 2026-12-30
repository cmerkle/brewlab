// Run against a disposable install with demo data.
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
import { convertSetting } from "../../dist/shared/grind.js";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices["iPhone SE"] })).newPage();
const made = [], sent = [], bodies = [];
const get = async (path) => (await (await fetch(`${base}/api/${path}`)).json());
let sized, original;
try {
  const bags = await get("inventory"), gear = await get("gear");
  const grinder = gear.find((g) => g.type === "grinder");
  const brewer = gear.find((g) => g.type === "brewer");
  const empty = { brews: [], recipes: [], gear: [], bags: [], waters: [], actions: [] };
  const noBag = { name: null, roaster: null, origin: null, processMethod: null, roastLevel: null, roastDate: null, purchaseDate: null, tastingNotes: [], amountG: null, price: null, url: null, notes: null };
  const brewOf = (o) => ({ editId: null, coffee: null, inventoryId: null, recipeId: null, brewedOn: null, brewerId: null, grinderId: null, doseG: null, waterG: null, tempC: null, grindSetting: null, rating: null, tasteTags: [], processTags: [], notes: null, totalTimeSec: null, ...o });
  // A bag with a size, in the Stash, for the change and Use coffee flows (restored at the end).
  sized = bags.find((b) => b.status !== "finished" && b.amountG != null && (b.remainingG ?? 0) > 30) ?? bags[0];
  original = { price: sized.price, remainingG: sized.remainingG };
  const libGrinder = (await get("catalog")).gear.find((g) => g.type === "grinder");
  // A recipe with a grinder and method, and another grinder of yours, for a grinder switch without a new setting.
  const allGear = await get("gear"), grinders = allGear.filter((g) => g.type === "grinder");
  const switched = (await get("recipes")).find((r) => r.grinderId && r.method && r.grindSetting != null && grinders.some((g) => g.id !== r.grinderId));
  const other = grinders.find((g) => g.id !== switched.grinderId);
  const answers = {
    "Log a brew": { ...empty, brews: [{ editId: null, coffee: bags[0].name, inventoryId: bags[0].id, recipeId: null, brewedOn: "2024-03-02", brewerId: null, grinderId: grinder.id, doseG: 18, waterG: 300, tempC: 94, grindSetting: 40, rating: 4, tasteTags: ["sweet"], processTags: [], notes: "Enjoyed it", totalTimeSec: null, scales: [{ id: "extraction", stop: 4 }], warnings: ["The brewer it named isn't in your gear, so pick one in the editor."] }] },
    "Create a recipe": { ...empty, recipes: [{ editId: null, name: "Assistant test recipe", brewerId: brewer.id, grinderId: grinder.id, inventoryId: bags[0].id, method: "pourover", roastLevel: "Light", doseG: 19, waterG: 300, tempC: 93, grindSetting: 40, notes: "A test", steps: [{ label: "Bloom", detail: "Pour gently", atSec: 0, targetWaterG: 50 }, { label: "Pour", detail: "Pour more", atSec: 45, targetWaterG: 150 }, { label: "Finish", detail: "Pour the rest", atSec: 90, targetWaterG: 300 }, { label: "Draw down", detail: "Let it drain", atSec: null, targetWaterG: null }] }] },
    "Add a library grinder": { ...empty, gear: [{ editId: null, name: libGrinder.name, type: "grinder", brand: libGrinder.brand, details: null, units: null, burrs: null, defaultMethod: null }] },
    "Add a grinder": { ...empty, gear: [{ editId: null, name: "Assistant test grinder", type: "grinder", brand: "Test", details: null, units: "clicks", burrs: null, defaultMethod: null }] },
    "Add coffee": { ...empty, sources: [{ title: "Roaster page", url: "https://roaster.example/coffee" }], bags: [{ editId: null, name: "Assistant test coffee", roaster: "Test roaster", origin: "Ethiopia", processMethod: "Washed", roastLevel: "Light", roastDate: null, purchaseDate: null, tastingNotes: ["peach"], amountG: 250, price: 20, url: "https://roaster.example/coffee", notes: null }] },
    "Change the price": { ...empty, bags: [{ ...noBag, editId: sized.id, price: 21.5 }] },
    "Switch its grinder": { ...empty, recipes: [{ editId: switched.id, name: null, brewerId: null, grinderId: other.id, inventoryId: null, method: null, roastLevel: null, doseG: null, waterG: null, tempC: null, grindSetting: null, notes: null, steps: [] }] },
    "A recipe for a guest coffee": { ...empty, recipes: [{ editId: null, name: "Guest recipe", brewerId: null, grinderId: null, inventoryId: null, coffee: "Guest coffee", method: null, roastLevel: null, doseG: 15, waterG: 250, tempC: 94, grindSetting: null, notes: null, steps: [] }] },
    "I used some": { ...empty, actions: [{ type: "use_coffee", bagId: sized.id, grams: 15 }] },
    "Log a tall latte": { ...empty, actions: [{ type: "add_caffeine", bagId: null, grams: null, name: "Tall latte, Example Café", mg: 75, date: "2024-03-02", time: "08:15" }] },
    "Log two brews": { ...empty, brews: [brewOf({ coffee: "First test coffee", doseG: 15, waterG: 250 }), brewOf({ coffee: "Second test coffee", doseG: 20, waterG: 320 })] },
    "Make a water": { ...empty, waters: [{ editId: null, name: "Assistant test water", baseId: "distilled", volume: 1, volumeUnit: "L", additives: [{ additiveId: "epsom-salt", name: "Epsom salt", amount: 0.1, unit: "g" }], notes: null }] },
  };
  await page.route("**/api/assistant", async (route) => {
    const body = route.request().postDataJSON(), msgs = body.messages, last = msgs.at(-1).text;
    sent.push(msgs); bodies.push(body);
    // A streamed reply: a line per lookup, then the answer (what the app asks for).
    if (last === "Is it resting?") return route.fulfill({ contentType: "application/x-ndjson", body: [{ type: "lookup", label: `bag: ${sized.name}` }, { type: "done", answer: "It's in its peak window.", ...empty, lookups: [`bag: ${sized.name}`] }].map((e) => JSON.stringify(e)).join("\n") + "\n" });
    if (last === "Slow") { await new Promise((r) => setTimeout(r, 4000)); return route.fulfill({ json: { answer: "Too late", ...empty } }).catch(() => {}); }
    return route.fulfill({ json: { answer: "Please **review** the draft.", warnings: [], lookups: last === "Log a brew" ? ["your brews", "bag: Test bag"] : [], ...answers[last] } });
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
  assert.equal(await page.getByTestId("assistant-lookups").innerText(), "Looked at your brews, bag: Test bag", "the reply says what it looked up");
  assert.equal(await page.locator(".assistant-message.assistant .assistant-bubble").first().innerText().then((t) => t.includes("**")), false, "Markdown marks aren't shown");
  await page.getByRole("button", { name: "Review brew" }).click();
  assert.equal(await page.locator("#bl-dose").inputValue(), "18");
  assert.equal(await page.getByTestId("scale-extraction").getByRole("button", { name: "a bit bitter" }).getAttribute("aria-pressed"), "true", "the draft's scale answers fill the form");
  assert.match(await page.getByTestId("ai-draft-note").innerText(), /brewer it named isn't in your gear/, "the draft's notes show in its editor");
  // Back returns to the chat keeping the edits (no prompt: nothing is lost); reopening shows them.
  await page.locator("#bl-dose").fill("17");
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Review brew" }).click();
  assert.equal(await page.locator("#bl-dose").inputValue(), "17", "reopening a draft keeps your edits");
  // Start over drops them and the suggestion opens as it came.
  page.once("dialog", (d) => { assert.match(d.message(), /Discard your edits/); d.accept(); });
  await page.getByTestId("ai-draft-discard").click();
  await page.waitForFunction(() => document.querySelector("#bl-dose")?.value === "18");
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Review brew" }).click();
  assert.equal(await page.locator("#bl-dose").inputValue(), "18", "discarded edits don't come back on reopening");
  await page.locator("#bl-dose").fill("17");
  // Unlinking the bag keeps the coffee's name (as a custom name), so the brew isn't left without one.
  await page.locator("#bl-bag").selectOption("");
  assert.equal(await page.locator("#bl-bag").inputValue(), "custom");
  assert.equal(await page.locator("#bl-coffee").inputValue(), bags[0].name);
  await page.locator("#bl-coffee").fill("Gift beans");
  await page.locator("#bl-bag").selectOption("");
  assert.equal(await page.locator("#bl-coffee").inputValue(), "Gift beans", "— none — doesn't clear a typed name either");
  await page.locator("#bl-bag").selectOption(String(bags[0].id));
  assert.equal(await page.locator("#bl-date").inputValue(), "2024-03-02", "the draft's day fills Brewed on");
  await page.getByRole("button", { name: "Save brew" }).click();
  await page.getByText("Brew saved", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Review brew" }).count(), 0);
  await page.getByText("✓ Brew saved").waitFor();
  await page.locator("#assistant-message").fill("Create a recipe");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByRole("button", { name: "Review recipe" }).waitFor();
  const context = sent.at(-1).map((m) => m.text).join("\n");
  assert.match(context, /Done in Brewlab \(Brew saved\): .*"doseG":17/, "the model is told what was actually saved");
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
  assert.match(await page.locator("#re-sa3").locator("xpath=../../..").innerText(), /start time/i);
  assert.equal((await get("recipes")).length, before.recipes, "the incomplete plan is not saved");
  await page.locator("#re-sa3").fill("200"); // 2:00 (digits fill from the right)
  await page.getByRole("button", { name: "Save recipe" }).click();
  await page.getByText("Recipe saved", { exact: true }).waitFor();
  const recipe = (await get("recipes")).find((r) => r.name === "Assistant test recipe"); made.push(["recipes", recipe.id]);
  assert.equal(recipe.coffee, bags[0].name, "a selected inventory bag supplies the recorded name");
  // Start over after saving, rename, save again: the same recipe is updated, not a second one made.
  const recipeCount = (await get("recipes")).length;
  page.once("dialog", (d) => d.accept());
  await page.getByTestId("ai-draft-discard").click();
  await page.locator("#re-name").fill("Assistant test recipe renamed");
  await page.locator("#re-sa3").fill("200"); // 2:00 (digits fill from the right) // the suggestion's own step time again, fixed as before
  await page.getByRole("button", { name: "Save recipe" }).click();
  await page.getByText("Recipe saved", { exact: true }).last().waitFor();
  await page.waitForFunction(async ([b, id]) => (await (await fetch(`${b}/api/recipes/${id}`)).json()).name === "Assistant test recipe renamed", [base, recipe.id]);
  assert.equal((await get("recipes")).length, recipeCount, "Start over keeps the saved recipe's identity");
  // Brew setup opened from inside the assistant has no "Ask the assistant": the chat is right behind it.
  const dialogs = () => page.locator("[role=dialog]").count();
  const beforeBrew = await dialogs();
  await page.getByRole("button", { name: "Brew now", exact: true }).click();
  await page.getByRole("button", { name: "Back", exact: true }).last().click();
  await page.getByRole("button", { name: /Ready to brew/ }).waitFor();
  assert.equal(await page.getByTestId("ask-setup").count(), 0, "no Ask inside the assistant");
  while (await dialogs() > beforeBrew) await page.getByRole("button", { name: "Back", exact: true }).last().click();
  await page.getByRole("button", { name: "Back", exact: true }).last().click();
  await page.getByText("✓ Recipe saved").waitFor();
  await send("Add a grinder", "Review gear");
  assert.equal((await get("gear")).length, before.gear);
  await page.getByRole("button", { name: "Review gear" }).click();
  assert.equal(await page.locator("#ge-name").inputValue(), "Assistant test grinder");
  await page.getByRole("dialog", { name: /^Add a (grinder|brewer)$/ }).getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText("Assistant test grinder saved", { exact: true }).waitFor();
  const newGear = (await get("gear")).find((g) => g.name === "Assistant test grinder"); made.push(["gear", newGear.id]);
  assert.equal(newGear.grindRanges, null, "AI does not invent grinder ranges");
  // Gear the library knows is offered from the library (with its cited ranges) before custom gear.
  const gearCount = (await get("gear")).length;
  await send("Add a library grinder", "Review as custom gear");
  // It opens the editor with the library entry and its cited source filled in; nothing is added until Save.
  await page.getByRole("button", { name: `Review ${libGrinder.name} from the library` }).click();
  await page.getByRole("heading", { name: `Add ${libGrinder.name}` }).waitFor();
  assert.equal(await page.locator("#ge-name").inputValue(), libGrinder.name);
  assert.match(await page.getByTestId("ai-draft-note").innerText(), /filled in from the Brewlab library/, "the draft's note comes with the library entry");
  assert.equal(await page.getByTestId("ai-draft-discard").count(), 1, "and Start over");
  const entry = await get(`catalog/gear/${libGrinder.id}`);
  if (entry.rangeInfo?.source) assert.equal(await page.locator("#ge-source").inputValue(), entry.rangeInfo.source, "the cited source comes with it");
  const gearBefore = new Set((await get("gear")).map((g) => g.id));
  assert.equal(gearBefore.size, gearCount, "nothing added before Save");
  // An edit made before Back is still saved after reopening (the editor reopens with it).
  await page.locator("#ge-name").fill("Assistant library grinder");
  await page.getByRole("button", { name: "Back", exact: true }).last().click();
  await page.getByRole("button", { name: `Review ${libGrinder.name} from the library` }).click();
  assert.equal(await page.locator("#ge-name").inputValue(), "Assistant library grinder");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("heading", { name: `Add ${libGrinder.name}` }).waitFor({ state: "detached" });
  const libInstalled = (await get("gear")).filter((g) => !gearBefore.has(g.id));
  assert.equal(libInstalled.length, 1, "Save installs one copy");
  const added = libInstalled[0]; made.push(["gear", added.id]);
  assert.equal(added.catalogId, libGrinder.id);
  assert.equal(added.name, "Assistant library grinder", "the edit made before Back was saved");
  assert.equal((await get("gear")).length, gearCount + 1);
  assert.deepEqual(added.grindRanges.methods, entry.grindRanges.methods, "installed from the library with its ranges");
  await page.waitForFunction(() => document.querySelectorAll("[role=dialog]").length === 1);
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
  // A change to an existing bag opens its own editor with the change filled in.
  await send("Change the price", `Review changes to ${sized.name}`);
  const priceLine = `Price: ${sized.price == null ? "—" : `$${Number(sized.price).toFixed(2)}`} → $21.50`;
  assert.equal(await page.getByTestId("assistant-changes").last().innerText(), priceLine, "the chat says what the change changes");
  await page.getByRole("button", { name: `Review changes to ${sized.name}` }).click();
  assert.equal(await page.getByTestId("ai-draft-changes").innerText(), priceLine, "…and so does the editor");
  assert.equal(await page.locator("#bf-name").inputValue(), sized.name);
  assert.match(await page.getByTestId("ai-draft-note").innerText(), /suggested changes are filled in/);
  await page.getByRole("button", { name: "Save bag" }).click();
  await page.getByText("Bag updated", { exact: true }).waitFor();
  await page.locator(".assistant-saved", { hasText: "Coffee saved" }).nth(1).waitFor();
  await page.waitForFunction(() => document.querySelectorAll("[role=dialog]").length === 1);
  assert.equal((await get(`inventory/${sized.id}`)).price, 21.5, "the existing bag was changed, not copied");
  assert.equal((await get("inventory")).length, before.inventory + 1);
  // A changed grinder with no setting given: the old dial number is converted (or left empty), never carried over.
  await send("Switch its grinder", `Review changes to ${switched.name}`);
  await page.getByRole("button", { name: `Review changes to ${switched.name}` }).click();
  assert.equal(await page.locator("#re-grinder").inputValue(), other.id);
  const conv = convertSetting(switched.grindSetting, grinders.find((g) => g.id === switched.grinderId), other, switched.method);
  const shown = await page.locator("#re-grind").inputValue();
  assert.equal(shown === "" ? null : Number(shown), conv.ok ? Math.round(conv.value * 100) / 100 : null, `${switched.grindSetting} on the old grinder, converted for ${other.name}`);
  await page.getByRole("button", { name: "Back", exact: true }).last().click();
  await page.waitForFunction(() => document.querySelectorAll("[role=dialog]").length === 1);
  // A coffee that isn't in the Stash comes as a custom name in the one Coffee selector.
  await send("A recipe for a guest coffee", "Review recipe");
  await page.getByRole("button", { name: "Review recipe" }).last().click();
  assert.equal(await page.locator("#re-bag").inputValue(), "custom");
  assert.equal(await page.locator("#re-coffee").inputValue(), "Guest coffee");
  await page.getByRole("button", { name: "Back", exact: true }).last().click();
  await page.waitForFunction(() => document.querySelectorAll("[role=dialog]").length === 1);
  // An action is one tap, and nothing happens until then.
  const left = (await get(`inventory/${sized.id}`)).remainingG;
  await send("I used some", `Use 15 g of ${sized.name}`);
  assert.equal((await get(`inventory/${sized.id}`)).remainingG, left, "not before the tap");
  await page.getByRole("button", { name: `Use 15 g of ${sized.name}` }).click();
  await page.getByText(`✓ Used 15 g of ${sized.name}`).waitFor();
  assert.equal((await get(`inventory/${sized.id}`)).remainingG, left - 15);
  // Caffeine from a drink not brewed here, the same way; it shows in the Brew Log.
  await send("Log a tall latte", "Add caffeine: Tall latte, Example Café · 75 mg");
  assert.equal((await get("caffeine-drinks")).length, 0, "not before the tap");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/assistant-caffeine.png` });
  await page.getByRole("button", { name: /Confirm: Add caffeine/ }).click(); await page.getByText("✓ Caffeine added: Tall latte").waitFor();
  const [had] = await get("caffeine-drinks"); assert.equal(had.mg, 75); assert.equal(new Date(had.drankAt).toString(), new Date("2024-03-02T08:15").toString());
  await fetch(`${base}/api/caffeine-drinks/${had.id}`, { method: "DELETE" });
  // Several drafts in one reply, each with its own button.
  await send("Log two brews", "Review brew: Second test coffee");
  assert.equal(await page.getByRole("button", { name: /^Review brew: (First|Second) test coffee/ }).count(), 2);
  // A water recipe draft, with Brewlab's own additive.
  await send("Make a water", "Review water");
  await page.getByRole("button", { name: "Review water" }).click();
  assert.equal(await page.locator("#wr-name").inputValue(), "Assistant test water");
  await page.locator('#wr-add-0 option[value="epsom-salt"]').waitFor({ state: "attached" });
  assert.equal(await page.locator("#wr-add-0").inputValue(), "epsom-salt");
  await page.getByRole("button", { name: "Save water" }).click();
  await page.getByText("✓ Water saved").waitFor();
  await page.waitForFunction(() => document.querySelectorAll("[role=dialog]").length === 1);
  const newWater = (await get("water")).find((w) => w.name === "Assistant test water"); made.push(["water", newWater.id]);
  assert.ok(newWater.hardness.gh > 0, "hardness comes from the library's strengths");
  page.once("dialog", (d) => { assert.match(d.message(), /Start a new conversation/); d.accept(); });
  await page.getByRole("button", { name: "New conversation" }).click();
  assert.equal(await page.locator(".assistant-message").count(), 0, "New conversation clears the thread");
  await page.getByRole("heading", { name: "What would you like to brew?" }).waitFor();
  // The same action in a new conversation is a new use: it isn't mistaken for a retry of the first one.
  await send("I used some", `Use 15 g of ${sized.name}`);
  await page.getByRole("button", { name: `Use 15 g of ${sized.name}` }).click();
  await page.getByText(`✓ Used 15 g of ${sized.name}`).waitFor();
  assert.equal((await get(`inventory/${sized.id}`)).remainingG, left - 30, "both uses count");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "New conversation" }).click();
  await page.getByRole("heading", { name: "What would you like to brew?" }).waitFor();
  await page.locator("#assistant-message").fill("Log a brew");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByRole("button", { name: "Review brew" }).waitFor();
  // Closing keeps the conversation (no question), and opening continues it, also after a reload, with an unsent message.
  let asked = 0; const countDialogs = () => { asked++; }; page.on("dialog", countDialogs);
  await page.getByRole("button", { name: "Back", exact: true }).last().click();
  await page.getByTestId("assistant").waitFor({ state: "detached" });
  page.off("dialog", countDialogs); assert.equal(asked, 0, "closing a kept conversation doesn't ask");
  await page.getByRole("button", { name: "Brewlab assistant" }).click();
  await page.getByRole("button", { name: "Review brew" }).waitFor();
  await page.getByTestId("assistant-continued").waitFor();
  await page.locator("#assistant-message").fill("Half typed");
  await page.waitForTimeout(600);
  await page.reload();
  await page.getByRole("button", { name: "Brewlab assistant" }).click();
  await page.getByRole("button", { name: "Review brew" }).waitFor();
  assert.equal(await page.locator("#assistant-message").inputValue(), "Half typed", "an unsent message is kept too");
  // New conversation clears it for good.
  page.once("dialog", (d) => { assert.match(d.message(), /Start a new conversation/); d.accept(); });
  await page.getByTestId("assistant-continued").getByRole("button", { name: "New conversation" }).click();
  await page.getByRole("heading", { name: "What would you like to brew?" }).waitFor();
  assert.equal(await page.locator("#assistant-message").inputValue(), "");
  await page.getByRole("button", { name: "Back", exact: true }).last().click();
  await page.getByTestId("assistant").waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Brewlab assistant" }).click();
  await page.getByRole("heading", { name: "What would you like to brew?" }).waitFor();
  assert.equal(await page.getByTestId("assistant-continued").count(), 0);
  await page.getByRole("button", { name: "Back", exact: true }).last().click();
  await page.getByTestId("assistant").waitFor({ state: "detached" });
  // Ask the assistant about a bag: it opens about that bag, and the request says so (and which page).
  await page.getByTestId(`bag-${sized.id}`).getByRole("button", { name: `More actions for ${sized.name}` }).click();
  await page.getByRole("menuitem", { name: "Ask the assistant…" }).click();
  assert.match(await page.getByTestId("assistant-about").innerText(), new RegExp(sized.name));
  await page.locator("#assistant-message").fill("Is it resting?");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByText("It's in its peak window.").waitFor();
  assert.deepEqual(bodies.at(-1).focus, { kind: "bag", id: sized.id }); assert.equal(bodies.at(-1).page, "#/brew/stash");
  assert.equal(await page.getByTestId("assistant-lookups").innerText(), `Looked at bag: ${sized.name}`, "a streamed reply is read to the end");
  await page.getByRole("button", { name: `Stop asking about ${sized.name}` }).click();
  assert.equal(await page.getByTestId("assistant-about").count(), 0);
  await page.getByRole("button", { name: "Back", exact: true }).last().click();
  await page.getByTestId("assistant").waitFor({ state: "detached" });
  // The other ways in: a brew's details, a recipe, and Brew setup (with what's on screen).
  const closeAssistant = async () => { await page.getByRole("button", { name: "Back", exact: true }).last().click(); await page.getByTestId("assistant").waitFor({ state: "detached" }); };
  await page.goto(`${base}/#/brew/log`);
  await page.getByTestId("brew-details-open").first().click();
  await page.getByTestId("ask-brew").click();
  assert.match(await page.getByTestId("assistant-about").innerText(), /your brew of/);
  await closeAssistant();
  await page.getByRole("button", { name: "Back to Log" }).click(); // the brew's page
  await page.goto(`${base}/#/brew/recipes`);
  const card = page.locator('[data-testid^="recipe-"]').filter({ has: page.getByTestId("recipe-toggle") }).first();
  const recipeName = await card.locator(".row-title").innerText();
  await card.getByTestId("recipe-toggle").click();
  await card.getByRole("button", { name: /^More actions for / }).click(); // in the recipe's ⋯ menu
  await page.getByRole("menuitem", { name: "Ask the assistant" }).click();
  assert.match(await page.getByTestId("assistant-about").innerText(), new RegExp(recipeName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  await closeAssistant();
  await card.getByTestId("recipe-brew").click();
  await page.getByTestId("ask-setup").click();
  assert.match(await page.getByTestId("assistant-about").innerText(), /Brew setup/);
  // A kept conversation may already hold replies: wait for one more, not for "a" reply (two would break a strict locator).
  const repliesBefore = await page.locator(".assistant-message.assistant").count(), sentBefore = bodies.length;
  await page.locator("#assistant-message").fill("Should I grind finer?");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.waitForFunction((n) => document.querySelectorAll(".assistant-message.assistant").length > n, repliesBefore);
  assert.ok(bodies.length > sentBefore, "the question was sent");
  const setupFocus = bodies.at(-1).focus;
  assert.equal(setupFocus.kind, "setup"); assert.ok(setupFocus.setup.doseG > 0, "what's on screen goes with it");
  await closeAssistant();
  await page.getByRole("button", { name: "Back", exact: true }).last().click();
  await page.goto(`${base}/#/more/settings/discover`);
  const toggle = page.getByTestId("assistant-settings").getByRole("switch", { name: "Brewlab assistant" });
  await toggle.uncheck();
  await page.waitForFunction(() => !document.querySelector('[aria-label="Brewlab assistant"].assistant-button'));
  await page.reload();
  assert.equal(await page.locator(".assistant-button").count(), 0, "the setting persists");
  await toggle.check();
  await page.locator(".assistant-button").waitFor();
  // Don't keep: closing with something typed asks, and the assistant opens empty again.
  const keep = page.getByTestId("assistant-settings").getByRole("group", { name: "Keep the assistant conversation" });
  await keep.getByRole("button", { name: "Don't keep" }).click();
  await keep.getByRole("button", { name: "Don't keep", pressed: true }).waitFor();
  await page.locator(".assistant-button").click();
  await page.locator("#assistant-message").fill("Not kept");
  page.once("dialog", (d) => { assert.match(d.message(), /hasn't been sent/); d.accept(); });
  await page.getByRole("dialog").last().getByRole("button", { name: "Back", exact: true }).click();
  await page.getByTestId("assistant").waitFor({ state: "detached" });
  await page.locator(".assistant-button").click();
  assert.equal(await page.locator("#assistant-message").inputValue(), "", "nothing kept");
  await page.getByRole("button", { name: "Back", exact: true }).last().click();
  await keep.getByRole("button", { name: "7 days" }).click();
  await keep.getByRole("button", { name: "7 days", pressed: true }).waitFor();
  console.log("Header assistant, draft, change, action, water and Ask-about flows passed.");
} finally {
  await fetch(`${base}/api/inventory/${sized?.id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ price: original?.price ?? null }) }).catch(() => {});
  if (original?.remainingG != null && original.remainingG >= 0) await fetch(`${base}/api/inventory/${sized.id}/remaining`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ remainingG: original.remainingG }) }).catch(() => {}); for (const [path, id] of made.reverse()) await fetch(`${base}/api/${path}/${id}`, { method: "DELETE" }); await browser.close(); }
