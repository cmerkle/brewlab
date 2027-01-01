// Guests in "Who drank this?": with and without a household, a part each, only for them, what wasn't drunk, and what Insights counts.
//   BASE=http://localhost:3103 node guests.mjs (an install with demo data; SHOTS=<folder> keeps pictures)
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
const base = process.env.BASE ?? "http://127.0.0.1:3175";
const api = async (method, path, body) => (await fetch(`${base}/api/${path}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) })).json();
const browser = await chromium.launch(), page = await (await browser.newContext({ ...devices["iPhone 13"], viewport: { width: 466, height: 678 } })).newPage();
let n = 0; const ok = (yes, what) => { assert.ok(yes, what); console.log("✓", what); n++; };
const shot = async (name) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };
const last = async () => (await api("GET", "brews")).sort((a, b) => b.id - a.id)[0];
const save = async () => { await page.getByRole("button", { name: "Save brew" }).click(); await page.waitForFunction(() => !document.querySelector("[role=dialog]")); };
const fill = async (id, v) => { await page.fill(id, v); await page.locator(id).blur(); };
const even = async () => { await page.getByTestId("drank-even").click(); await page.waitForFunction(() => document.querySelector("#bl-drank").value && document.querySelector("#bl-drank-guests").value); await page.waitForTimeout(50); };
const newLog = async () => {
  await page.goto(`${base}/#/brew/log`); await page.reload();
  await page.getByRole("button", { name: "Add to your log" }).click(); await page.getByTestId("add-new").dispatchEvent("click");
  await fill("#bl-dose", "60"); await fill("#bl-water", "1000");
};
try {
  const recipe = await api("POST", "recipes", { name: "Party Pot", method: "batch", doseG: 60, waterG: 1000, steps: [] });
  await newLog();
  const who = page.getByTestId("who-drank");
  ok(/You/.test(await who.innerText()) && await page.getByTestId("guests").innerText() === "0" && await page.getByTestId("guests-less").isDisabled(), "without a household: you, and no guests");
  await page.getByTestId("guests-more").click(); await page.getByTestId("guests-more").click();
  ok(await page.getByTestId("guests").innerText() === "2" && await page.getByText("2 guests together").isVisible(), "two guests, one amount for both");
  await even();
  const [mine, theirs] = [await page.inputValue("#bl-drank"), await page.inputValue("#bl-drank-guests")].map(Number);
  ok(theirs === mine * 2 && !/wasn't drunk/.test(await page.getByTestId("drank-hint").innerText()), `split evenly: a third each (${mine} and ${theirs} ml)`);
  await fill("#bl-drank", "200"); await fill("#bl-drank-guests", "300");
  ok(/wasn't drunk/.test(await page.getByTestId("drank-hint").innerText()), "less than it makes: it says about how much wasn't drunk");
  await who.scrollIntoViewIfNeeded(); await shot("1-form");
  await save();
  const a = await last();
  ok(a.guests === 2 && a.guestMl === 300 && a.drankMl === 200 && a.usedShare === 1 && Math.abs(a.share - 1 / 3) < 1e-9, "saved: your cup a third, the coffee all yours");
  ok(/You and 2 guests/.test(await page.getByTestId(`brew-${a.id}`).innerText()), "the log says who it was for");
  await shot("2-log");
  await page.goto(`${base}/#/brew/log/brew-${a.id}`);
  ok(/You[\s\S]*200 ml[\s\S]*2 guests[\s\S]*300 ml/.test(await page.getByTestId("brew-page-others").innerText()), "its page lists you and them");
  await page.getByTestId("brew-page-others").scrollIntoViewIfNeeded(); await shot("3-page");
  await page.getByTestId("brew-rate").click(); await page.locator("#bd-drank").waitFor();
  ok(!/wasn't drunk|you drank it all/.test(await page.getByRole("dialog").innerText()), "rating it: the guests' part isn't taken for coffee nobody drank");
  await page.getByRole("button", { name: "Back", exact: true }).click(); await page.locator("#bd-drank").waitFor({ state: "detached" });

  // Only for them.
  await page.getByRole("button", { name: "More actions for this brew" }).click(); await page.getByTestId("edit-brew").dispatchEvent("click");
  await page.locator("#bl-dose").waitFor();
  ok(await page.getByTestId("guests").innerText() === "2" && await page.inputValue("#bl-drank-guests") === "300", "Edit brew has them");
  await page.getByTestId("who-drank-me").uncheck();
  ok(await page.getByText("Rating", { exact: true }).count() === 0 && await page.getByRole("button", { name: "Save brew" }).isEnabled(), "unticked: nothing of yours to rate");
  await page.getByTestId("guests-less").click();
  await page.getByTestId("guests-less").click();
  ok(await page.getByRole("button", { name: "Save brew" }).isDisabled() && await page.getByTestId("who-drank-none").isVisible(), "nobody at all can't be saved");
  await page.getByTestId("guests-more").click(); await fill("#bl-drank-guests", "500");
  ok(/How much did the guest drink\?/.test(await page.getByTestId("drank").innerText()) && await page.getByTestId("drank-even").count() === 0 && !/even share|caffeine/.test(await page.getByTestId("drank-hint").innerText()), "one amount to give: nothing to split");
  await shot("4-only-guest"); await page.locator("#bl-drank-guests").fill(""); await page.locator("#bl-drank-guests").blur();
  await page.getByRole("button", { name: "Save brew" }).click(); await page.getByText("Brew saved").waitFor();
  const b = await last();
  ok(b.id === a.id && b.guests === 1 && b.guestMl === null && b.brewerDrank === false && b.rating === null && b.usedShare === 1, "made for a guest");
  await page.goto(`${base}/#/brew/log`); await page.reload();
  ok(/Made for a guest/.test(await page.getByTestId(`brew-${a.id}`).innerText()), "and the log says so");
  ok(await page.getByTestId(`brew-${a.id}`).getByRole("button", { name: "Rate", exact: true }).count() === 0, "with nothing to rate");
  await page.goto(`${base}/#/brew/insights/overview`);
  await page.getByTestId("chart-cost").getByText(/cups you drank, guests' cups, and Use coffee taps/).waitFor();
  ok(/Your share of brew doses and your guests’/.test(await page.getByTestId("chart-cum-grams").innerText()), "Insights says guests' coffee is in Coffee used and its cost");
  await page.getByTestId("chart-cost").scrollIntoViewIfNeeded(); await shot("7-insights");
  await page.goto(`${base}/#/brew/log/brew-${a.id}`);
  ok(await page.getByTestId("brew-rate").innerText() === "Notes" && await page.getByText("Not rated yet").count() === 0, "nor on its page: Notes instead");
  await page.getByTestId("brew-rate").click();
  ok(/^You didn't drink this one, so there's no rating of yours/.test(await page.getByTestId("brew-not-drunk").innerText()), "and its notes say why"); await shot("6-notes");
  await page.getByRole("button", { name: "Back", exact: true }).click(); await page.goto(`${base}/#/brew/log`); await page.reload();

  // A duplicate starts without them, with you ticked.
  await page.getByTestId(`brew-${a.id}`).getByRole("button", { name: /More actions/ }).click();
  await page.getByRole("menuitem", { name: /Duplicate/ }).dispatchEvent("click"); await page.locator("#bl-dose").waitFor();
  ok(await page.getByTestId("guests").innerText() === "0" && await page.getByTestId("who-drank-me").isChecked(), "a duplicate starts with just you");
  page.once("dialog", (d) => d.accept()); await page.getByRole("button", { name: "Cancel" }).click();

  // After brewing, kept through a reload.
  await page.goto(`${base}/#/brew/recipes`); await page.getByTestId(`recipe-${recipe.id}`).getByTestId("recipe-brew").click();
  await page.getByRole("button", { name: "Log brew", exact: true }).click(); await page.locator("#lg-dose").waitFor();
  await page.getByTestId("guests-more").click(); await fill("#lg-drank-guests", "250");
  await page.waitForTimeout(200); await page.reload(); await page.locator("#lg-dose").waitFor();
  ok(await page.getByTestId("guests").innerText() === "1" && await page.inputValue("#lg-drank-guests") === "250", "a brew's log keeps them when the page reloads");
  await page.getByRole("button", { name: "Save brew" }).click(); await page.getByText(/Brew saved to the log/).waitFor();
  ok((await last()).guestMl === 250, "and saves them");
  ok(await page.getByText(/mg of caffeine today/).count() === 1, "saying what your caffeine comes to today");
  // Leaving the log form asks first once a guest is in it.
  await page.goto(`${base}/#/brew/recipes`); await page.reload(); await page.getByTestId(`recipe-${recipe.id}`).getByTestId("recipe-brew").click();
  await page.getByRole("button", { name: "Log brew", exact: true }).click(); await page.locator("#lg-dose").waitFor(); await page.getByTestId("guests-more").click();
  let asked = ""; page.removeAllListeners("dialog"); page.once("dialog", (d) => { asked = d.message(); void d.dismiss(); }); await page.getByRole("button", { name: "Discard", exact: true }).click();
  ok(/Discard this brew/.test(asked) && await page.getByTestId("guests").innerText() === "1", "leaving the log asks before dropping a guest");
  page.once("dialog", (d) => d.accept()); await page.getByRole("button", { name: "Discard", exact: true }).click(); await page.locator("#lg-dose").waitFor({ state: "detached" });
  // One you didn't drink adds none, so it doesn't bring it up.
  await page.goto(`${base}/#/brew/recipes`); await page.reload(); await page.getByTestId(`recipe-${recipe.id}`).getByTestId("recipe-brew").click();
  await page.getByRole("button", { name: "Log brew", exact: true }).click(); await page.locator("#lg-dose").waitFor();
  await page.getByTestId("guests-more").click(); await page.getByTestId("who-drank-me").uncheck();
  await page.getByRole("button", { name: "Save brew" }).click(); await page.getByText(/Brew saved to the log/).waitFor();
  ok(await page.getByText(/mg of caffeine/).count() === 0 && (await last()).brewerDrank === false, "a brew you didn't drink says nothing about your caffeine");

  // A coffee only ever brewed for guests: used, but no cup of yours on its page or in Insights.
  const bag = await api("POST", "inventory", { name: "Guest Lot", price: 25, amountG: 250, origin: "Peru" });
  await api("POST", "brews", { inventoryId: bag.id, doseG: 60, waterG: 1000, method: "batch", guests: 2, brewerDrank: false });
  await page.goto(`${base}/#/brew/stash/bag-${bag.id}`); await page.reload(); await page.getByTestId("coffee-used").waitFor();
  ok(/60\s*g/.test(await page.getByTestId("coffee-used").innerText()) && await page.getByTestId("coffee-cost").count() === 0 && await page.getByTestId("coffee-cups-left").count() === 0 && await page.getByTestId("coffee-dial-in").count() === 0, "its page: 60 g used, no cost per cup, nothing to rate");
  await shot("8-coffee");
  await page.goto(`${base}/#/brew/insights/coffee`); await page.getByRole("combobox", { name: "Your coffee charts count" }).selectOption("grams");
  const origins = page.getByTestId("chart-coffee-origin"); await origins.getByRole("button", { name: "Table" }).click();
  ok(/Brews/.test(await origins.innerText()) && !/Cups/.test(await origins.innerText()), "coffee used counts brews, not cups");
  await api("DELETE", `inventory/${bag.id}`);

  // With a household: beside its people.
  await page.route("**/api/auth/me", async (route) => { const r = await route.fetch(), me = await r.json(); await route.fulfill({ response: r, json: { ...me, signin: true, household: [me.user, { id: 2, name: "Sam", avatar: null, role: "member" }] } }); });
  await newLog(); await who.getByLabel("Sam").check(); await page.getByTestId("guests-more").click();
  await even();
  ok(await page.locator("#bl-drank-2").inputValue() === await page.locator("#bl-drank-guests").inputValue(), "you, Sam and a guest: the same each");
  await who.scrollIntoViewIfNeeded(); await shot("5-household");
  // Three or more read as a list: "You, Sam, and a guest".
  await page.route(/\/api\/brews(\?.*)?$/, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const r = await route.fetch(), [b, ...rest] = await r.json();
    await route.fulfill({ response: r, json: [{ ...b, brewerDrank: true, guests: 1, drinkers: [{ ...b.drinkers?.[0], id: 1, name: "You" }, { id: 2, name: "Sam" }] }, ...rest] });
  });
  await page.goto(`${base}/#/brew/log`); await page.reload();
  const people = page.getByTestId("brew-people").first(); await people.waitFor();
  ok(await people.innerText() === "You, Sam, and a guest", "the log lists you, Sam, and a guest");
  await shot("6-people");
  console.log(`\nAll ${n} checks passed.`);
} catch (e) { await shot("failed"); throw e; } finally { await browser.close(); }
