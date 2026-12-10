// README screenshots, from an install with the (fictional) demo data plus made-up history:
//   curl -XPOST $BASE/api/setup/demo && curl -XPOST $BASE/api/setup/complete
//   BASE=http://localhost:3104 node screenshot-data.mjs     (five months of fictional brews, for Insights)
//   BASE=http://localhost:3104 node screenshots.mjs        → docs/screenshots/*.png
// Every shot in dark mode (the app's default); desktop-* shots at 1440×900.
import { chromium } from "playwright";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BASE = process.env.BASE || "http://localhost:3104";
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../docs/screenshots");
// iPhone 18 Pro Max: 2868 × 1320 px at 3× = 440 × 956 points.
const PHONE = { viewport: { width: 440, height: 956 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
  userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1" };

const shots = {
  async recipes(p) {
    await p.goto(`${BASE}/#/brew/recipes`);
    await p.getByTestId("recipe-toggle").first().click();
  },
  async timer(p) {
    await p.goto(`${BASE}/#/brew/recipes`);
    // A pour-over recipe: more steps on screen than an AeroPress.
    await p.locator(".card", { has: p.getByText("Hoffmann V60", { exact: false }) }).getByTestId("recipe-brew").first().click();
    await p.getByRole("button", { name: "Ready to brew" }).click();
    await p.getByRole("button", { name: "Start timer" }).click();
    await p.waitForTimeout(16500);
  },
  async guide(p) {
    await p.goto(`${BASE}/#/brew/guide`);
    await p.getByTestId("converter-results").waitFor();
  },
  async discover(p) {
    await p.goto(`${BASE}/#/discover/board`);
  },
  async stash(p) {
    await p.goto(`${BASE}/#/brew/stash`);
  },
  async insights(p) {
    await p.goto(`${BASE}/#/brew/insights`);
    await p.getByRole("button", { name: "90 days" }).click();
  },
  async "desktop-insights"(p) {
    await p.goto(`${BASE}/#/brew/insights`);
    await p.getByRole("button", { name: "90 days" }).click();
  },
  async "desktop-log"(p) {
    await p.goto(`${BASE}/#/brew/log`);
    await p.getByRole("button", { name: /^Filters/ }).click();
    await p.getByTestId("facet-roaster").getByRole("button", { name: /^Example Roasters/ }).click();
    await p.getByTestId("facet-method").getByRole("button", { name: /^Pour-over/ }).click();
    await p.getByTestId("filter-show").click();
  },
};
const DESKTOP = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5 };

const b = await chromium.launch();
for (const [name, go] of Object.entries(shots)) {
  const ctx = await b.newContext({ ...(name.startsWith("desktop") ? { ...DESKTOP, colorScheme: "dark" } : { ...PHONE, colorScheme: "dark" }), timezoneId: "UTC" });
  const p = await ctx.newPage();
  await go(p);
  await p.waitForTimeout(600);
  await p.screenshot({ path: `${OUT}/${name}.png` });
  console.log(`✓ ${name}`);
  await ctx.close();
}
await b.close();
// Shrink: 256-colour palette PNGs are about a third of the size and look the same at phone scale.
import { execFileSync } from "node:child_process";
try {
  execFileSync("python3", ["-c", `import sys,glob
from PIL import Image
for f in glob.glob(sys.argv[1] + "/*.png"):
    Image.open(f).convert("RGB").quantize(256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).save(f, optimize=True)`, OUT]);
  console.log("✓ shrunk");
} catch { console.log("(Pillow not found — PNGs left full size)"); }
