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

test("text sizes come from the --fs-* scale (SVG text in charts uses the drawing's own units)", () => {
  const svg = /\.(tick|peak|donut-mid|donut-mid-sub|compass-n|dial-change-word|taste-ref|radar-label|radar-value)\b/;
  none(values("font-size").filter((l) => !/^(var\(--fs-[\w-]+\)|inherit|0)( !important)?$/.test(l.value) && !svg.test(l.text)), "use a --fs-* size");
});

test("weights are 400, 500, 600 or 700", () => {
  none(values("font-weight").filter((l) => !/^(400|500|600|700|inherit|normal)$/.test(l.value)), "use 400, 500, 600 or 700");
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
  none(wrong, 'use className="row-x"');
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
