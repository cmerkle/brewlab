// An old copy of the app, opened from the phone's offline cache because the server didn't answer at once, updates itself. Any install:
//   BASE=http://localhost:3104 node stale-app.mjs
import assert from "node:assert/strict";
import http from "node:http";
import { chromium, devices } from "playwright";
const server = process.env.BASE ?? "http://127.0.0.1:3104";
// The app is opened through this, so it can stop answering: Playwright's setOffline doesn't reach the service worker's own requests.
let down = () => false; // by path
const proxy = http.createServer((req, res) => {
  if (down(req.url)) return req.socket.destroy();
  const u = new URL(server), up = http.request({ host: u.hostname, port: u.port, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  up.on("error", () => res.destroy()); req.pipe(up);
});
await new Promise((r) => proxy.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${proxy.address().port}`;
const browser = await chromium.launch(), context = await browser.newContext({ ...devices["iPhone 13"] }), page = await context.newPage();
let n = 0; const ok = (yes, what) => { assert.ok(yes, what); console.log("✓", what); n++; };
const script = () => page.evaluate(() => document.querySelector('script[type="module"][src*="/assets/"]').getAttribute("src"));
const kept = () => page.evaluate(async () => (await (await caches.match("/")).text()).match(/\/assets\/index[^"]+\.js/)[0]);
/** The offline copy becomes one from an earlier build (the same app under another script name). */
const makeOld = () => page.evaluate(async (now) => {
  const c = await caches.open((await caches.keys()).find((k) => k.startsWith("brewlab-shell-"))), old = "/assets/index-old.js";
  await c.put(old, new Response(await (await fetch(now)).text(), { headers: { "content-type": "text/javascript" } }));
  await c.put("/", new Response((await (await fetch("/")).text()).replace(now, old), { headers: { "content-type": "text/html" } }));
}, current);
/** The server can't be reached as the app opens. */
const openOffline = async (what = () => true) => { down = what; await page.goto("about:blank"); await page.goto(`${base}/`, { waitUntil: "commit" }); await page.waitForFunction(() => document.querySelector("#root")?.childElementCount); };
let current;
try {
  if (!(await (await fetch(`${base}/api/setup`)).json()).onboarded) { await fetch(`${base}/api/setup/demo`, { method: "POST" }); await fetch(`${base}/api/setup/complete`, { method: "POST" }); }
  await page.goto(`${base}/`); await page.evaluate(() => navigator.serviceWorker.ready); await page.reload(); await page.waitForFunction(() => navigator.serviceWorker.controller);
  await page.waitForTimeout(1000);
  current = await script();
  ok(await kept() === current, "the offline copy is this build");

  await makeOld(); await openOffline();
  ok(await script() === "/assets/index-old.js", "no answer from the server: the old copy opens");
  down = () => false;
  await page.waitForFunction((s) => document.querySelector('script[type="module"][src*="/assets/"]')?.getAttribute("src") === s, current, { timeout: 15000 });
  ok(true, "it reloads into the current one once the server answers");
  await page.waitForTimeout(1500);
  ok(await kept() === current && !(await page.getByTestId("update-bar").count()), "and the offline copy is the current one again");

  await page.evaluate(() => sessionStorage.clear());
  await makeOld(); await openOffline(); await page.getByRole("button", { name: "Try again" }).waitFor();
  await page.mouse.click(5, 300);
  down = () => false;
  await page.waitForFunction((s) => document.querySelector('script[type="module"][src*="/assets/"]')?.getAttribute("src") === s, current, { timeout: 15000 });
  ok(true, "a tap on \"can't be reached\" doesn't stop it");
  await page.waitForTimeout(1500);

  await page.evaluate(() => sessionStorage.clear());
  await makeOld(); await openOffline((u) => u === "/" || u === "/api/about"); await page.locator(".pagebar").waitFor();
  await page.mouse.click(5, 300);
  down = () => false;
  await page.getByTestId("update-bar").waitFor();
  ok(await script() === "/assets/index-old.js" && /An update is available/.test(await page.getByTestId("update-bar").innerText()), "in use already: it says so instead of reloading");
  await page.getByTestId("update-bar").getByRole("button", { name: "Reload" }).click();
  await page.waitForFunction((s) => document.querySelector('script[type="module"][src*="/assets/"]')?.getAttribute("src") === s, current);
  ok(true, "Reload opens the current one");
  console.log(`\nAll ${n} checks passed.`);
} catch (e) { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/failed.png` }); throw e; }
finally { await browser.close(); proxy.closeAllConnections(); proxy.close(); }
