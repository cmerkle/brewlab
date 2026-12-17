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
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("dialog").waitFor({ state: "detached" });
};
const grams = (page) => page.getByTestId("kpi-grams").locator(".stat-value");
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
  });
  assert.ok(brew.drinkers.some((p) => p.id === memberId));
  await call(member, `/brews/${brew.id}`, "PUT", { rating: 4.5, sliders: { sweetness: 4 } });
  await call(member, `/inventory/${bag.id}/use`, "POST", { grams: 6 });

  const p = await member.newPage();
  p.setDefaultTimeout(8000);
  await p.goto("/#/brew/insights");
  await p.getByRole("button", { name: period }).click();
  assert.equal(await made(p).textContent(), "0");
  assert.equal(await p.getByTestId("chart-timeline").locator(".hit[role=button]").count(), 0);
  await waitText(p.getByTestId("chart-when"), "No brews in this period.");
  await waitText(grams(p), "18 g");
  await waitText(p.getByTestId("kpi-cup-cost"), "$1.20");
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
    assert.equal(await details(p).locator(".taste-cup").count(), 1);
    await back(p);
  }

  await tab(p, "Taste");
  await waitText(p.getByTestId("taste-stats").locator(".stat-value").first(), "1");
  await tab(p, "Brewing");
  await waitText(p.getByTestId("taste-stats").locator(".stat-value").first(), "1");
  await tab(p, "Coffee");
  const origins = p.getByTestId("chart-coffee-origin");
  const choose = (name) => p.getByRole("group", { name: "Your coffee as" }).getByRole("button", { name }).click();
  await choose("Donut");
  const slice = origins.locator(".donut-slice").and(p.getByRole("button", { name: originMark }));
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
  await origins.locator(".donut").waitFor();
  assert.equal(await p.getByRole("dialog").count(), 0, "Back returns directly to Insights");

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
  await a.getByTestId("chart-when").locator('[role="button"]').tap();
  await waitText(details(a), "North Slope");
  assert.equal(await details(a).locator(".taste-cup").count(), 1);
  await details(a).getByRole("button", { name: /North Slope/ }).click();
  await a.getByTestId("brew-details").waitFor();
  await back(a);
  await tab(a, "Gear");
  const brewers = a.getByTestId("chart-brewers");
  await a.getByRole("group", { name: "Gear and recipes by" }).getByRole("button", { name: "Coffee used" }).click();
  const gearMark = brewers.locator(".barlist-mark[role=button]");
  assert.match(await gearMark.getAttribute("aria-label"), /21 g/);
  await gearMark.press("Enter");
  await waitText(details(a), "North Slope");
  await back(a);
  const fromPat = await call(admin, `/brews?who=${memberId}`);
  assert.deepEqual(fromPat.map((b) => [b.id, b.mine]), [[own.id, false], [brew.id, false]]);
  const whole = await call(admin, "/brews?who=household");
  assert.equal(whole.length, demo.length + 2);
  console.log("✓ Viewing Pat uses Pat's brew ownership. Gear uses the full dose, and the household lists each brew once.");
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
