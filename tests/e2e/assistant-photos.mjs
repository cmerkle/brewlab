// Photos in the assistant: adding them to a message (chosen, pasted), sending, keeping them through a reload, using one as an item's or a brew's photo,
// and the brew photos a reply looked at. The assistant is stubbed; uploads are real. Run on a disposable install with demo data.
import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.env.BASE, shots = process.env.SHOTS;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 466, height: 678 }, hasTouch: true, isMobile: true, baseURL: base });
page.setDefaultTimeout(8000);
const errors = []; page.on("pageerror", (e) => errors.push(e.message));
const ok = (c, m) => { assert.ok(c, m); console.log("✓", m); };
const shot = async (n) => { if (shots) { await page.waitForTimeout(250); await page.screenshot({ path: `${shots}/assistant-photos-${n}.png` }); } };
const get = async (p) => (await page.request.get(p)).json();
await page.goto("/");
const drawn = async (color, w = 2400, h = 1800) => Buffer.from((await page.evaluate(([c, w, h]) => { const e = document.createElement("canvas"); e.width = w; e.height = h; const x = e.getContext("2d"); x.fillStyle = "#3a2a20"; x.fillRect(0, 0, w, h); x.fillStyle = c; x.beginPath(); x.arc(w / 2, h / 2, h / 3, 0, 7); x.fill(); return e.toDataURL("image/png").split(",")[1]; }, [color, w, h])), "base64");
const file = async (color, name = "cup.png") => ({ name, mimeType: "image/png", buffer: await drawn(color) });
const none = { warnings: [], editId: null };
let reply = { answer: "A clean, centered heart with a sharp edge." }; const asked = [];
await page.route("**/api/ai", (r) => r.fulfill({ json: { enabled: true, researchSupported: true, provider: "test", model: "test", hasKey: true } }));
let fail = false;
await page.route("**/api/assistant", (r) => { asked.push(r.request().postDataJSON()); return fail ? r.fulfill({ status: 502, json: { error: "Your AI model can't look at photos. Choose one that can in Settings → AI & Discover." } })
  : r.fulfill({ json: { brews: [], recipes: [], gear: [], bags: [], waters: [], filters: [], actions: [], warnings: [], sources: [], lookups: [], ...reply } }); });
const open = async () => { await page.reload(); await page.getByRole("button", { name: /assistant/i }).first().click(); await page.locator("#assistant-message").waitFor(); };
const add = (...files) => page.getByTestId("assistant-photo-input").setInputFiles(files);
const send = async (text) => { if (text) await page.locator("#assistant-message").fill(text); const n = asked.length; await page.getByRole("button", { name: "Send", exact: true }).click(); while (asked.length === n) await page.waitForTimeout(30); await page.getByTestId("assistant-status").waitFor({ state: "detached" }); };
const attached = page.getByTestId("assistant-attached").getByRole("listitem");
try {
  await open();
  ok(await page.getByRole("button", { name: "Send", exact: true }).isDisabled(), "nothing to send yet");
  await add(await file("#c9a27a"), await file("#e8d9c0")); await attached.nth(1).waitFor(); await shot("attached");
  ok(await page.getByRole("button", { name: "Send", exact: true }).isEnabled(), "a photo alone can be sent");
  await page.getByRole("button", { name: "Remove photo 2" }).click(); assert.equal(await attached.count(), 1);
  // The page reloads when a foldable folds: the photo is still there.
  await page.waitForTimeout(400); await open(); assert.equal(await attached.count(), 1); ok(true, "a photo added stays through a reload");
  fail = true; await send("How's my latte art?"); await page.getByText("can't look at photos").waitFor();
  ok(await attached.count() === 1 && await page.locator("#assistant-message").inputValue() === "How's my latte art?", "a refused message comes back with its photo");
  fail = false; await send();
  const m = asked.at(-1).messages.at(-1), size = await page.evaluate(async (d) => { const i = new Image(); i.src = `data:image/jpeg;base64,${d}`; await i.decode(); return [i.naturalWidth, i.naturalHeight]; }, m.photos[0].data);
  assert.deepEqual(size, [1600, 1200]); ok(m.photos.length === 1 && await attached.count() === 0, "sent once, made small enough first");
  await shot("sent");
  await page.getByTestId("assistant-photos").getByRole("button").click(); await page.getByTestId("chat-photo-large").waitFor(); await page.getByRole("button", { name: "Back", exact: true }).last().click(); await page.getByTestId("chat-photo-large").waitFor({ state: "detached" });
  await page.waitForTimeout(400);
  const kept = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("brewlab.assistant.")).map((k) => localStorage[k].length).reduce((a, b) => a + b, 0));
  ok(kept < 40_000, `only a small preview is kept with the conversation (${kept} characters)`);

  // The photo as an item's own, on a coffee and on a brew.
  const bag = (await get("/api/inventory")).find((b) => !b.finishedDate && !b.photo), brew = (await get("/api/brews")).find((b) => b.mine !== false && !b.photos?.length);
  const id = m.photos[0].id;
  reply = { answer: "I can add it to both.", bags: [{ ...none, editId: bag.id, name: null, roaster: null, tastingNotes: [], photoId: id, photoPages: [] }], brews: [{ ...none, editId: brew.id, coffee: null, tasteTags: [], processTags: [], scales: [], photoId: id }] };
  await send("Add it to my coffee and my last brew"); assert.equal(asked.at(-1).messages.flatMap((x) => x.photos ?? []).length, 1); ok(true, "a follow-up still carries the photo");
  await page.getByTestId("assistant-apply-all").scrollIntoViewIfNeeded(); await shot("drafts");
  assert.equal(await page.getByTestId("assistant-photo").count(), 2);
  await page.getByTestId("assistant-apply-all").click(); await page.waitForFunction(() => document.querySelectorAll(".assistant-saved").length === 2);
  const after = (await get("/api/brews")).find((b) => b.id === brew.id);
  ok((await get("/api/inventory")).find((b) => b.id === bag.id).photo?.startsWith("/uploads/bag-u1-"), "the coffee has it");
  ok(after.photos.length === 1 && after.photos[0].startsWith("/uploads/brew-u1-"), "and so does the brew");
  for (const k of Object.keys(brew)) if (!["photos", "updatedAt", "roasterNotes"].includes(k)) /* an old brew gets its coffee's notes on any save */ assert.deepEqual(after[k], brew[k], `brew ${k} unchanged`);

  // The brew photos an answer looked at.
  reply = { answer: "Your latest pour is more even than the one before.", lookups: ["2 brew photos"], photos: [{ photo: after.photos[0], brewId: brew.id }, { photo: (await get("/api/inventory")).find((b) => b.id === bag.id).photo, brewId: brew.id }] };
  await send("Am I getting better?"); await page.getByTestId("assistant-viewed").getByRole("button").first().waitFor(); await page.getByTestId("assistant-viewed").scrollIntoViewIfNeeded(); await shot("viewed");
  await page.getByTestId("assistant-viewed").getByRole("button").first().click(); await page.getByTestId("chat-photo-large").waitFor(); ok(true, "the photos it looked at are shown and open large"); await page.getByRole("button", { name: "Back", exact: true }).last().click();

  // Closed and opened another day: previews stay, the pictures don't.
  await page.getByTestId("chat-photo-large").waitFor({ state: "detached" }); await page.waitForTimeout(400); await page.evaluate(() => sessionStorage.clear());
  reply = { answer: "Which one?" };
  await open(); assert.ok(await page.getByTestId("assistant-photos").getByRole("button").first().isVisible());
  await send("And that first photo?"); ok(asked.at(-1).messages.every((x) => !x.photos) && asked.at(-1).messages.some((x) => /no longer attached/.test(x.text)), "an old photo isn't sent, and the assistant is told");
  // At most four, and the narrowest phone still fits it all.
  await page.setViewportSize({ width: 320, height: 568 });
  await add(await file("#111", "1.png"), await file("#222", "2.png"), await file("#333", "3.png"), await file("#444", "4.png"), await file("#555", "5.png")); await attached.nth(3).waitFor(); assert.equal(await attached.count(), 4);
  ok(await page.getByTestId("assistant-add-photo").isDisabled(), "four photos at most"); await shot("narrow");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  assert.ok(await page.evaluate(() => [...document.querySelectorAll('.assistant-bubble img')].every((i) => { const a = i.getBoundingClientRect(), b = i.closest('.assistant-bubble').getBoundingClientRect(); return a.right <= b.right && a.bottom <= b.bottom; })), 'photos stay inside their bubble');
  page.on("dialog", (d) => d.accept()); await page.getByTestId("assistant-new").click(); assert.equal(await attached.count(), 0);
  await page.waitForTimeout(100); assert.equal(await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.includes("assistant.photos")).map((k) => sessionStorage[k]).join("").length < 5), true); ok(true, "New conversation clears them");
  assert.deepEqual(errors, []); console.log("assistant photos: all good");
} catch (e) { await shot("failed"); throw e; } finally { await browser.close(); }
