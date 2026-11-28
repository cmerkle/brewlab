// Sign-in and the household, end to end, on an install with demo data and sign-in off:
//   BASE=http://localhost:3110 node household.mjs
// The admin turns on sign-in, adds Sam, makes an API token and signs out; Sam signs in, sees the
// shared stash but none of the admin's recipes, can't reach the admin's settings, and signs out.
import { chromium, webkit, devices } from "playwright";

const BASE = process.env.BASE || "http://localhost:3110";
const SHOTS = process.env.SHOTS; // a folder for screenshots, if set
const engine = process.env.BROWSER === "webkit" ? webkit : chromium;
const browser = await engine.launch();
const ctx = await browser.newContext({ ...devices["iPhone 13"] });
const p = await ctx.newPage();
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
let pass = 0, fail = 0;
const check = (ok, msg) => { console.log(`${ok ? "✓" : "✗"} ${msg}`); ok ? pass++ : fail++; };
const shot = async (name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }); };
const settings = async () => {
  await p.goto(`${BASE}/#/more/settings`);
  await p.locator('[data-testid="settings"]').waitFor();
};

try {
  const me0 = await (await fetch(`${BASE}/api/auth/me`)).json();
  if (me0.signin) throw new Error("needs an install with sign-in off");
  const recipes0 = await (await fetch(`${BASE}/api/recipes`)).json();
  const bags0 = (await (await fetch(`${BASE}/api/inventory`)).json()).length;
  if (!recipes0.length || !bags0) throw new Error("needs demo data (POST /api/setup/demo, then /api/setup/complete)");

  // The admin turns sign-in on.
  await settings();
  const card = p.locator('[data-testid="household-card"]');
  await card.scrollIntoViewIfNeeded();
  check(await card.getByText("Sign-in is off").isVisible(), "Settings → Household says sign-in is off");
  await card.getByRole("button", { name: "Turn on sign-in…" }).click();
  await p.getByLabel("Your name").first().fill("Alex");
  await p.getByLabel("Username").fill("alex");
  await p.getByLabel("Password", { exact: true }).fill("alexpassword");
  await p.getByLabel("Password again").fill("alexpasswordX");
  await card.getByRole("button", { name: "Turn on sign-in" }).click();
  check(await card.getByRole("alert").getByText("don't match").waitFor({ timeout: 5000 }).then(() => true, () => false), "mismatched passwords are caught");
  await p.getByLabel("Password again").fill("alexpassword");
  await shot("household-enable");
  await Promise.all([p.waitForEvent("load"), card.getByRole("button", { name: "Turn on sign-in" }).click()]);
  await p.locator('[data-testid="settings"]').waitFor();
  const you = p.locator('[data-testid="you-card"]');
  await you.waitFor();
  check(await you.getByText("Signed in as Alex").isVisible(), "the admin stays signed in after turning it on");
  check((await (await fetch(`${BASE}/api/recipes`)).status) === 401, "the API needs sign-in now");

  // Add Sam.
  const people = p.locator('[data-testid="people-card"]');
  await people.scrollIntoViewIfNeeded();
  await people.getByRole("button", { name: "Add someone…" }).click();
  const form = p.locator('[data-testid="add-person-form"]');
  await form.getByLabel("Name", { exact: true }).fill("Sam");
  await form.getByLabel("Username").fill("sam");
  await form.getByLabel("Password").fill("samspassword");
  await shot("household-add");
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await people.getByText("Sam", { exact: true }).waitFor();
  check(await people.getByText("sam · member").isVisible(), "Sam is in the household as a member");
  await shot("household-people");

  // An API token, shown once.
  const tokens = p.locator('[data-testid="tokens-card"]');
  await tokens.scrollIntoViewIfNeeded();
  await tokens.getByLabel("New token for").fill("nightly backup");
  await tokens.getByRole("button", { name: "Make a token" }).click();
  const tok = (await tokens.locator('[data-testid="new-token"] code').first().textContent())?.trim() ?? "";
  check(/^blt_/.test(tok), "a new token is shown once");
  const r = await fetch(`${BASE}/api/backups`, { method: "POST", headers: { authorization: `Bearer ${tok}` } });
  check(r.status === 200, "the token works for a backup from a script");
  await shot("household-token");

  // Sharing: Insights on; share one of the admin's recipes.
  const sharing = p.locator('[data-testid="sharing-card"]');
  await sharing.scrollIntoViewIfNeeded();
  check(await sharing.getByRole("group", { name: "Share recipes" }).getByRole("button", { name: "Recipe by recipe" }).getAttribute("aria-pressed") === "true", "recipes are shared recipe by recipe by default");
  await sharing.getByRole("group", { name: "Share Insights" }).getByRole("button", { name: "Shared" }).click();
  await p.waitForFunction(async () => (await (await fetch("/api/setup")).json()).settings.sharing.insights === true);
  check(true, "the admin shares Insights");
  await shot("household-sharing");
  await p.goto(`${BASE}/#/brew/recipes`);
  const first = p.locator('[data-testid^="recipe-"]').filter({ has: p.locator('[data-testid="recipe-toggle"]') }).first();
  const sharedName = (await first.locator(".row-title").textContent())?.trim();
  await first.locator('[data-testid="recipe-toggle"]').click();
  await first.locator('[data-testid="recipe-share"]').click();
  await first.getByText("shared", { exact: false }).first().waitFor();
  check(true, `the admin shares "${sharedName}"`);

  // Who drank this: the admin logs a brew for both of them.
  await p.goto(`${BASE}/#/brew/log`);
  await p.getByRole("button", { name: "Log a brew manually" }).click();
  const bf = p.locator('[data-testid="brew-form"]');
  await bf.getByLabel("Coffee (g)").fill("20");
  await bf.locator("#bl-water").fill("320");
  const who = bf.locator('[data-testid="who-drank"]');
  check(await who.isVisible(), "logging a brew asks who drank it");
  await who.getByLabel("Sam").check();
  await shot("who-drank");
  await p.getByRole("button", { name: "Save brew" }).click();
  await p.locator('[data-testid="brew-people"]').first().waitFor();
  check((await p.locator('[data-testid="brew-people"]').first().textContent()).includes("For you and Sam"), "the log says who it was for");

  // Sign out → the sign-in screen.
  await settings();
  await you.scrollIntoViewIfNeeded();
  await Promise.all([p.waitForEvent("load"), you.getByRole("button", { name: "Sign out", exact: true }).click()]);
  await p.locator('[data-testid="signin"]').waitFor();
  check(true, "signing out shows the sign-in screen");
  await p.getByLabel("Username").fill("sam");
  await p.getByLabel("Password").fill("wrong-password");
  await p.getByRole("button", { name: "Sign in" }).click();
  check(await p.getByRole("alert").getByText("don't match").waitFor({ timeout: 5000 }).then(() => true, () => false), "a wrong password is refused");
  await shot("signin");

  // Sam signs in.
  await p.getByLabel("Password").fill("samspassword");
  await Promise.all([p.waitForEvent("load"), p.getByRole("button", { name: "Sign in" }).click()]);
  await p.goto(`${BASE}/#/brew/recipes`);
  await p.locator("main").waitFor();
  await p.waitForTimeout(500);
  const samRecipes = await p.locator('main section:not([data-testid="shared-recipes"]) [data-testid="recipe-toggle"]').count();
  check(samRecipes === 0, `Sam starts with no recipes of their own (${samRecipes})`);
  await p.goto(`${BASE}/#/brew/stash`);
  await p.waitForTimeout(500);
  const shownBags = await p.locator("main").getByRole("heading", { level: 3 }).count();
  check(shownBags > 0, `Sam sees the household's stash (${shownBags} bags shown)`);
  // The shared recipe, under "From Alex"; Sam copies it.
  await p.goto(`${BASE}/#/brew/recipes`);
  const fromAlex = p.locator('[data-testid="shared-recipes"]');
  await fromAlex.waitFor();
  check(await fromAlex.getByRole("heading", { name: "From Alex" }).isVisible(), "shared recipes show under From Alex");
  const sr = fromAlex.locator('[data-testid^="recipe-"]').filter({ hasText: sharedName }).first();
  await sr.locator('[data-testid="recipe-toggle"]').click();
  check(!(await sr.getByRole("button", { name: "Edit" }).count()), "someone else's recipe can't be edited");
  await sr.getByRole("button", { name: "Copy to my recipes" }).click();
  await p.locator('[data-testid="shared-recipes"]').first().waitFor();
  await p.waitForTimeout(400);
  const own = await p.locator("main section").filter({ hasNot: p.locator('[data-testid="shared-recipes"]') }).locator(".row-title", { hasText: sharedName }).count();
  check(own >= 1, "the copy is Sam's own");
  await shot("household-shared-recipes");
  // The brew Alex made for Sam is in Sam's log; Sam rates it.
  await p.goto(`${BASE}/#/brew/log`);
  const forSam = p.locator('[data-testid^="brew-"]').filter({ has: p.locator('[data-testid="brew-people"]', { hasText: "Alex made it for you" }) }).first();
  await forSam.waitFor();
  check(true, "Sam's log has the brew Alex made for them");
  await forSam.getByRole("button", { name: "Edit" }).click();
  const sf = p.locator('[data-testid="brew-form"]');
  check(await sf.getByText("Alex made this brew").isVisible(), "Sam only edits their own rating and notes");
  check(!(await sf.locator("#bl-dose").count()), "no dose or grind fields on someone else's brew");
  await sf.getByRole("radio", { name: "4 stars", exact: true }).click();
  await sf.locator("#bl-notes").fill("Lovely, a touch strong");
  await p.getByRole("button", { name: "Save brew" }).click();
  await forSam.getByText("Lovely, a touch strong").waitFor();
  check(true, "Sam's own notes are saved");
  await shot("log-made-for-sam");

  // Insights: the household's brews.
  await p.goto(`${BASE}/#/brew/insights`);
  const whoSeg = p.locator('[data-testid="insights-who"]');
  await whoSeg.waitFor();
  await whoSeg.getByRole("button", { name: "Household" }).click();
  await p.getByRole("button", { name: "All time" }).click();
  await p.waitForFunction(() => Number(document.querySelector('[data-testid="hero-brews"]')?.textContent?.replace(/\D/g, "")) > 0);
  check(true, "Insights shows the household's brews");
  await shot("household-insights");

  await settings();
  check(await p.locator('[data-testid="ai-admin-only"]').isVisible(), "the AI provider is the admin's");
  check(await p.locator('[data-testid="backups-admin-only"]').isVisible(), "backups are the admin's");
  check(!(await p.locator('[data-testid="settings-setup"]').count()), "no 'Run setup again' for a member");
  check(!(await p.locator('[data-testid="people-card"]').count()), "a member doesn't manage the household");
  check(await p.locator('[data-testid="you-card"]').getByText("Signed in as Sam").isVisible(), "Sam's own card");
  await p.locator('[data-testid="you-card"]').scrollIntoViewIfNeeded();
  await shot("household-member");
  await Promise.all([p.waitForEvent("load"), p.locator('[data-testid="you-card"]').getByRole("button", { name: "Sign out", exact: true }).click()]);
  await p.locator('[data-testid="signin"]').waitFor();

  // Clean up: back to sign-in off, as the audit and other runs expect.
  const a = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "alex", password: "alexpassword" }) });
  const cookie = (a.headers.get("set-cookie") ?? "").split(";")[0];
  const H = { "content-type": "application/json", cookie, "sec-fetch-site": "same-origin" };
  const users = await (await fetch(`${BASE}/api/users`, { headers: H })).json();
  for (const u of users) if (u.id !== 1) await fetch(`${BASE}/api/users/${u.id}`, { method: "DELETE", headers: H });
  await fetch(`${BASE}/api/settings`, { method: "PUT", headers: H, body: JSON.stringify({ sharing: { gear: true, stash: true, water: true, recipes: "per-recipe", insights: false } }) });
  const off = await fetch(`${BASE}/api/auth/disable`, { method: "POST", headers: H, body: JSON.stringify({ password: "alexpassword" }) });
  check(off.ok, "sign-in turned off again");
  check((await (await fetch(`${BASE}/api/recipes`)).json()).length === recipes0.length, "the admin's recipes are all still there");
} catch (e) {
  fail++;
  console.log("✗", e.message);
  await p.screenshot({ path: "household-fail.png" }).catch(() => {});
} finally {
  check(errors.length === 0, `no page errors${errors.length ? ": " + errors.join(" | ") : ""}`);
  console.log(`\n${pass} passed, ${fail} failed`);
  await browser.close();
  process.exit(fail ? 1 : 0);
}
