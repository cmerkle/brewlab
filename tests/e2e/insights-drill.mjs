// Run on a disposable install with demo data and sign-in off.
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";

const base = process.env.BASE ?? "http://127.0.0.1:3502";
const browser = await chromium.launch();
const admin = await browser.newContext({ ...devices["iPhone 13"], baseURL: base });
const member = await browser.newContext({ ...devices["iPhone 13"], baseURL: base });
const creds = { username: "morgan", password: "morgan-password" };
const pat = { username: "pat", password: "pat-password" };
const call = async (ctx, path, method = "GET", data) => {
  const r = await ctx.request.fetch(`/api${path}`, { method, data, headers: { "sec-fetch-site": "same-origin" } });
  assert.ok(r.ok(), `${method} ${path}: ${await r.text()}`);
  return r.json();
};
const period = "7 days";
const waitText = (locator, text) => locator.filter({ hasText: text }).waitFor();
const tab = (page, name) => page.getByTestId("insights-tabs").getByRole("link", { name, exact: true }).click();
const details = (page) => page.getByTestId("insights-drill");
const back = async (page) => {
  await page.getByRole("dialog").getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("dialog").waitFor({ state: "detached" });
};
const grams = (page) => page.getByTestId("kpi-grams").locator(".num");
const made = (page) => page.getByTestId("hero-brews");
const who = (page, name) => page.getByTestId("insights-who").getByRole("button", { name, exact: true });
const originMark = /^Ethiopia:.*Open details/;
let memberId;
let enabled = false;

try {
  const demo = await call(admin, "/brews");
  assert.ok(demo.length, "needs demo data");
  assert.equal((await call(admin, "/auth/me")).signin, false);
  await call(admin, "/auth/enable", "POST", { ...creds, name: "Morgan" });
  enabled = true;
  const user = await call(admin, "/users", "POST", { ...pat, name: "Pat" });
  memberId = user.id;
  const { settings: { sharing } } = await call(admin, "/setup");
  await call(admin, "/settings", "PUT", { sharing: { ...sharing, insights: true } });
  await call(admin, "/auth/me/welcomed", "POST");
  await call(member, "/auth/login", "POST", pat);
  await call(member, "/auth/me/welcomed", "POST");

  const today = new Date();
  const date = new Date(today.getTime() - today.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  const bag = await call(admin, "/inventory", "POST", {
    name: "Twin Hills", amountG: 250, price: 25, purchaseDate: date,
    components: [{ origin: "Ethiopia" }, { origin: "Kenya" }],
  });
  const brew = await call(admin, "/brews", "POST", {
    inventoryId: bag.id, doseG: 24, waterG: 384, brewedAt: today.toISOString(),
    drinkers: [memberId], brewerDrank: true, brewerId: demo[0].brewerId, method: demo[0].method,
    rating: 3, sliders: { sweetness: 2 },
  });
  assert.ok(brew.drinkers.some((p) => p.id === memberId));
  await call(member, `/brews/${brew.id}`, "PUT", { rating: 4.5, sliders: { sweetness: 4 } });
  await call(member, `/inventory/${bag.id}/use`, "POST", { grams: 6 });

  const p = await member.newPage();
  p.setDefaultTimeout(8000);
  async function caffeineHelp(scope, limit = false) {
    const title = "How caffeine is estimated";
    const button = scope.getByRole("button", { name: title });
    await button.click();
    const dialog = p.getByRole("dialog", { name: title });
    await waitText(dialog, "12 mg/g for Arabica");
    await waitText(dialog, "Who drank this?");
    if (limit) await waitText(dialog, "Your daily limit is a personal reference");
    await dialog.getByRole("button", { name: "Back", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
  }
  await p.goto("/#/more/settings/brewing-caffeine");
  const limit = p.getByTestId("caffeine-limit-settings");
  await caffeineHelp(limit, true);
  await limit.getByLabel("Daily limit").fill("275");
  await limit.getByLabel("Daily limit").blur();
  await p.waitForFunction(async () => { const s = await (await fetch("/api/settings")).json(); return (s.settings ?? s).dailyCaffeineLimitMg === 275; });
  await p.goto("/#/brew/insights");
  await p.getByRole("button", { name: period }).click();
  assert.equal(await made(p).textContent(), "0");
  assert.equal(await p.getByTestId("chart-timeline").locator(".hit[role=button]").count(), 0);
  await waitText(p.getByTestId("chart-when"), "No brews in this period.");
  await waitText(grams(p), "18 g");
  await waitText(p.getByTestId("kpi-cup-cost"), "$1.20");
  const halfMg = Math.round(brew.caffeineMg / 2);
  await waitText(p.getByTestId("caffeine-today"), `${halfMg} / 275\u00a0mg estimated`);
  const average = p.getByTestId("kpi-caffeine");
  await waitText(average.locator(".num"), `${halfMg} mg`); // the first cup logged was today, so the average is over one day
  await waitText(average, `Today · ${halfMg} / 275\u00a0mg`); // the card says today's total against the limit too
  await caffeineHelp(average);
  await average.getByTestId("sparkline").waitFor();
  assert.equal(await made(p).evaluate((value) => getComputedStyle(value.closest(".num-tile")).gridColumnStart), "span 6",
    "Brews made occupies half the headline row");
  await p.getByRole("button", { name: "90 days" }).click();
  const chart = p.getByTestId("chart-caffeine");
  await caffeineHelp(chart);
  const sameGrouping = () => p.waitForFunction(() => {
    const caffeine = document.querySelectorAll('[data-testid="chart-caffeine"] .hit').length;
    const brews = document.querySelectorAll('[data-testid="chart-timeline"] .hit').length;
    return caffeine > 0 && caffeine === brews;
  });
  await chart.getByRole("heading", { name: "Average daily caffeine by week" }).waitFor();
  await sameGrouping();
  await chart.getByRole("button", { name: /mg\/day.*Open details/ }).waitFor();
  await p.getByTestId("insights-unit").getByRole("button", { name: "Month", exact: true }).click();
  await chart.getByRole("heading", { name: "Average daily caffeine by month" }).waitFor();
  await sameGrouping();
  assert.equal(await chart.getByRole("button", { name: /earlier days|later days/i }).count(), 0);
  await waitText(average.locator(".num"), `${halfMg} mg`);
  await p.getByRole("button", { name: period }).click();
  await p.getByTestId("chart-caffeine").getByTestId("column-reference").waitFor();
  await p.getByTestId("chart-caffeine").getByRole("button", { name: new RegExp(`${halfMg} mg.*Open details`) }).click();
  await waitText(details(p), `${halfMg} mg estimated`);
  await caffeineHelp(details(p));
  await back(p);
  await p.goto(`/#/brew/log/brew-${brew.id}`);
  await waitText(p.getByTestId("brew-caffeine"), `${halfMg} mg`);
  await waitText(p.getByTestId("brew-caffeine"), `${Math.round(brew.caffeineMg)} mg in the full brew`);
  await caffeineHelp(p.getByTestId("brew-caffeine"));
  await p.goto("/#/brew/insights");
  console.log("✓ Pat drank 12 g and used 6 g, with no brews made");

  const dialog = p.getByRole("dialog");
  const ratings = p.getByTestId("chart-ratings").getByRole("button", { name: /^4\.5★: 1 cup/ });
  await ratings.focus();
  await p.keyboard.press("Enter");
  await dialog.getByRole("heading", { name: "Brew ratings: 4.5★" }).waitFor();
  assert.equal(await details(p).locator(".taste-cup").count(), 1);
  await back(p);
  assert.ok(await ratings.evaluate((e) => e === document.activeElement), "focus returned to the chart mark");
  for (const [id, name] of [["chart-cum-grams", "Coffee used"], ["chart-cost", "Cost of your coffee"]]) {
    const card = p.getByTestId(id);
    if (id === "chart-cum-grams") {
      await card.getByRole("button", { name: /Use arrow keys/ }).focus();
      await p.keyboard.press("Enter");
      await waitText(details(p), "1 Use coffee tap · 6 g");
      await back(p);
      await card.getByRole("button", { name: "Per day" }).click();
    }
    await card.locator(".hit[role=button]").tap();
    await dialog.getByRole("heading", { name: new RegExp(`^${name} per day:`) }).waitFor();
    await waitText(details(p), "1 Use coffee tap · 6 g");
    await waitText(details(p), "12 g of coffee");
    assert.equal(await details(p).locator(".taste-cup").count(), 1);
    await back(p);
  }

  await tab(p, "Taste");
  await waitText(p.getByTestId("taste-stats").locator(".num").first(), "1");
  await tab(p, "Brewing");
  await waitText(p.getByTestId("taste-stats").locator(".num").first(), "1");
  await tab(p, "Coffee");
  const origins = p.getByTestId("chart-coffee-origin");
  const choose = (name) => p.getByRole("group", { name: "Your coffee as" }).getByRole("button", { name }).click();
  await choose("Donut");
  const slice = origins.locator(".donut-slice").nth(await origins.locator(".donut-legend [role=button]").evaluateAll((els) => els.findIndex((e) => e.getAttribute("aria-label").startsWith("Ethiopia:"))));
  await slice.scrollIntoViewIfNeeded();
  // The middle of a ring slice's bounding box can be in the hole. Tap inside the painted path.
  const point = await slice.evaluate((path) => {
    const r = path.getBoundingClientRect();
    for (let y = r.top + 2; y < r.bottom - 2; y += 3) {
      for (let x = r.left + 2; x < r.right - 2; x += 3) {
        if (document.elementFromPoint(x, y) === path) return { x, y };
      }
    }
    throw new Error("No visible slice to tap");
  });
  await p.touchscreen.tap(point.x, point.y);
  await dialog.getByRole("heading", { name: "Origins: Ethiopia" }).waitFor();
  await waitText(details(p), "100% of cups");
  assert.equal(await details(p).locator(".taste-cup").count(), 1);
  await details(p).getByRole("button", { name: /Twin Hills/ }).click();
  await p.getByTestId(`brew-page-${brew.id}`).waitFor();
  await p.goBack();
  await dialog.getByRole("heading", { name: "Origins: Ethiopia" }).waitFor(); // Back returns to the list it was opened from
  await p.goBack();
  await dialog.waitFor({ state: "detached" });
  await origins.locator(".donut").waitFor();

  await choose("Bars");
  await origins.getByRole("button", { name: originMark }).tap();
  await dialog.getByRole("heading", { name: "Origins: Ethiopia" }).waitFor();
  await waitText(details(p), "1 cup");
  await waitText(details(p), "Twin Hills");
  await back(p);
  await p.getByRole("combobox", { name: "Your coffee charts count" }).selectOption("grams");
  await origins.getByRole("button", { name: originMark }).press("Space");
  await waitText(details(p), "1 Use coffee tap · 6 g");
  await back(p);

  await p.getByRole("combobox", { name: "Your coffee charts count" }).selectOption("all");
  await origins.getByRole("button", { name: /^Kenya:.*Open details/ }).tap();
  await details(p).getByRole("link", { name: "Twin Hills" }).click();
  await p.getByTestId(`coffee-${bag.id}`).waitFor();
  await p.goBack();
  await origins.getByRole("button", { name: originMark }).waitFor();
  console.log("✓ Columns, a running-total point, donut slices and bars open the right items; keyboard and Back work");

  const a = await admin.newPage();
  a.setDefaultTimeout(8000);
  await a.goto("/#/brew/insights");
  await a.getByRole("button", { name: period }).click();
  await who(a, "Pat").click();
  await waitText(grams(a), "18 g");
  assert.equal(await made(a).textContent(), "0");
  const own = await call(member, "/brews", "POST", {
    coffee: "North Slope", doseG: 21, waterG: 336, brewedAt: new Date().toISOString(),
    brewerDrank: false, drinkers: [1], brewerId: demo[0].brewerId, method: demo[0].method,
  });
  await a.reload();
  await waitText(made(a), /^1$/);
  await waitText(grams(a), "18 g");
  await waitText(a.getByTestId("caffeine-today"), `${halfMg} / 275\u00a0mg estimated`);
  await a.getByTestId("chart-when").locator('[role="button"]').tap();
  await waitText(details(a), "North Slope");
  assert.equal(await details(a).locator(".taste-cup").count(), 1);
  await details(a).getByRole("button", { name: /North Slope/ }).click();
  await a.getByTestId("brew-details").waitFor();
  await back(a);
  await tab(a, "Setup");
  const brewers = a.getByTestId("chart-brewers");
  await a.getByRole("group", { name: "What you brew with by" }).getByRole("button", { name: "Coffee brewed" }).click();
  const gearMark = brewers.locator(".barlist-mark[role=button]");
  assert.match(await gearMark.getAttribute("aria-label"), /21 g/);
  await gearMark.press("Enter");
  await waitText(details(a), "North Slope");
  await back(a);
  const fromPat = await call(admin, `/brews?who=${memberId}`);
  assert.deepEqual(fromPat.map((b) => [b.id, b.mine]), [[own.id, false], [brew.id, false]]);
  assert.deepEqual([fromPat[1].rating, fromPat[1].sliders, fromPat[1].share], [4.5, { sweetness: 4 }, 0.5]);
  const whole = await call(admin, "/brews?who=household");
  assert.equal(whole.length, demo.length + 2);
  const combined = whole.find((b) => b.id === brew.id);
  assert.deepEqual([combined.rating, combined.sliders, combined.share], [4, { sweetness: 3 }, 1]);
  assert.deepEqual(combined.drinkers.map((d) => d.rating), [3, 4.5]);
  const drinkerRating = await call(admin, `/brews/${own.id}`, "PUT", { rating: 5, sliders: { strength: 2 } });
  assert.equal(drinkerRating.rating, 5);
  const afterRating = await call(admin, "/brews?who=household");
  assert.deepEqual(afterRating.find((b) => b.id === own.id).sliders, { strength: 2 });
  assert.equal(afterRating.find((b) => b.id === own.id).rating, 5);
  console.log("✓ Viewing Pat uses Pat's own results and brew ownership. Household combines only the people who drank each brew.");

  await who(a, "Household").click();
  await tab(a, "Overview");
  await waitText(a.getByTestId("chart-ratings"), "household brews");
  await waitText(a.getByTestId("kpi-caffeine"), "Per person");
  assert.equal(await a.getByTestId("chart-caffeine").count(), 0, "there is no household-wide caffeine limit");
  await a.getByTestId("chart-ratings").getByRole("button", { name: /^4★:.*brew/ }).click();
  await details(a).getByRole("button", { name: /Twin Hills/ }).click();
  const householdDetails = a.getByTestId("brew-details");
  await householdDetails.getByRole("heading", { name: "Household rating" }).waitFor();
  assert.equal(await a.getByTestId("save-rating").count(), 0);
  assert.equal(await a.getByTestId("remove-from-log").count(), 0);
  await waitText(householdDetails.getByTestId("brew-household"), "Pat · 4.5★");
  await back(a);

  await tab(a, "Coffee");
  await a.getByRole("heading", { name: "Household coffee" }).waitFor();
  await a.getByRole("heading", { name: "Bags in the shared stash" }).waitFor();
  for (const name of ["Taste", "Brewing"]) {
    await tab(a, name);
    await waitText(a.getByTestId("taste-section"), "Each brew combines its drinkers’ ratings and scale answers");
    await waitText(a.getByTestId("taste-stats"), "With scale answers");
  }

  await call(admin, "/settings", "PUT", { sharing: { ...sharing, insights: true, stash: false } });
  await call(member, "/inventory", "POST", { name: "Private Test Lot", price: 37, purchaseDate: date });
  await a.reload();
  await tab(a, "Overview");
  await waitText(a.getByTestId("chart-cum-spend"), "Purchases in your stash");
  await tab(a, "Coffee");
  await a.getByRole("heading", { name: "Bags in your stash" }).waitFor();
  assert.equal(await a.getByTestId("stash-table").getByText("Private Test Lot").count(), 0);
  await call(admin, "/settings", "PUT", { sharing: { ...sharing, insights: false } });
  assert.equal((await member.request.get("/api/brews?who=household")).status(), 403);
  assert.equal((await member.request.get("/api/coffee-uses?who=1")).status(), 403);
  await a.reload();
  await a.getByTestId("chart-best").waitFor();
  assert.equal(await a.getByTestId("insights-who").count(), 0);
  console.log("✓ Shared topics and drill-downs agree across all five tabs. Stash and Insights sharing work independently.");

  const editBag = await call(admin, "/inventory", "POST", { name: "Example Caffeine Lot" });
  const editBrew = await call(admin, "/brews", "POST", { inventoryId: editBag.id, doseG: 20, waterG: 320, method: "pourover" });
  await a.goto(`/#/brew/stash/bag-${editBag.id}`);
  await a.reload();
  await a.getByRole("button", { name: /^More actions for/ }).first().click();
  await a.getByTestId("coffee-edit").dispatchEvent("click");
  const species = a.locator("#bf-species");
  const robusta = (await species.locator("option").allTextContents()).find((label) => /robusta/i.test(label));
  assert.ok(robusta);
  await species.selectOption({ label: robusta });
  await a.getByRole("dialog").getByRole("button", { name: "Save bag", exact: true }).click();
  await waitText(a.getByText("Bag updated", { exact: true }), "Bag updated");
  await a.evaluate((id) => { location.hash = `#/brew/log/brew-${id}`; }, editBrew.id);
  await waitText(a.getByTestId("brew-caffeine").locator(".num"), "396 mg");
  console.log("✓ Editing a bag updates caffeine estimates without reloading the page.");
} finally {
  try {
    if (enabled) {
      if (memberId) await call(admin, `/users/${memberId}`, "DELETE");
      await call(admin, "/auth/disable", "POST", { password: creds.password });
    }
  } finally {
    await browser.close();
  }
}
