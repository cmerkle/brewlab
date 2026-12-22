// Settings → Notifications: push on this device (the browser's push service stubbed), the service worker's notification and
// its tap, email through a stand-in mail server. On an install with demo data: BASE=http://127.0.0.1:3160 node notifications.mjs
// SHOTS=<dir> also saves screenshots.
import assert from "node:assert/strict";
import { chromium, devices } from "playwright";
import { smtpSink } from "./smtp-sink.mjs";

const BASE = process.env.BASE || "http://127.0.0.1:3160";
const api = async (m, p, b) => { const r = await fetch(BASE + p, { method: m, headers: { "content-type": "application/json" }, body: b && JSON.stringify(b) }); return r.json(); };
const shot = (page, name) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
// The full Chromium: the slimmed-down headless shell always denies notifications.
const browser = await chromium.launch({ channel: "chromium" });
const errors = [];
/** A page whose browser hands out a (made-up) registration, remembered like a real one. */
const open = async (hash, { push = true, device = "iPhone 13" } = {}) => {
  const ctx = await browser.newContext({ ...devices[device], permissions: ["notifications"] });
  if (push) await ctx.addInitScript(() => {
    const b64 = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const make = (saved) => ({ endpoint: saved.endpoint, options: { applicationServerKey: Uint8Array.from(saved.key).buffer }, toJSON: () => ({ endpoint: saved.endpoint, keys: saved.keys }), unsubscribe: async () => { localStorage.removeItem("test.sub"); return true; } });
    const read = () => { const s = localStorage.getItem("test.sub"); return s ? make(JSON.parse(s)) : null; };
    PushManager.prototype.getSubscription = async () => read();
    PushManager.prototype.subscribe = async (o) => {
      const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
      const p256dh = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
      localStorage.setItem("test.sub", JSON.stringify({ endpoint: `https://push.example.com/${crypto.randomUUID()}`, key: [...o.applicationServerKey], keys: { p256dh: b64(p256dh), auth: b64(crypto.getRandomValues(new Uint8Array(16))) } }));
      return read();
    };
    Notification.requestPermission = async () => "granted";
  });
  else await ctx.addInitScript(() => { delete window.PushManager; });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${BASE}/${hash}`);
  return { ctx, page };
};
const HASH = "#/more/settings/notifications";
const on = (card) => card.getByRole("button", { name: "On", exact: true });
const off = (card) => card.getByRole("button", { name: "Off", exact: true });

{ // An iPhone in Safari, not on the Home Screen: says what to do, no switch.
  const { ctx, page } = await open(HASH, { push: false });
  await page.getByTestId("push-problem").getByText(/add Brewlab to the Home Screen first/).waitFor();
  assert.equal(await on(page.getByTestId("notify-push")).count(), 0);
  await page.getByTestId("notify-what").getByText(/Gear care is off/).waitFor();
  await ctx.close();
}
const { ctx, page } = await open(HASH);
const push = page.getByTestId("notify-push"), email = page.getByTestId("notify-email");
{ // On, kept over a reload, the hour, and off again.
  await on(push).click();
  await push.getByRole("button", { name: "Send a test" }).waitFor();
  assert.equal((await api("GET", "/api/notifications")).devices[0].label, "iPhone");
  await page.locator("#notify-hour").selectOption("18");
  assert.equal(await page.locator("#notify-when").inputValue(), "due");
  await page.locator("#notify-when").selectOption("daily"); // straight after the hour: neither change is lost
  for (let i = 0; i < 50; i++) { const s = (await api("GET", "/api/setup")).settings.notifications; if (s.hour === 18 && s.when === "daily") break; await page.waitForTimeout(100); }
  await page.reload();
  await push.locator('button[aria-pressed="true"]').getByText("On").waitFor();
  assert.equal(await page.locator("#notify-hour").inputValue(), "18");
  assert.equal(await page.locator("#notify-when").inputValue(), "daily");
  // A second device, removed from here: it turns itself off the next time it opens.
  const two = await open(HASH, { device: "Pixel 5" });
  await on(two.page.getByTestId("notify-push")).click();
  await two.page.getByTestId("push-devices").getByText("iPhone").waitFor();
  await page.reload();
  await page.getByRole("button", { name: "Remove Chrome on Android" }).click();
  await page.getByTestId("push-devices").waitFor({ state: "detached" });
  await two.page.reload();
  await two.page.waitForFunction(() => !localStorage.getItem("brewlab.push") && !localStorage.getItem("test.sub"));
  await two.ctx.close();
  await shot(page, "push-on");
  await off(push).click();
  await push.getByRole("button", { name: "Send a test" }).waitFor({ state: "detached" });
  assert.deepEqual([(await api("GET", "/api/notifications")).devices.length, await page.evaluate(() => localStorage.getItem("test.sub"))], [0, null]);
}
{ // The worker shows what the server sends, and a tap opens the page it names.
  await page.evaluate(() => navigator.serviceWorker.ready);
  const cdp = await ctx.newCDPSession(page);
  let registrationId;
  cdp.on("ServiceWorker.workerRegistrationUpdated", (e) => { registrationId = e.registrations.at(-1)?.registrationId ?? registrationId; });
  await cdp.send("ServiceWorker.enable");
  for (let i = 0; !registrationId && i < 50; i++) await page.waitForTimeout(100);
  await cdp.send("ServiceWorker.deliverPushMessage", { origin: BASE, registrationId, data: JSON.stringify({ title: "Gear care is due", body: "Test Machine: Descale", hash: "#/brew/gear", tag: "gear-care" }) });
  const shown = () => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => [n.title, n.body, n.tag, n.data.hash]));
  for (let i = 0; !(await shown()).length && i < 50; i++) await page.waitForTimeout(100);
  assert.deepEqual(await shown(), [["Gear care is due", "Test Machine: Descale", "gear-care", "#/brew/gear"]]);
  const worker = ctx.serviceWorkers()[0];
  await worker.evaluate(async () => {
    const [n] = await self.registration.getNotifications();
    self.dispatchEvent(new NotificationEvent("notificationclick", { notification: n }));
  });
  await page.waitForFunction(() => location.hash === "#/brew/gear");
}
{ // Email: the mail server is set up right here while sign-in is off; then an address, the switch and a test.
  const sink = await smtpSink();
  await page.goto(`${BASE}/${HASH}`);
  await page.getByTestId("email-not-ready").getByText("Set up your mail server first, below.").waitFor();
  const card = page.getByTestId("email-card");
  await card.getByRole("button", { name: "Set up…" }).click();
  await page.locator("#smtp-host").fill("127.0.0.1");
  await page.locator("#smtp-security").selectOption("none");
  await page.locator("#smtp-port").fill(String(sink.port));
  await page.locator("#smtp-from").fill("Brewlab <brewlab@example.test>");
  await card.getByRole("button", { name: "Save" }).click();
  await page.locator("#notify-address").waitFor();
  assert.equal(await on(email).isDisabled(), true, "no address yet");
  await page.locator("#notify-address").fill("alex@example.test");
  await email.getByRole("button", { name: "Save" }).click();
  await email.getByRole("button", { name: "Send a test" }).click();
  await page.getByText("Sent to alex@example.test.").waitFor();
  assert.equal(sink.messages.length, 1);
  await on(email).click();
  await email.locator('button[aria-pressed="true"]').getByText("On").waitFor();
  await shot(page, "email-on");
  assert.equal((await api("GET", "/api/setup")).settings.notifications.email, true);
  // Without an address there's nowhere to send: the switch goes off with it.
  await page.locator("#notify-address").fill("");
  await email.getByRole("button", { name: "Save" }).click();
  await email.locator('button[aria-pressed="true"]').getByText("Off").waitFor();
  await api("DELETE", "/api/auth/smtp");
  sink.close?.();
}
assert.deepEqual(errors, []);
{ // Couldn't be loaded: says so, and Try again works.
  const ctx = await browser.newContext({ serviceWorkers: "block" });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  await page.route("**/api/notifications", (r) => r.fulfill({ status: 500, json: { error: "Not now" } }));
  await page.goto(`${BASE}/#/more/settings/notifications`);
  await page.getByText(/Couldn't load your notification settings: Not now/).waitFor();
  await page.unroute("**/api/notifications");
  await page.getByRole("button", { name: "Try again" }).click();
  await page.locator("#notify-hour").waitFor();
  await ctx.close();
}
await browser.close();
console.log("notifications: ok");
process.exit(0);
