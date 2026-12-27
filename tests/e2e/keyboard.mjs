// Keyboard and screen-reader basics for dialogs and menus (on demo data, sign-in off):
// focus moves into a dialog, Tab stays inside it, the page behind is inert, Escape closes the top
// dialog only and focus returns to what opened it; the "⋯" menu works with arrow keys.
//   BASE=http://localhost:3110 node keyboard.mjs
import { chromium, webkit, firefox } from "playwright";

const BASE = process.env.BASE ?? "http://localhost:3103";
const ENGINE = { chromium, webkit, firefox }[process.env.BROWSER ?? "chromium"] ?? chromium;
const browser = await ENGINE.launch();
const p = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
let pass = 0, fail = 0;
const check = (ok, what) => { console.log(`${ok ? "✓" : "✗"} ${what}`); ok ? pass++ : fail++; };
const focused = () => p.evaluate(() => {
  const a = document.activeElement;
  const dlg = a?.closest('[role="dialog"]');
  return { tag: a?.tagName, text: (a?.getAttribute("aria-label") || a?.textContent || "").trim().slice(0, 40), testid: a?.getAttribute("data-testid"), dialog: dlg?.getAttribute("aria-label") ?? null };
});
const inertRoot = () => p.evaluate(() => document.getElementById("root")?.hasAttribute("inert") ?? false);

try {
  await p.goto(`${BASE}/#/brew/recipes`);
  const brewBtn = p.locator('[data-testid="recipe-1001"] [data-testid="recipe-brew"]');
  await brewBtn.focus();
  await p.keyboard.press("Enter");
  await p.getByRole("dialog", { name: "Brew setup" }).waitFor();
  check((await focused()).dialog === "Brew setup", "opening a dialog moves focus into it");
  check(await inertRoot(), "the page behind is inert");
  // Tab and Shift+Tab never leave the dialog.
  let outside = 0;
  for (let i = 0; i < 40; i++) { await p.keyboard.press("Tab"); if ((await focused()).dialog !== "Brew setup") outside++; }
  for (let i = 0; i < 15; i++) { await p.keyboard.press("Shift+Tab"); if ((await focused()).dialog !== "Brew setup") outside++; }
  check(outside === 0, `Tab and Shift+Tab stay in the dialog (${outside} escapes)`);
  // A nested dialog: the ratio calculator from Brew setup.
  const calcLink = p.getByRole("dialog", { name: "Brew setup" }).getByRole("button", { name: "Ratio calculator" });
  await calcLink.focus();
  await p.keyboard.press("Enter");
  await p.getByRole("dialog", { name: "Ratio calculator" }).waitFor();
  check((await focused()).dialog === "Ratio calculator", "a nested dialog takes focus");
  check(await p.evaluate(() => [...document.querySelectorAll('[role="dialog"]')].find((d) => d.getAttribute("aria-label") === "Brew setup")?.hasAttribute("inert")), "the dialog underneath is inert");
  await p.keyboard.press("Escape");
  await p.getByRole("dialog", { name: "Ratio calculator" }).waitFor({ state: "detached" });
  check(await p.getByRole("dialog", { name: "Brew setup" }).isVisible(), "Escape closes only the top dialog");
  check((await focused()).text === "Ratio calculator", "focus returns to the button that opened it");
  check(!(await p.evaluate(() => [...document.querySelectorAll('[role="dialog"]')].some((d) => d.hasAttribute("inert")))), "the remaining dialog is usable again");
  await p.keyboard.press("Escape");
  await p.getByRole("dialog", { name: "Brew setup" }).waitFor({ state: "detached" });
  check((await focused()).testid === "recipe-brew", "closing the last dialog returns focus to the recipe's Brew button");
  check(!(await inertRoot()), "and the page is usable again");
  // A dialog whose field asks for focus keeps it (Add a bag: the name field, else the title).
  await p.goto(`${BASE}/#/brew/stash`);
  // The stars: one Tab stop; the arrows move and pick, Space clears.
  const brewId = (await (await fetch(`${BASE}/api/brews`)).json())[0].id;
  await p.goto(`${BASE}/#/brew/log/brew-${brewId}`);
  await p.getByTestId("brew-rate").click();
  const stars = p.getByRole("radiogroup", { name: "Rating" });
  await stars.locator('[tabindex="0"]').focus();
  check(await stars.locator('[tabindex="0"]').count() === 1, "the stars are one Tab stop");
  const star = () => p.evaluate(() => [document.activeElement.getAttribute("aria-label"), document.activeElement.getAttribute("aria-checked")].join());
  await p.keyboard.press("Home");
  await p.keyboard.press("ArrowRight");
  check(await star() === "1 star,true", `arrows move and pick a rating (${await star()})`);
  await p.keyboard.press("Tab");
  check(!(await p.evaluate(() => document.activeElement.closest('[role="radiogroup"]'))), "Tab leaves the stars");
  p.once("dialog", (d) => d.accept());
  await p.keyboard.press("Escape");
  await p.getByTestId("brew-details").waitFor({ state: "detached" });
  await p.goto(`${BASE}/#/brew/stash`);
  // The "⋯" menu: Enter opens it on its first item, arrows move, Escape returns to the button.
  const more = p.locator('[data-testid="bag-1"] .menu .icon-btn');
  await more.focus();
  await p.keyboard.press("Enter");
  await p.getByRole("menu").waitFor();
  const first = await focused();
  await p.keyboard.press("ArrowDown");
  const second = await focused();
  await p.keyboard.press("End");
  const last = await focused();
  await p.keyboard.press("ArrowDown");
  const wrapped = await focused();
  check(first.text && second.text && first.text !== second.text && wrapped.text === first.text && last.text !== first.text, `menu: ${first.text} → ${second.text} … ${last.text} → wraps to ${wrapped.text}`);
  await p.keyboard.press("Escape");
  check(!(await p.getByRole("menu").count()) && (await focused()).text.startsWith("More actions"), "Escape closes the menu and focus is back on its button");
  // Open an item from the keyboard: a dialog, and back.
  await p.keyboard.press("Enter");
  await p.getByRole("menuitem", { name: "Edit" }).focus();
  await p.keyboard.press("Enter");
  await p.getByRole("dialog").first().waitFor();
  check((await focused()).dialog != null, "a menu item opens its dialog with focus inside");
  await p.keyboard.press("Escape");
} catch (e) {
  check(false, e.message.split("\n")[0]);
  await p.screenshot({ path: "keyboard-fail.png" }).catch(() => {});
}
check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
console.log(`\n${pass} passed, ${fail} failed`);
await browser.close();
process.exit(fail ? 1 : 0);
