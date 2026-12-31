// Keeps the look from drifting: one set of text sizes, corners, colours and controls (CLAUDE.md "Styling rules").
// A failure here means "use the existing token or component", not "add the value to a list".
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const root = new URL("../src/web/", import.meta.url);
const css = readFileSync(new URL("styles.css", root), "utf8").replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
const lines = css.split("\n").map((text, i) => ({ text, at: `styles.css:${i + 1}: ${text.trim().slice(0, 140)}` }));
const tsx = readdirSync(root, { recursive: true }).map(String).filter((f) => f.endsWith(".tsx")).flatMap((f) =>
  readFileSync(new URL(f, root), "utf8").split("\n").map((text, i) => ({ text, at: `${f}:${i + 1}: ${text.trim().slice(0, 140)}` })));
const none = (found, why) => assert.deepEqual(found.map((l) => l.at), [], why);
/** Every value a property is given, outside the tokens' own definitions. */
const values = (prop) => lines.flatMap((l) => [...l.text.matchAll(new RegExp(`(?<![\\w-])${prop}:\\s*([^;}]+)`, "g"))].map((m) => ({ ...l, value: m[1].trim() })));

/** Each file's dialogs, and the screen of the visual check that opens it ("x: see y.mjs" = that test opens and measures it). */
const DIALOGS = {
  "AvatarCrop.tsx": ["Your picture: see household.mjs"],
  "CaffeineInfo.tsx": ["dialog: Caffeine estimates"],
  "ItemsTransfer.tsx": ["dialog: Import items", "dialog: Export items", "dialog: Import items", "dialog: Import items"],
  "Setup.tsx": ["Filters for a new brewer: see library-recipes.mjs", "Recipes for a new brewer: see library-recipes.mjs"],
  "brew/Accessories.tsx": ["dialog: Accessory editor"],
  "brew/AidenProfile.tsx": ["Send to Aiden: see aiden.mjs", "Import a brew.link: see aiden.mjs"],
  "brew/AidenSync.tsx": ["dialog: Sync with Aiden", "dialog: Delete, also from the Aiden", "dialog: Which one to keep"],
  "brew/Assistant.tsx": ["dialog: Brewlab assistant"],
  "brew/BrewLog.tsx": ["Brew details", "dialog: Log a brew"],
  "brew/BrewPhotos.tsx": ["dialog: Brew photo"],
  "brew/CoffeeJson.tsx": ["Open CoffeeJSON bag", "Bag share as CoffeeJSON"],
  "brew/FilterStock.tsx": ["filter-add-pack", "filter-past"],
  "brew/Filters.tsx": ["dialog: Filter library", "dialog: Filter editor"],
  "brew/Gear.tsx": ["dialog: Gear editor", "dialog: Suggest to the library", "dialog: Gear library"],
  "brew/GearCare.tsx": ["dialog: Gear care"],
  "brew/PhotoLibrary.tsx": ["Brew Log photo viewer"],
  "brew/QrScanner.tsx": ["Scan a CoffeeJSON code"],
  "brew/Recipes.tsx": ["dialog: Recipe library", "dialog: Recipe editor"],
  "brew/RecommendBrew.tsx": ["dialog: Recommend a brew"],
  "brew/ScaleDialog.tsx": ["dialog: Resume brew, grinder gone", "dialog: Brew setup", "dialog: Brew setup, a step"],
  "brew/Stash.tsx": ["dialog: Choose a recipe", "dialog: Freeze bag", "dialog: Usage history", "dialog: Finish bag", "dialog: Edit bag"],
  "brew/UseCoffee.tsx": ["dialog: Use coffee", "dialog: Edit use"],
  "brew/Water.tsx": ["dialog: Water library", "dialog: Water editor"],
  "discover/Discover.tsx": ["dialog: Log a coffee", "dialog: Add to avoid list", "dialog: Add candidate"],
  "filters.tsx": ["dialog: Filter brews"],
  "insights/CaffeineDrink.tsx": ["dialog: Add caffeine"],
  "insights/Drill.tsx": ["Insights origin drill"],
};

test("text sizes come from the --fs-* scale (SVG text in charts uses the drawing's own units)", () => {
  const svg = /\.(tick|peak|donut-mid|donut-mid-sub|compass-n|dial-change-word|taste-ref|radar-label|radar-value)\b/;
  none(values("font-size").filter((l) => !/^(var\(--fs-[\w-]+\)|inherit|0)( !important)?$/.test(l.value) && !svg.test(l.text)), "use a --fs-* size");
});

test("weights are 400, 500, 600 or 700", () => {
  none(values("font-weight").filter((l) => !/^(400|500|600|700|inherit|normal)$/.test(l.value)), "use 400, 500, 600 or 700");
});

test("a thin divider is a strip --hair high: a border under 1px on an empty ::before vanishes in Safari", () => {
  none(lines.filter((l) => /::(before|after)[^{]*\{[^}]*border(-\w+)?: 0?\.\d+px/.test(l.text)), "use height: var(--hair) and a background");
});

test("corners come from the --radius-* sizes (4px or less for ticks and bars)", () => {
  const ok = (v) => v.split(/\s+/).every((x) => /^(0|[1-4]px|50%|inherit|var\(--(radius|radius-small|radius-control|radius-pill|card-radius)\))$/.test(x));
  none(values("border(?:-[a-z]+)*-radius").filter((l) => !ok(l.value)), "use a --radius-* size");
});

test("small capitals are only for metric-card labels, month headings and the date block", () => {
  none(lines.filter((l) => /text-transform:\s*uppercase/.test(l.text) && !/^(\.tile-head|\.log-month-head\.eyebrow|\.entry-date|\.dial-landed::first-letter)\b/.test(l.text.trim())), "sentence case elsewhere");
});

test("the card gradient is only for featured cards", () => {
  const users = [...css.matchAll(/([^{}]+)\{[^{}]*var\(--card-gradient\)[^{}]*\}/g)].map((m) => m[1].trim());
  assert.deepEqual(users.filter((s) => !/^(\.card\.coffee-hero|\.dial-next|\.num-tile[^,]*|\.coffee-condition > \.card|\.card\.featured)$/.test(s)), [], "page headers, metric cards, Freshness and Next cup only");
});

test("what's picked uses --sel and --sel-text", () => {
  const picked = /^(?!.*:not\(\.on\)).*(\.seg|\.tabs|\.toggles|\.chip|\.ptag|\.ratio-lock|\.nav)[^,{]*\.on\b[^{]*\{[^}]*(background: (?!none|var\(--sel\))|[^-]color: var\(--accent-(soft|ink)\))/;
  none(lines.filter((l) => picked.test(l.text)), "use --sel behind --sel-text");
});

test("on/off settings are switches, and an empty choice says None", () => {
  none(tsx.filter((l) => (/\? "On" : "Off"/.test(l.text) && /<button|<\/button>/.test(l.text)) || /\[(true|false), "(On|Off)"\]/.test(l.text)), "use <Switch>");
  none(tsx.filter((l) => /— ?none/i.test(l.text)), 'an empty choice is "None"');
  none(tsx.filter((l) => /<option value="">—</.test(l.text)), 'an empty choice is "None" or "Not set"');
  none(tsx.filter((l) => /role="switch"/.test(l.text) && !l.at.startsWith("ui.tsx")), "use <Switch>");
});

test("no text sizes, corners or fixed colours in style={{…}}", () => {
  none(tsx.filter((l) => /style=\{\{[^}]*(fontSize|borderRadius|fontWeight|(?:color|background): "#)/.test(l.text)), "put it in styles.css, with a token");
});

test("a × is a plain one: row-x beside a field or row, ptag-x (or a tag's own) in a chip", () => {
  // The button's opening tag may start a line or two above its ×.
  const wrong = tsx.map((l, i) => {
    if (!/×<\/button>/.test(l.text)) return null;
    const upTo = tsx.slice(Math.max(0, i - 3), i + 1).map((x) => x.text).join(" "), tag = upTo.slice(upTo.lastIndexOf("<button"));
    return /className="(row-x|ptag-x)"/.test(tag) || !/className=/.test(tag) ? null : l;
  }).filter(Boolean);
  none(wrong, "use <RemoveButton>");
});

test("text fields are one height with one corner: --field-h and --radius, set once", () => {
  assert.match(css, /\ninput, select, textarea \{[^}]*border-radius: var\(--radius\);[^}]*min-height: var\(--field-h\);/);
  // One column in a grouped form, whatever the field holds.
  assert.match(css, /div\.group > \.field > :is\(input:not\(\.switch\), select, textarea\.one-line, \.date-clear, [^)]*\)[^{]*\{\s*flex: 0 0 var\(--box-w\)/);
  none(lines.filter((l) => /^div\.group > \.field > (input|select|\.date-clear|\.with-suffix|\.list-entry|\.elev-range)[^{]*\{[^}]*max-width: \d/.test(l.text.trim())), "a grouped form's boxes share --box-w");
  // Boxes that aren't fields in a form: search and filter pickers (pills), a tag being typed, a note under a range, a card's own picker.
  const own = /^(\.search-wrap input|select\.pill-select|\.small-select|\.ptag-add input|\.range-row \.range-note|\.accent-swatch\.custom input|input\[type="(checkbox|radio)"\]|div\.group > (input|textarea\.step-detail) )/;
  none(lines.filter((l) => /^[^{]*\b(input|select|textarea)\b(\[type="[a-z]+"\])?\s*(,[^{]*)?\{[^}]*(min-height|border-radius): (?!var\(--(field-h|radius)\))/.test(l.text.trim()) && !own.test(l.text.trim()) && !/opacity: 0;/.test(l.text)), "leave the height and corner to the base rule");
});

test("icons are drawn in one style: Glyph or Icon, never an arrow or ⋯ typed as text", () => {
  none(tsx.filter((l) => /viewBox="0 0 24 24"/.test(l.text) && [...l.text.matchAll(/strokeWidth="([\d.]+)"/g)].some((m) => !["1.8", "2"].includes(m[1]))), "a 24-unit icon has 1.8 lines (2 when it's under 18px)");
  none(tsx.filter((l) => />\s*[⋯›‹❄↑↓]\s*(\uFE0E)?</.test(l.text) || /\? "\s*[↑↓]"/.test(l.text)), "use <Glyph>");
});

test("pickers and search boxes have fully rounded ends", () => {
  for (const sel of [".seg {", ".seg button {", ".search-wrap input {", "select.pill-select {"]) {
    const rule = lines.find((l) => l.text.startsWith(sel));
    assert.match(rule?.text ?? "", /border-radius: var\(--radius-pill\)/, sel);
  }
});

test("cards, and the lists they sit in, share one spacing", () => {
  for (const [sel, gap] of [[".stack {", "cards"], [".cards {", "cards"], [".rows {", "cards"], [".log-month {", "cards"], [".insight-card {", "parts"], [".insight-body {", "parts"], [".mini-fresh {", "lines"], [".bag-left {", "lines"]]) {
    const rule = lines.find((l) => l.text.startsWith(sel));
    assert.match(rule?.text ?? "", new RegExp(`gap: var\\(--gap-${gap}\\)`), sel);
  }
});

test("a width worked out from a gap uses that gap's token", () => {
  for (const l of lines.filter((x) => /^\.(coffee-condition > \*|insights-grid) \{/.test(x.text))) assert.match(l.text, /calc\([^;]*var\(--gap-cards\)/, l.at);
});

test("the shared pieces are used, never built by hand (parts.tsx, ui.tsx)", () => {
  const built = (re, use, where = "parts.tsx") => none(tsx.filter((l) => re.test(l.text) && !l.at.startsWith(`${where}:`)), `use ${use}`);
  built(/className=(?:"|\{`)seg[ "$]/, "<Seg>");
  built(/className="row-x"/, "<RemoveButton>");
  built(/className="step-head"/, "<ItemHead>");
  built(/className=(?:"|\{`)fold-group/, "<Fold>");
  built(/className="info-panel"|className="info-btn"/, "<Info>, useInfo or a component's info prop", "ui.tsx");
  built(/type="date"/, "<DateInput>", "ui.tsx");
  built(/role="dialog"/, "<FullScreen>", "ui.tsx");
});

/** Every rule as { media, sels, decls, at }, comments and urls blanked. */
const rules = (() => {
  const c = css.replace(/url\("[^"]*"\)/g, (u) => "u".repeat(u.length)), out = [], stack = []; let from = 0;
  for (let i = 0; i < c.length; i++) {
    if (c[i] === "{") { stack.push([c.slice(from, i).trim(), i + 1]); from = i + 1; }
    else if (c[i] === "}") { const [sel, b] = stack.pop(); if (!sel.startsWith("@") && !stack.some(([s]) => /keyframes/.test(s))) out.push({ media: stack.map(([s]) => s).join(" "), sels: sel.split(/,(?![^(]*\))/).map((s) => s.trim().replace(/\s+/g, " ")), at: `styles.css:${c.slice(0, b).split("\n").length}`, decls: c.slice(b, i).split(";").filter((d) => d.includes(":")).map((d) => { const k = d.indexOf(":"); return [d.slice(0, k).trim(), d.slice(k + 1).trim()]; }) }); from = i + 1; }
    else if (c[i] === ";" && !stack.length) from = i + 1;
  }
  return out;
})();

test("a look is set in one rule: no value that a later rule with the same selector replaces", () => {
  const last = new Map();
  rules.forEach((r, n) => r.decls.forEach(([k, v]) => { if (!/!important/.test(v)) for (const s of r.sels) last.set(`${r.media}|${s}|${k}`, n); }));
  const dead = rules.flatMap((r, n) => r.decls.filter(([k, v]) => !/!important/.test(v) && r.sels.every((s) => last.get(`${r.media}|${s}|${k}`) > n)).map(([k]) => `${r.at}: ${r.sels[0]} { ${k} }`));
  assert.deepEqual(dead, [], "change the rule that's there instead of adding one after it");
});

test("padding, margins and gaps come from one scale: 1, 2, 3, 4, 6, 8, 10, 12, 14, 16, 20, 24 (more than 24 is room for something, such as an icon)", () => {
  const scale = new Set([0, 1, 2, 3, 4, 6, 8, 10, 12, 14, 16, 20, 24]);
  // Drawn marks are placed by their own size: a 14px dot is centred with -7px, a list's rail leaves 22px.
  const drawn = /^(\.cmp-dot|\.tp-stop|\.range-dot|\.scale-avg-track|\.menu-pop button\.starts-part|ol\.timeline\.steps > li)$/;
  const off = rules.flatMap((r) => r.sels.every((s) => drawn.test(s)) ? [] : r.decls.filter(([k, v]) => /^(padding|margin|gap|row-gap|column-gap)(-|$)/.test(k) && [...v.matchAll(/(?<![\w.])-?(\d+(?:\.\d+)?)px/g)].some((m) => +m[1] <= 24 && !scale.has(+m[1]))).map(([k, v]) => `${r.at}: ${r.sels[0]} { ${k}: ${v} }`));
  assert.deepEqual(off, [], "use a size from the scale");
});

test("layout isn't set in style={{…}}: only what's worked out while it runs (a position, a bar's width, a person's colour)", () => {
  none(tsx.filter((l) => /style=\{\{[^}]*\b(padding|margin|gap|alignSelf|textAlign|flexWrap|display|whiteSpace|userSelect)\b/.test(l.text)), "put it in styles.css");
});

test("every dialog is on the visual check (tests/e2e/layout-audit.mjs), or measured by the test that can open it", () => {
  const audit = readFileSync(new URL("e2e/layout-audit.mjs", import.meta.url), "utf8");
  const made = tsx.filter((l) => /<FullScreen\b/.test(l.text)).reduce((m, l) => { const f = l.at.split(":")[0]; return m.set(f, (m.get(f) ?? 0) + 1); }, new Map());
  assert.deepEqual(Object.fromEntries([...made].sort()), Object.fromEntries(Object.entries(DIALOGS).map(([f, d]) => [f, d.length]).sort()), "a new dialog needs a screen in layout-audit.mjs and a line in DIALOGS");
  for (const name of Object.values(DIALOGS).flat()) {
    const [file, what] = name.split(": see ");
    if (what) assert.match(readFileSync(new URL(`e2e/${what}`, import.meta.url), "utf8"), /checkSpacing\(/, `${what} measures "${file}" with checkSpacing`);
    else assert.ok(audit.includes(name), `layout-audit.mjs has no "${name}"`);
  }
});

test("a unit is inside its box: never beside it, never in the label", () => {
  const bad = [];
  for (const f of readdirSync(root, { recursive: true }).map(String).filter((x) => x.endsWith(".tsx"))) {
    const s = readFileSync(new URL(f, root), "utf8");
    for (const m of s.matchAll(/<(?:NumInput|TimeInput)\b[^\n]*\/>\s*<span[^>]*>\s*(?:g|ml|oz|%|ppm|days?|s|sec|min|hours?|°C|m)\s*<\/span>/g)) if (!/with-suffix/.test(s.slice(Math.max(0, m.index - 80), m.index))) bad.push(`${f}: ${m[0].slice(0, 80)}`);
    // "Coffee (g)" sits beside a lock, with no room for the unit too on a small phone.
    for (const m of s.matchAll(/label="([^"]*\((?:g|ml|oz|%|ppm|days?|seconds|minutes|hours|GH, ppm|KH, ppm|g,[^)]*|g ground|brews)\)[^"]*)"/g)) if (m[1] !== "Coffee (g)") bad.push(`${f}: label "${m[1]}"`);
  }
  assert.deepEqual(bad, [], "use UnitInput");
});

test("a price is typed in PriceInput, which always shows its cents", () => {
  const bad = [];
  for (const f of readdirSync(root, { recursive: true }).map(String).filter((x) => x.endsWith(".tsx")))
    for (const m of readFileSync(new URL(f, root), "utf8").matchAll(/<(?:NumInput|UnitInput)\b[^\n]*?(?:id="[^"]*price"|money\.code|priceCurrency)[^\n]*/gi)) bad.push(`${f}: ${m[0].slice(0, 80)}`);
  assert.deepEqual(bad, [], "use PriceInput");
});
