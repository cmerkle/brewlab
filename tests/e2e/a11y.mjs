// Automated accessibility check (axe-core, WCAG 2.1 A/AA rules) of the main screens and dialogs in
// both themes, on a phone and a desktop, signed out and in. A tool pass: it catches missing names,
// labels, contrast and ARIA misuse — not a substitute for trying it with a screen reader.
//   BASE=http://localhost:3110 node a11y.mjs        (an install with demo data, sign-in off)
import { chromium, devices } from "playwright";
import AxeBuilder from "@axe-core/playwright";

const BASE = process.env.BASE ?? "http://localhost:3103";
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY, "i") : null;
const browser = await chromium.launch();
const SCREENS = [
  { name: "Recipes", hash: "brew/recipes" },
  { name: "Recipe expanded", hash: "brew/recipes", act: (p) => p.locator('[data-testid="recipe-1001"] [data-testid="recipe-toggle"]').click() },
  { name: "Stash", hash: "brew/stash" },
  { name: "Brew log", hash: "brew/log" },
  { name: "Insights", hash: "brew/insights" },
  { name: "Insights taste", hash: "brew/insights/taste" },
  { name: "Insights brewing", hash: "brew/insights/brewing" },
  { name: "Gear", hash: "brew/gear/grinders" },
  { name: "Gear brewers", hash: "brew/gear/brewers" },
  { name: "Gear filters", hash: "brew/gear/filters" },
  { name: "Gear filter library", hash: "brew/gear/filters", act: async (p) => { await p.getByRole("button", { name: "Add gear" }).click(); await p.getByTestId("add-new").click(); await p.locator("[data-testid=filter-library] li").first().waitFor(); } },
  { name: "Gear filter editor", hash: "brew/gear/filters", act: async (p) => { await p.getByRole("button", { name: "Add gear" }).click(); await p.getByTestId("add-blank").click(); await p.getByTestId("fe-fit-add").click(); } },
  { name: "Water", hash: "brew/water" },
  { name: "Guide", hash: "brew/guide" },
  { name: "Discover", hash: "discover/board" },
  { name: "Your taste", hash: "discover/taste" },
  { name: "More", hash: "more" },
  ...["brewing", "discover", "household", "data", "app"].map((t) => ({ name: `Settings · ${t}`, hash: `more/settings/${t}` })),
  { name: "Brew setup", hash: "brew/recipes", act: (p) => p.locator('[data-testid="recipe-1001"] [data-testid="recipe-brew"]').click() },
  { name: "Timer", hash: "brew/recipes", act: async (p) => { await p.locator('[data-testid="recipe-1001"] [data-testid="recipe-brew"]').click(); await p.getByRole("button", { name: "Ready to brew" }).click(); } },
  { name: "Save to Brew Log", hash: "brew/recipes", act: async (p) => { await p.locator('[data-testid="recipe-1001"] [data-testid="recipe-brew"]').click(); await p.getByRole("button", { name: "Ready to brew" }).click(); await p.getByRole("button", { name: "Start timer" }).click(); await p.getByRole("button", { name: "Finish" }).click(); } },
  { name: "Brew details", hash: "brew/log", act: (p) => p.getByTestId("brew-details-open").first().click() },
  { name: "Add a bag", hash: "brew/stash", act: (p) => p.getByRole("button", { name: "Add a bag" }).click().then(() => p.getByTestId("add-new").click()) },
  ...["best", "settings", "compare", "compass", "progress"].map((t) => ({ name: `Coffee page dialing in ${t}`, hash: "brew/stash/bag-1", act: async (p) => {
    await p.getByTestId(`dial-tab-${t}`).click();
    if (t === "settings") await p.getByTestId("dial-filter-custom").click().catch(() => {});
  } })),
  { name: "Freeze bag", hash: "brew/stash", act: async (p) => { await p.getByTestId("bag-1").getByRole("button", { name: /^More actions for/ }).click(); await p.getByRole("menuitem", { name: "Freeze…" }).click(); } },
  { name: "Storage history", hash: "brew/stash", act: async (p) => { await p.getByTestId("bag-1").getByRole("button", { name: /More actions for/ }).click(); await p.getByRole("menuitem", { name: "Storage history" }).click(); } },
  { name: "Gear editor", hash: "brew/gear/grinders", act: (p) => p.locator('[data-testid="gear-ode-gen2"]').getByRole("button", { name: "Edit" }).click() },
];
const results = [];
for (const theme of ["dark", "light"]) {
  for (const [dev, opts] of [["phone", devices["iPhone 13"]], ["desktop", { viewport: { width: 1280, height: 800 } }]]) {
    const ctx = await browser.newContext(opts);
    await ctx.addInitScript((t) => { try { localStorage.setItem("brewlab.theme", JSON.stringify(t)); localStorage.removeItem("brewlab.activeBrew"); } catch {} }, theme);
    for (const s of SCREENS.filter((x) => !ONLY || ONLY.test(x.name))) {
      const p = await ctx.newPage();
      await p.goto(`${BASE}/#/${s.hash}`);
      await p.reload();
      await p.waitForLoadState("networkidle");
      try {
        if (s.act) await s.act(p);
        await p.waitForTimeout(300);
        const r = await new AxeBuilder({ page: p }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
        for (const v of r.violations) results.push({ where: `${theme} ${dev} · ${s.name}`, id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 3).map((n) => n.target.join(" ") + (n.any?.[0]?.message ? ` — ${n.any[0].message}` : "")) });
      } catch (e) {
        results.push({ where: `${theme} ${dev} · ${s.name}`, id: "could-not-open", impact: "n/a", help: e.message.split("\n")[0], nodes: [] });
      }
      await p.close();
    }
    await ctx.close();
  }
}
await browser.close();
// One line per rule, with where it happened.
const byRule = new Map();
for (const r of results) {
  const k = `${r.id} (${r.impact}): ${r.help}`;
  byRule.set(k, [...(byRule.get(k) ?? []), r]);
}
for (const [k, rs] of byRule) {
  console.log(`\n✗ ${k} — ${rs.length} screen(s)`);
  for (const r of rs.slice(0, 4)) console.log(`   ${r.where}: ${r.nodes.join(" | ")}`);
}
console.log(results.length ? `\n${byRule.size} rule(s) failing` : "No axe violations.");
process.exit(results.length ? 1 : 0);
