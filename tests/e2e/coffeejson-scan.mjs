// CoffeeJSON QR codes: scanned live with the camera (Chromium's fake camera plays a QR made here), read from a photo,
// and refused clearly when the code points to a page (a hosted code; Brewlab never fetches links) or isn't CoffeeJSON.
// Run against a Brewlab with demo data: BASE=http://127.0.0.1:3175 node coffeejson-scan.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import QRCode from "qrcode";
import { chromium, devices } from "playwright";

const base = process.env.BASE ?? "http://127.0.0.1:3175";
let passed = 0;
const ok = (msg) => { passed++; console.log(`✓ ${msg}`); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "brewlab-qr-"));

const docLink = (doc) => `https://coffeejson.org/r?d=${zlib.deflateSync(Buffer.from(JSON.stringify(doc))).toString("base64url")}`;
const bag = { coffeejson: "1.3", beans: [{ name: "Scanned Peaberry", roaster: { name: "Example Roastery" }, roast_level: "light" }],
  recipes: [{ title: "Scanned Cone Cup", recommended: true, coffee: { value: 15, unit: "gram" }, water: { value: 250, unit: "gram" }, steps: [{ at_s: 0, to_water: { value: 250, unit: "gram" } }] }] };

/** A Y4M video (what Chromium's fake camera plays) of a QR code: dark modules on white, with a quiet zone. */
function qrVideo(text, file) {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: "M" });
  const W = 640, H = 480, n = modules.size, px = Math.floor(440 / (n + 8)), side = px * (n + 8);
  const x0 = Math.floor((W - side) / 2), y0 = Math.floor((H - side) / 2);
  const Y = Buffer.alloc(W * H, 120); // grey around the white card, like a table
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const mx = Math.floor(x / px) - 4, my = Math.floor(y / px) - 4;
    const dark = mx >= 0 && my >= 0 && mx < n && my < n && modules.get(my, mx);
    Y[(y0 + y) * W + x0 + x] = dark ? 16 : 235;
  }
  const UV = Buffer.alloc((W / 2) * (H / 2) * 2, 128);
  const frames = [];
  for (let i = 0; i < 10; i++) frames.push(Buffer.from("FRAME\n"), Y, UV);
  fs.writeFileSync(file, Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`), ...frames]));
}

const video = path.join(dir, "code.y4m");
qrVideo(docLink(bag), video);
// The photo checks get a camera that sees no code (a separate browser): with the code in view, the live scan would read it
// and close the scanner before a photo could be picked.
const blank = path.join(dir, "blank.y4m");
{ const W = 640, H = 480, Y = Buffer.alloc(W * H, 120), UV = Buffer.alloc((W / 2) * (H / 2) * 2, 128), f = [];
  for (let i = 0; i < 10; i++) f.push(Buffer.from("FRAME\n"), Y, UV);
  fs.writeFileSync(blank, Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`), ...f])); }
const launch = async (file) => {
  const b = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${file}`] });
  const c = await b.newContext({ ...devices["iPhone SE"], serviceWorkers: "block" });
  await c.grantPermissions(["camera"], { origin: base });
  const p = await c.newPage();
  p.on("pageerror", (e) => errors.push(e.message));
  return { b, p };
};
const errors = [];
let { b: browser, p: page } = await launch(video);
const openSheet = async () => {
  await page.goto("about:blank"); // a fresh load: going to the same #hash wouldn't close the sheet left open before
  await page.goto(`${base}/#/brew/stash`);
  await page.getByRole("button", { name: "Add a bag" }).click();
  await page.getByTestId("add-coffeejson").click();
  return page.getByTestId("cj-import");
};
try {
  // Live: Scan… opens the camera; the code is read on its own and the coffee and its recipe are listed.
  let sheet = await openSheet();
  await sheet.getByTestId("cj-scan").click();
  const scanner = page.getByTestId("qr-scanner");
  await scanner.locator("video").waitFor();
  await page.getByTestId("cj-bean").filter({ hasText: "Scanned Peaberry" }).waitFor({ timeout: 20000 });
  await page.getByTestId("cj-pick-row").filter({ hasText: "Scanned Cone Cup" }).getByTestId("cj-recommended").waitFor();
  assert.equal(await scanner.count(), 0, "the scanner closes once it has read the code");
  // The camera is off again once the scanner has closed.
  assert.equal(await page.evaluate(() => [...document.querySelectorAll("video")].some((v) => v.srcObject && v.srcObject.active)), false);
  ok("live scan: the camera reads the code, the coffee and its recipe are listed, and the camera turns off");

  // A photo of a code (from here on, the camera sees no code).
  await browser.close();
  ({ b: browser, p: page } = await launch(blank));
  sheet = await openSheet();
  await sheet.getByTestId("cj-scan").click();
  const png = path.join(dir, "code.png");
  await QRCode.toFile(png, docLink({ coffeejson: "1.3", beans: [{ name: "Photographed Lot", roaster: { name: "Example Roastery" } }] }), { margin: 4, scale: 8 });
  await page.getByTestId("qr-photo").setInputFiles(png);
  await page.getByTestId("cj-bean").filter({ hasText: "Photographed Lot" }).waitFor();
  ok("a photo of a code opens it too");

  // A photo with no code says so, and the scanner stays open.
  sheet = await openSheet();
  await sheet.getByTestId("cj-scan").click();
  const plain = path.join(dir, "plain.svg");
  fs.writeFileSync(plain, `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="#ddd"/></svg>`);
  await page.getByTestId("qr-photo").setInputFiles(plain);
  await page.getByTestId("qr-scanner").getByRole("alert").getByText(/No QR code was found|couldn't read that photo/).waitFor();
  ok("a photo without a code says so");

  // A hosted code (a page, no ?d=) isn't fetched: it says how to open it instead. A code that isn't a link isn't CoffeeJSON.
  for (const [text, expected, what] of [
    ["https://coffeejson.org/r/?s=example-recipe", /points to a page on coffeejson\.org/, "a hosted code isn't fetched; it says how to open it instead"],
    ["WIFI:T:WPA;S:Example;P:secret;;", /isn't a CoffeeJSON code/, "a code that isn't CoffeeJSON says so"],
  ]) {
    const f = path.join(dir, `other-${passed}.png`);
    await QRCode.toFile(f, text, { margin: 4, scale: 8 });
    await page.getByTestId("qr-photo").setInputFiles(f);
    await page.getByTestId("cj-import").getByText(expected).waitFor();
    assert.equal(await page.getByTestId("cj-bean").count(), 0);
    ok(what);
    await page.getByTestId("cj-scan").click();
  }

  // Back closes the scanner (and the camera) without reading anything.
  await page.getByRole("button", { name: "Back" }).last().click();
  await page.getByTestId("qr-scanner").waitFor({ state: "detached" });
  ok("Back closes the scanner");

  await page.route("**/assets/jsQR-*.js", (route) => route.abort());
  await page.addInitScript(() => {
    if (!navigator.mediaDevices) return;
    window.cameraRequests = 0;
    const openCamera = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (...args) => {
      window.cameraRequests++;
      return openCamera(...args);
    };
  });
  sheet = await openSheet();
  await sheet.getByTestId("cj-scan").click();
  await page.getByText(/couldn't load the QR reader/).waitFor();
  assert.equal(await page.getByRole("button", { name: /Choose a photo/ }).count(), 0);
  await page.getByRole("button", { name: "Back" }).last().click();
  assert.equal(await page.evaluate(() => window.cameraRequests), 0);
  ok("a failed decoder load does not open the camera");

  assert.deepEqual(errors, []);
  ok("no page errors");
} catch (e) {
  console.error(e);
  await page.screenshot({ path: path.join(dir, "failure.png") }).catch(() => {});
  console.error(`screenshot: ${path.join(dir, "failure.png")}`);
  process.exitCode = 1;
} finally {
  await browser.close();
  console.log(`${passed} passed, ${process.exitCode ? 1 : 0} failed`);
}
