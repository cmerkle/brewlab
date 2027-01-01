// Sign-in and the household, end to end, on an install with demo data and sign-in off:
//   BASE=http://localhost:3110 node household.mjs
// The admin turns on sign-in, adds Sam, makes an API token and signs out; Sam signs in, sees the
// shared stash but none of the admin's recipes, can't reach the admin's settings, and signs out.
import assert from "node:assert/strict";
import { chromium, webkit, devices } from "playwright";
import { smtpSink } from "./smtp-sink.mjs";
import { checkSpacing } from "./spacing.mjs";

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
const settings = async (tab = "") => {
  await p.goto(`${BASE}/#/more/settings${tab ? `/${tab}` : ""}`);
  await p.locator(`[data-testid="settings"]${tab ? `[data-tab="${tab}"]` : ""}`).waitFor();
};

try {
  const me0 = await (await fetch(`${BASE}/api/auth/me`)).json();
  if (me0.signin) throw new Error("needs an install with sign-in off");
  const recipes0 = await (await fetch(`${BASE}/api/recipes`)).json();
  const bags0 = (await (await fetch(`${BASE}/api/inventory`)).json()).length;
  if (!recipes0.length || !bags0) throw new Error("needs demo data (POST /api/setup/demo, then /api/setup/complete)");

  // The admin turns sign-in on.
  check(!(await p.locator('[data-testid="account-button"]').count()), "no account button while sign-in is off");
  await settings("household");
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
  check(await p.locator('[data-testid="account-button"]').isVisible(), "the account button shows top right once signed in");
  await settings("you");
  const you = p.locator('[data-testid="you-card"]');
  await you.waitFor();
  // A profile picture: chosen, then cropped (moved and zoomed in a round frame), shown top right.
  // The test photo has four coloured quarters: red top-left, green top-right, blue bottom-left, yellow bottom-right.
  const png = await p.evaluate(() => {
    const c = document.createElement("canvas"); c.width = 800; c.height = 600;
    const g = c.getContext("2d");
    [["#d22", 0, 0], ["#2a2", 400, 0], ["#22d", 0, 300], ["#dd2", 400, 300]].forEach(([f, x, y]) => { g.fillStyle = f; g.fillRect(x, y, 400, 300); });
    return c.toDataURL("image/png").split(",")[1];
  });
  await p.setInputFiles('[data-testid="picture-input"]', { name: "me.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  const crop = p.locator('[data-testid="avatar-crop"]');
  await crop.locator(".crop-img").waitFor();
  check(true, "choosing a photo opens the crop dialog");
  // Zoom in all the way, then drag the photo right and down as far as it goes: the top-left quarter fills the circle.
  await crop.getByTestId("crop-zoom").fill("4");
  const box = await crop.locator(".crop-frame").boundingBox();
  await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await p.mouse.down();
  await p.mouse.move(box.x + box.width / 2 + 2000, box.y + box.height / 2 + 2000, { steps: 8 });
  await p.mouse.up();
  await checkSpacing(p, "Your picture");
  await shot("avatar-crop");
  await p.getByTestId("crop-save").click();
  await crop.waitFor({ state: "detached" });
  await p.locator('[data-testid="account-button"] img.avatar').waitFor();
  const pic = await p.locator('[data-testid="picture"] img.avatar').evaluate((i) => {
    const c = document.createElement("canvas"); c.width = i.naturalWidth; c.height = i.naturalHeight;
    const g = c.getContext("2d"); g.drawImage(i, 0, 0);
    return { w: i.naturalWidth, h: i.naturalHeight, mid: [...g.getImageData(128, 128, 1, 1).data.slice(0, 3)] };
  });
  check(pic.w === 256 && pic.h === 256, `the picture is a 256 px square (${pic.w}×${pic.h})`);
  check(pic.mid[0] > 180 && pic.mid[1] < 80 && pic.mid[2] < 80, `the saved picture is the part that was framed: the red top-left (${pic.mid})`);
  await shot("household-picture");
  check(await you.getByText("Signed in as Alex").isVisible(), "the admin stays signed in after turning it on");
  check((await (await fetch(`${BASE}/api/recipes`)).status) === 401, "the API needs sign-in now");

  // Add Sam.
  await settings("household");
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
  await settings("you");
  const tokens = p.locator('[data-testid="tokens-card"]');
  await tokens.scrollIntoViewIfNeeded();
  {
    // The button lines up with the boxes beside it, not with their labels (a wide window puts them on one line).
    const vp = p.viewportSize();
    await p.setViewportSize({ width: 1280, height: 800 });
    await tokens.scrollIntoViewIfNeeded();
    const box = await tokens.getByLabel("Expires").boundingBox(), btn = await tokens.getByRole("button", { name: "Make a token" }).boundingBox();
    if (btn.y < box.y + box.height) assert.ok(Math.abs(btn.y + btn.height - (box.y + box.height)) <= 1, `Make a token sits on the boxes' line (button ${JSON.stringify(btn)}, select ${JSON.stringify(box)})`);
    else assert.fail(`Make a token should share the line at 1280px (button ${JSON.stringify(btn)}, select ${JSON.stringify(box)})`);
    await p.setViewportSize(vp);
    await tokens.scrollIntoViewIfNeeded();
  }
  await tokens.getByLabel("New token for").fill("nightly backup");
  await tokens.getByRole("button", { name: "Make a token" }).click();
  const tok = (await tokens.locator('[data-testid="new-token"] code').first().textContent())?.trim() ?? "";
  check(/^blt_/.test(tok), "a new token is shown once");
  const r = await fetch(`${BASE}/api/backups`, { method: "POST", headers: { authorization: `Bearer ${tok}` } });
  check(r.status === 200, "the token works for a backup from a script");
  await shot("household-token");

  // Sharing: Insights on; share one of the admin's recipes.
  await settings("household");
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
  await first.getByRole("button", { name: /^More actions for / }).click(); // Share is in the recipe's ⋯ menu
  await p.getByTestId("recipe-share").dispatchEvent("click");
  await first.getByText("shared", { exact: false }).first().waitFor();
  check(true, `the admin shares "${sharedName}"`);

  // Who drank this: the admin logs a brew for both of them.
  await p.goto(`${BASE}/#/brew/log`);
  await p.getByRole("button", { name: "Add to your log" }).click(); await p.getByTestId("add-new").click();
  const bf = p.locator('[data-testid="brew-form"]');
  await bf.getByLabel("Coffee (g)").fill("20");
  await bf.locator("#bl-water").fill("320");
  const who = bf.locator('[data-testid="who-drank"]');
  check(await who.isVisible(), "logging a brew asks who drank it");
  {
    const [card, title] = [await who.boundingBox(), await who.locator(".who-drank-title").boundingBox()];
    check(title.y >= card.y + 2, `"Who drank this?" sits inside its card (title top ${Math.round(title.y)}, card top ${Math.round(card.y)})`);
  }
  await who.getByLabel("Sam").check();
  // Whoever poured can say how much each had.
  const samId = await p.evaluate(async () => (await (await fetch("/api/auth/me")).json()).household.find((u) => u.name === "Sam").id);
  await bf.locator("#bl-drank").fill("70"); await bf.locator("#bl-drank-" + samId).fill("140"); await bf.locator("#bl-drank-" + samId).blur();
  await shot("who-drank");
  await p.getByRole("button", { name: "Save brew" }).click();
  await p.locator('[data-testid="brew-people"]').first().waitFor();
  check((await p.locator('[data-testid="brew-people"]').first().textContent()).includes("You and Sam"), "the log says who it was for");
  {
    const drank = await p.evaluate(async () => (await (await fetch("/api/brews")).json())[0].drinkers.map((d) => [d.drankMl, d.drankShare]));
    check(JSON.stringify(drank) === "[[70,0.25],[140,0.5]]", `each person's amount is saved (${JSON.stringify(drank)})`);
  }

  // Made for Sam only: unticking yourself hides your tasting fields and needs someone else ticked.
  await p.getByRole("button", { name: "Add to your log" }).click(); await p.getByTestId("add-new").click();
  await bf.getByLabel("Coffee (g)").fill("18");
  await bf.locator("#bl-water").fill("300");
  check(await bf.getByText("Your rating").count() + await bf.getByText("Rating", { exact: true }).count() > 0, "your rating is asked while you drank it");
  await who.locator('[data-testid="who-drank-me"]').uncheck();
  check(await bf.getByText("Your rating").count() === 0 && await bf.getByText("Rating", { exact: true }).count() === 0 && await bf.locator("#bl-taste").count() === 0,
    "unticking yourself hides your rating and tasting notes");
  check(await who.locator('[data-testid="who-drank-none"]').isVisible() && await p.getByRole("button", { name: "Save brew" }).isDisabled(), "with nobody ticked it can't be saved");
  await who.getByLabel("Sam").check();
  check(await who.locator('[data-testid="who-drank-not-me"]').isVisible(), "it says what not drinking it means");
  await p.getByRole("button", { name: "Save brew" }).click();
  await p.locator('[data-testid="brew-people"]', { hasText: "Made for Sam" }).first().waitFor();
  check(true, "the log says it was made for Sam");
  // Out of the way of the steps below, which open the newest brew.
  await p.evaluate(async () => {
    const b = (await (await fetch("/api/brews")).json()).find((x) => x.brewerDrank === false);
    await fetch(`/api/brews/${b.id}`, { method: "DELETE" });
  });
  await p.reload();

  // Sign out from the account menu (top right) → the sign-in screen.
  await p.locator('[data-testid="account-button"]').click();
  const menu = p.locator('[data-testid="account-menu"]');
  check(await menu.getByText("Alex").first().isVisible() && await menu.getByRole("button", { name: "Household" }).isVisible(), "the account menu says who's signed in");
  await shot("account-menu");
  await p.evaluate(() => localStorage.setItem("brewlab.assistant.1", JSON.stringify({ v: 1, savedAt: Date.now(), messages: [{ role: "user", text: "private" }], edits: {}, focus: null, text: "" })));
  await Promise.all([p.waitForEvent("load"), menu.getByRole("button", { name: "Sign out" }).click()]);
  await p.locator('[data-testid="signin"]').waitFor();
  check(true, "signing out shows the sign-in screen");
  check(await p.evaluate(() => localStorage.getItem("brewlab.assistant.1")) === null, "signing out clears the kept assistant conversation");
  await p.getByLabel("Username").fill("sam");
  await p.getByLabel("Password").fill("wrong-password");
  await p.getByRole("button", { name: "Sign in" }).click();
  check(await p.getByRole("alert").getByText("don't match").waitFor({ timeout: 5000 }).then(() => true, () => false), "a wrong password is refused");
  await shot("signin");

  // Sam signs in.
  await p.getByLabel("Password").fill("samspassword");
  await Promise.all([p.waitForEvent("load"), p.getByRole("button", { name: "Sign in" }).click()]);
  // Sam's own short welcome, once: units, starter recipes for the household's gear, Discover.
  await p.locator('[data-testid="setup"][data-mode="member"]').waitFor();
  check(await p.getByRole("heading", { name: "Welcome, Sam" }).isVisible(), "Sam gets a welcome of their own on first sign-in");
  await shot("member-welcome");
  await p.getByTestId("member-start").click();
  check(await p.locator('[data-testid="setup"]').getAttribute("data-step") === "Preferences", "the welcome starts with Sam's preferences (no gear steps)");
  await p.locator(".setup-nav").getByRole("button", { name: "Next" }).click();
  await p.locator('[data-testid="setup"][data-step="Starter recipes"]').waitFor();
  await p.getByRole("button", { name: /^Add \d+ recipes?$/ }).click();
  await p.locator('[data-testid="setup"][data-step="Discover"]').waitFor();
  await p.getByRole("button", { name: "Finish setup" }).click();
  await p.locator('[data-testid="setup"]').waitFor({ state: "detached" });
  await p.goto(`${BASE}/#/brew/recipes`);
  await p.reload();
  await p.locator('[data-testid="account-button"]').waitFor();
  check(!(await p.locator('[data-testid="setup"]').count()), "the welcome doesn't come back");
  await p.waitForTimeout(500);
  const samRecipes = await p.locator('main section:not([data-testid="shared-recipes"]) [data-testid="recipe-toggle"]').count();
  check(samRecipes > 0, `Sam starts with starter recipes for the household's gear (${samRecipes})`);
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
  await forSam.getByTestId("brew-details-open").click();
  await p.getByTestId(/^brew-page-/).first().waitFor();
  check(!(await p.getByTestId("edit-brew").count()), "Sam's page for a brew Alex made has no Edit");
  await p.getByTestId("brew-rate").click();
  const sf = p.locator('[data-testid="brew-details"]');
  check(await sf.getByText("Alex made this brew for you").isVisible(), "Sam's Details & rating page says who made it");
  const facts = await sf.getByTestId("brew-facts").innerText();
  check(/DOSE\s*20 g/i.test(facts) && /WATER\s*320 g/i.test(facts) && /RATIO\s*1:16/i.test(facts), `Sam sees the brew's details, read-only (${facts.replace(/\s+/g, " ")})`);
  check(!(await sf.locator("#bl-dose").count()) && !(await p.getByTestId("edit-brew").count()), "no brew fields and no Edit brew for someone else's brew");
  await sf.getByRole("radio", { name: "4 stars", exact: true }).click();
  await sf.locator("#bd-notes").fill("Lovely, a touch strong");
  await p.getByTestId("save-rating").click();
  await p.getByTestId("save-rating").waitFor({ state: "visible" });
  await p.waitForFunction(() => document.querySelector('[data-testid="save-rating"]')?.disabled);
  await p.getByRole("button", { name: "Back", exact: true }).click();
  await p.getByTestId("brew-page-cup").getByText("Lovely, a touch strong").waitFor();
  check(true, "the brew's page shows Sam's notes");
  await p.goto(`${BASE}/#/brew/log`);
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

  await settings("data");
  check(await p.locator('[data-testid="backups-admin-only"]').isVisible(), "backups are the admin's");
  check(!(await p.locator('[data-testid="settings-setup"]').count()), "no 'Run setup again' for a member");
  check(await p.locator('[data-testid="my-export"]').isVisible(), "a member can download their own data");
  const mine = await p.evaluate(async () => { const r = await fetch("/api/export/mine"); return { status: r.status, kind: (await r.json()).kind }; });
  check(mine.status === 200 && mine.kind === "brewlab-personal-export", "Download my data gives Sam's own export");
  await settings("household");
  const mh = p.locator('[data-testid="member-household"]');
  check(await mh.isVisible() && /Alex[\s\S]*admin[\s\S]*Sam \(you\)/.test(await mh.innerText()), "a member's Household tab shows who's in it, read-only");
  check(!(await p.locator('[data-testid="sharing-card"]').count()), "a member can't change sharing");
  // The admin stops sharing the stash: Sam's open app notices on the next page, without a reload.
  {
    const a = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "alex", password: "alexpassword" }) });
    const H = { "content-type": "application/json", cookie: (a.headers.get("set-cookie") ?? "").split(";")[0], "sec-fetch-site": "same-origin" };
    const { sharing: was } = (await (await fetch(`${BASE}/api/setup`, { headers: H })).json()).settings;
    const share = (stash) => fetch(`${BASE}/api/settings`, { method: "PUT", headers: H, body: JSON.stringify({ sharing: { ...was, stash } }) });
    await p.goto(`${BASE}/#/brew/stash`);
    await p.locator(".cards article, .cards section").first().waitFor();
    await share(false);
    await p.goto(`${BASE}/#/brew/log`); await p.goto(`${BASE}/#/brew/stash`);
    check(await p.getByTestId("stash-empty").waitFor({ timeout: 8000 }).then(() => true, () => false), "sharing turned off reaches an app that's already open");
    await share(was.stash);
    await p.reload();
  }
  await p.goto(`${BASE}/#/discover/board`);
  await p.locator('[data-testid="no-board"]').waitFor();
  check(!(await p.locator('[data-testid="refresh-status"]').count()), "no 'never · never' before the first board");
  check(await p.locator('[data-testid="no-board"]').getByRole("link", { name: "Refresh now" }).isVisible(), "the empty board says what to do");
  await settings("you");
  check(await p.locator('[data-testid="you-card"]').getByText("Signed in as Sam").isVisible(), "Sam's own Account tab");
  await shot("household-member");
  // Sign out from More, too.
  await p.goto(`${BASE}/#/more`);
  await Promise.all([p.waitForEvent("load"), p.getByTestId("more-sign-out").click()]);
  await p.locator('[data-testid="signin"]').waitFor();

  // Email: the admin sets up a mail server (a local sink here), then Sam resets a forgotten password.
  const sink = await smtpSink();
  const mailText = (m) => m.body.replace(/=\r?\n/g, "").replace(/=3D/g, "=");
  await p.getByLabel("Username").fill("alex");
  await p.getByLabel("Password").fill("alexpassword");
  await Promise.all([p.waitForEvent("load"), p.getByRole("button", { name: "Sign in" }).click()]);
  // The brewer's Details & rating page for the same brew: the same page, plus Edit brew.
  await p.goto(`${BASE}/#/brew/log`);
  const forBoth = p.locator('[data-testid^="brew-"]').filter({ has: p.locator('[data-testid="brew-people"]', { hasText: "You and Sam" }) }).first();
  await forBoth.getByTestId("brew-details-open").click();
  { const who = await p.getByTestId("brew-page-others").innerText();
    check(/Who drank it/i.test(who) && /\(you\)/.test(who) && /Sam\s*(·\s*)?140 ml · 4★/.test(who), `the brew's page lists who drank it, you and Sam with Sam's rating: ${who.replace(/\n/g, " | ")}`); }
  await p.getByTestId("brew-rate").click();
  const det = p.locator('[data-testid="brew-details"]');
  await det.waitFor();
  check(/DOSE\s*20 g/i.test(await det.getByTestId("brew-facts").innerText()) && !(await det.locator("#bl-dose").count()), "the brewer's Details & rating page shows the brew read-only");
  check(/Sam · 140 ml · 4★/.test(await det.getByTestId("brew-household").innerText()), "it shows Sam's own rating");
  // The brewer rates it here too, like everyone else.
  await det.getByRole("radio", { name: "3.5 stars", exact: true }).click();
  await p.getByTestId("save-rating").click();
  await p.waitForFunction(() => document.querySelector('[data-testid="save-rating"]')?.disabled);
  await p.getByRole("button", { name: "Back", exact: true }).click();
  check((await (await p.evaluate(async () => (await fetch("/api/brews")).json())).find((b) => (b.drinkers ?? []).length === 2)?.rating) === 3.5, "the brewer's rating saves from the same page");
  await p.goto(`${BASE}/#/brew/log`);
  await forBoth.getByTestId("brew-details-open").click();
  await shot("brew-details");
  await p.getByRole("button", { name: "More actions for this brew" }).click(); // Edit is in the page's ⋯
  await p.getByTestId("edit-brew").click();
  await p.locator('[data-testid="brew-form"] #bl-dose').waitFor();
  check(true, "Edit brew opens the full editor");
  await p.getByRole("button", { name: "Close", exact: true }).click();
  await settings("household");
  await p.getByRole("button", { name: "Turn off sign-in…" }).click();
  check(await p.locator('[data-testid="turn-off-blocked"]').isVisible(), "turning sign-in off explains it needs the others removed first");
  await p.locator('[data-testid="turn-off-blocked"]').getByRole("button", { name: "OK" }).click();
  const email = p.locator('[data-testid="email-card"]');
  await email.scrollIntoViewIfNeeded();
  await email.getByRole("button", { name: "Set up…" }).click();
  await email.getByLabel("Mail server").fill("127.0.0.1");
  await email.getByLabel("Security").selectOption("none");
  await email.getByLabel("Port").fill(String(sink.port));
  await email.getByLabel("Send from").fill("Brewlab <brewlab@example.test>");
  await email.getByLabel("Brewlab's address").fill(BASE);
  await email.getByRole("button", { name: "Save" }).click();
  await email.getByLabel("Send a test email to").fill("alex@example.test");
  await email.getByRole("button", { name: "Send test" }).click();
  await p.waitForFunction(() => document.body.innerText.includes("Sent to alex@example.test"), null, { timeout: 15000 }).catch(() => {});
  check(sink.messages.some((m) => /Brewlab test email/.test(m.body) && m.to.join().includes("alex@example.test")), "a test email goes out through the mail server");
  await shot("email-card");
  // Sam's email address, set by the admin.
  const ppl = p.locator('[data-testid="people-card"]');
  await ppl.getByRole("button", { name: "Edit Sam" }).click();
  await p.locator('[data-testid="edit-person"]').getByLabel("Email").fill("sam@example.test");
  await p.locator('[data-testid="edit-person"]').getByRole("button", { name: "Save" }).click();
  await ppl.getByRole("button", { name: "Edit Sam" }).waitFor();
  await p.locator('[data-testid="account-button"]').click();
  await Promise.all([p.waitForEvent("load"), p.locator('[data-testid="account-menu"]').getByRole("button", { name: "Sign out" }).click()]);
  await p.locator('[data-testid="signin"]').waitFor();
  // Forgot your password?
  const before = sink.messages.length;
  await p.getByTestId("forgot").click();
  await p.getByLabel("Your username or email").fill("sam");
  await p.getByRole("button", { name: "Email me a link" }).click();
  await p.getByText("a link is on its way").waitFor();
  for (let i = 0; i < 50 && sink.messages.length === before; i++) await p.waitForTimeout(100);
  const resetMail = sink.messages.at(-1);
  const link = /http:\/\/\S+\/#\/reset\/[A-Za-z0-9_-]+/.exec(mailText(resetMail))?.[0];
  check(Boolean(link) && resetMail.to.join().includes("sam@example.test"), "Forgot your password? emails Sam a reset link");
  await shot("forgot");
  // The link can't be checked (offline, then a server error): said so, the link isn't thrown away.
  await p.route("**/api/auth/reset/*", (r) => r.abort("internetdisconnected"));
  await p.goto(link);
  await p.reload();
  await p.getByTestId("reset-retry").waitFor();
  check(await p.getByText("Can't check the link").isVisible() && !(await p.getByText("That link has expired").count()), "offline: 'can't check the link', not 'expired'");
  await p.unroute("**/api/auth/reset/*");
  await p.route("**/api/auth/reset/*", (r) => r.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
  await p.getByTestId("reset-retry").click();
  await p.getByTestId("reset-retry").waitFor();
  check(true, "a server error: the same, with Try again");
  await p.unroute("**/api/auth/reset/*");
  await p.getByTestId("reset-retry").click();
  check(await p.getByText("For Sam.").waitFor({ state: "visible", timeout: 5000 }).then(() => true, () => false), "Try again opens the reset page for Sam once Brewlab answers");
  await p.getByLabel("Password", { exact: true }).fill("samsnewpass1");
  await p.getByLabel("Password again").fill("samsnewpass1");
  await shot("reset");
  await Promise.all([p.waitForEvent("load"), p.getByRole("button", { name: "Save and sign in" }).click()]);
  await p.locator('[data-testid="account-button"]').waitFor();
  check((await (await p.evaluate(async () => (await fetch("/api/auth/me")).json())).user.name) === "Sam", "Sam is signed in with the new password");
  // A link that was never valid says it's expired.
  const other = await p.context().newPage();
  await other.goto(`${BASE}/#/reset/not-a-real-token-at-all-xyz123`);
  await other.reload();
  await other.getByText("That link has expired").waitFor();
  check(true, "an invalid link: 'That link has expired'");
  await other.close();
  // Signing out when Brewlab can't be reached: said so, still signed in (a reload doesn't change that).
  await p.goto(`${BASE}/#/more`);
  await p.route("**/api/auth/logout", (r) => r.abort("internetdisconnected"));
  await p.getByTestId("more-sign-out").click();
  await p.getByTestId("signout-failed").waitFor();
  check(/still signed in/.test(await p.getByTestId("signout-failed").innerText()), "a failed sign-out says you're still signed in");
  await p.reload();
  await p.locator('[data-testid="account-button"]').waitFor();
  check((await p.evaluate(async () => (await (await fetch("/api/auth/me")).json()).user?.name)) === "Sam", "and you are: nothing pretended otherwise");
  await p.unroute("**/api/auth/logout");
  // A server error is the same: still signed in, said so.
  await p.route("**/api/auth/logout", (r) => r.fulfill({ status: 500, contentType: "application/json", body: '{"error":"boom"}' }));
  await p.getByTestId("more-sign-out").click();
  await p.getByTestId("signout-failed").waitFor();
  check((await p.evaluate(async () => (await (await fetch("/api/auth/me")).json()).user?.name)) === "Sam", "a server error while signing out: still signed in, and told so");
  await p.unroute("**/api/auth/logout");
  await p.reload();
  await p.getByTestId("more-sign-out").click();
  await p.locator('[data-testid="signin"]').waitFor();
  await p.reload();
  await p.locator('[data-testid="signin"]').waitFor();
  check(true, "signed out for real: a reload doesn't bring Sam back");
  // Switching people on one device.
  await p.getByLabel("Username").fill("alex");
  await p.getByLabel("Password").fill("alexpassword");
  await Promise.all([p.waitForEvent("load"), p.getByRole("button", { name: "Sign in" }).click()]);
  await p.locator('[data-testid="account-button"]').waitFor();
  check((await p.evaluate(async () => (await (await fetch("/api/auth/me")).json()).user?.name)) === "Alex", "the next person signs in as themselves");
  await p.goto(`${BASE}/#/more`);
  await Promise.all([p.waitForEvent("load"), p.getByTestId("more-sign-out").click()]);
  sink.close();

  // Sign out after inactivity (the household's setting), with a fake clock: the open app signs itself
  // out and says why; a running brew keeps you signed in.
  {
    const al = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "alex", password: "alexpassword" }) });
    const AH = { "content-type": "application/json", cookie: (al.headers.get("set-cookie") ?? "").split(";")[0], "sec-fetch-site": "same-origin" };
    await fetch(`${BASE}/api/settings`, { method: "PUT", headers: AH, body: JSON.stringify({ sessions: { minutes: 15 } }) });
    const ctx = await browser.newContext({ ...devices["iPhone 13"] });
    const q = await ctx.newPage();
    q.on("pageerror", (e) => errors.push(e.message));
    await q.clock.install();
    const signIn = async () => {
      await q.goto(`${BASE}/#/brew/recipes`);
      await q.locator('[data-testid="signin"]').waitFor();
      await q.getByLabel("Username").fill("alex");
      await q.getByLabel("Password").fill("alexpassword");
      await Promise.all([q.waitForEvent("load"), q.getByRole("button", { name: "Sign in" }).click()]);
      await q.locator('[data-testid="account-button"]').waitFor();
    };
    await signIn();
    await q.goto(`${BASE}/#/more/settings/household`);
    check((await q.locator("#sess-minutes").inputValue()) === "15", "the admin's Sign-in sessions card shows the limit");
    await q.clock.runFor(16 * 60_000);
    await q.locator('[data-testid="idle-note"]').waitFor({ timeout: 15000 });
    check(/signed out after 15 minutes without use/.test(await q.getByTestId("idle-note").innerText()), "after 15 minutes without use the app signs out and says why");
    // During a brew it doesn't.
    await signIn();
    await q.locator('[data-testid="recipe-brew"]').first().click();
    await q.getByRole("button", { name: "Ready to brew" }).click();
    await q.getByRole("button", { name: "Start timer" }).click();
    await q.clock.runFor(20 * 60_000);
    check(await q.getByRole("button", { name: "Finish" }).isVisible() && (await q.evaluate(async () => (await (await fetch("/api/auth/me")).json()).user?.name)) === "Alex", "a running brew keeps you signed in past the limit");
    await ctx.close();
    await fetch(`${BASE}/api/settings`, { method: "PUT", headers: AH, body: JSON.stringify({ sessions: { minutes: 180 * 1440 } }) });
  }

  // Clean up: back to sign-in off, as the audit and other runs expect.
  const a = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "alex", password: "alexpassword" }) });
  const cookie = (a.headers.get("set-cookie") ?? "").split(";")[0];
  const H = { "content-type": "application/json", cookie, "sec-fetch-site": "same-origin" };
  const users = await (await fetch(`${BASE}/api/users`, { headers: H })).json();
  for (const u of users) if (u.id !== 1) await fetch(`${BASE}/api/users/${u.id}`, { method: "DELETE", headers: H });
  await fetch(`${BASE}/api/settings`, { method: "PUT", headers: H, body: JSON.stringify({ sharing: { gear: true, stash: true, water: true, recipes: "per-recipe", insights: false } }) });
  await fetch(`${BASE}/api/auth/smtp`, { method: "DELETE", headers: H });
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
