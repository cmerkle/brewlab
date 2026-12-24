// Settings → App → Appearance: every preset keeps text readable, and any accent is moved until its button text,
// its marks and the chart colour derived from it are readable (WCAG contrast).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { THEME_PRESETS, ACCENT_SWATCHES, palette, contrast, over, DEFAULT_APPEARANCE, themeVars, toOklab, chartBase, mixOklab, DIST_STEPS } from "../dist/shared/theme.js";

const FILL = [118, 118, 128, 0.24]; // dark --fill (a control on a card)

test("every preset keeps text and muted text readable on its backgrounds", () => {
  for (const p of THEME_PRESETS) for (const mode of ["light", "dark"]) {
    const s = p[mode];
    for (const bg of [s.bg, s.surface, s.surface2]) {
      assert.ok(contrast(s.text, bg) >= 7, `${p.id} ${mode} text on ${bg}`);
      assert.ok(contrast(s.muted, bg) >= 4.5, `${p.id} ${mode} muted ${s.muted} on ${bg}: ${contrast(s.muted, bg).toFixed(2)}`);
    }
    if (mode === "dark") assert.ok(contrast(s.muted, over(FILL, s.surface)) >= 4.5, `${p.id} muted on a control`);
  }
});

test("accents are adjusted until buttons, marks and charts are readable", () => {
  const picks = [...ACCENT_SWATCHES.map((s) => s.hex), "#ffff00", "#ffffff", "#000000", "#00ff00", "#123456"];
  for (const p of THEME_PRESETS) for (const accent of picks) for (const mode of ["light", "dark"]) {
    const pal = palette({ preset: p.id, accent }, mode);
    const where = `${p.id} ${mode} ${accent}`;
    assert.ok(contrast(pal.accent, pal.accentInk) >= 4.5, `${where}: button text`);
    assert.ok(contrast(pal.accent, pal.surface) >= 3, `${where}: accent on a card`);
    assert.ok(contrast(pal.chart, pal.surface) >= 3, `${where}: chart on a card`);
    assert.ok(contrast(pal.text, pal.accentSoft) >= 4.5, `${where}: text on the card wash`);
    assert.ok(contrast(pal.muted, pal.accentSoft) >= 4.5, `${where}: muted text on the card wash`);
    assert.ok(contrast(pal.accent, pal.accentSoft) >= 3, `${where}: accent on the card wash`);
    assert.ok(contrast(pal.chart, pal.accentSoft) >= 3, `${where}: chart on the card wash`);
    for (const bg of [pal.surface, pal.surface2, pal.bg, pal.accentSoft]) assert.ok(contrast(pal.accentText, bg) >= 4.5, `${where}: accent text on ${bg}`);
    const bar = over(pal.bar.match(/[\d.]+/g).map(Number), pal.bg); // the tab bar: its active label is accent text
    assert.ok(contrast(pal.accentText, bar) >= 4.5, `${where}: accent text on the tab bar ${bar}: ${contrast(pal.accentText, bar).toFixed(2)}`);
  }
});

test("the default is Classic with Copper; Copper (no accent) keeps its hand-tuned colours", () => {
  assert.deepEqual(DEFAULT_APPEARANCE, { preset: "classic", accent: null });
  const d = palette(DEFAULT_APPEARANCE, "dark");
  assert.equal(d.bg, "#12100e"); assert.equal(d.accent, "#dba476"); assert.equal(d.chart, "#cf7f3e");
  const c = palette({ preset: "neutral", accent: null }, "dark"), l = palette({ preset: "neutral", accent: null }, "light");
  assert.equal(c.accent, "#dba476"); assert.equal(c.chart, "#cf7f3e"); assert.equal(c.bg, "#000000");
  assert.equal(l.accent, "#8a5530"); assert.equal(l.chart, "#a85a22"); assert.equal(l.surface, "#ffffff");
  assert.equal(palette({ preset: "neutral", accent: "not a colour" }, "dark").accent, "#dba476");
});

// The stylesheet paints before the app runs (and for anyone it hasn't stored colours for yet): its values must be the default's.
const css = readFileSync(new URL("../src/web/styles.css", import.meta.url), "utf8");
const tokens = (sel) => {
  const i = css.indexOf(`${sel} {\n`), body = css.slice(i, css.indexOf("\n}", i));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
};
test("the stylesheet's colours are the default palette's", () => {
  for (const [sel, mode] of [[":root", "light"], [':root[data-theme="dark"]', "dark"]]) {
    const t = tokens(sel);
    for (const [k, v] of Object.entries(themeVars(palette(DEFAULT_APPEARANCE, mode)))) assert.equal(t[k], v, `${mode} ${k}`);
  }
  const html = readFileSync(new URL("../src/web/index.html", import.meta.url), "utf8");
  assert.ok(html.includes(palette(DEFAULT_APPEARANCE, "dark").bg) && html.includes(palette(DEFAULT_APPEARANCE, "light").bg), "index.html's first-paint background");
});

test("range bar marks and timer summary text stay legible", () => {
  for (const [sel, mode] of [[":root", "light"], [':root[data-theme="dark"]', "dark"]]) {
    const fill = tokens(sel)["--fill"].match(/\d*\.?\d+/g).map(Number);
    for (const p of THEME_PRESETS) for (const { hex } of ACCENT_SWATCHES) {
      const pal = palette({ preset: p.id, accent: hex }, mode);
      for (const bg of [pal.surface, pal.surface2, pal.accentSoft]) {
        const track = over(fill, bg);
        const at = `${p.id} ${mode} ${hex ?? "Copper"} on ${bg}`;
        assert.ok(contrast(pal.muted, track) >= 3, `${at}: rest segment on the track`);
        assert.ok(contrast(pal.accentText, track) >= 3, `${at}: fill and band outline on the track`);
        assert.ok(contrast(pal.accentText, pal.accentSoft) >= 3, `${at}: tick and outline on the band`);
        assert.ok(contrast(pal.text, bg) >= 3, `${at}: dot against its ring`);
        assert.ok(contrast(pal.text, track) >= 4.5, `${at}: summary text on a chip`);
      }
    }
  }
});

test("the rating colours (1★ red → 5★ green) read on every preset's cards", () => {
  for (const [sel, mode] of [[":root", "light"], [':root[data-theme="dark"]', "dark"]]) {
    const t = tokens(sel), ramp = [0, 1, 2, 3, 4].map((i) => t[`--rate-${i}`]);
    for (const p of THEME_PRESETS) for (const bg of [p[mode].surface, p[mode].surface2]) for (const c of ramp)
      assert.ok(contrast(c, bg) >= 3, `${mode} ${c} on ${p.id} ${bg}: ${contrast(c, bg).toFixed(2)}`);
  }
});

test("chart marks keep their colour: a muted accent's chart colour is given chroma, greys stay grey", () => {
  const chroma = (h) => { const [, a, b] = toOklab(h); return Math.hypot(a, b); };
  for (const p of THEME_PRESETS) for (const s of ACCENT_SWATCHES) for (const mode of ["light", "dark"])
    assert.ok(chroma(palette({ preset: p.id, accent: s.hex }, mode).chart) >= 0.09, `${p.id} ${mode} ${s.label}`);
  assert.equal(chartBase("#808080"), "#808080");
  assert.ok(chroma(chartBase("#a2845e")) > 0.095);
});

test("correlation colours: two distinct hues, each 3:1 on the card, for every accent and preset (greys use Copper's)", () => {
  const dist = (a, b) => { const [l1, a1, b1] = toOklab(a), [l2, a2, b2] = toOklab(b); return Math.hypot(l1 - l2, a1 - a2, b1 - b2); };
  for (const p of THEME_PRESETS) for (const s of [...ACCENT_SWATCHES, { label: "grey", hex: "#808080" }]) for (const mode of ["light", "dark"]) {
    const pal = palette({ preset: p.id, accent: s.hex }, mode), at = `${p.id} ${mode} ${s.label}`;
    for (const c of [pal.corrPos, pal.corrNeg]) assert.ok(contrast(c, pal.surface) >= 3, `${at} ${c}: ${contrast(c, pal.surface).toFixed(2)}`);
    assert.ok(dist(pal.corrPos, pal.corrNeg) >= 0.15, `${at}: ${pal.corrPos} vs ${pal.corrNeg} too alike`);
  }
});

test("answer-spread shades: neighbouring stops stay apart on every preset and accent, the strongest is a 3:1 mark, numbers on them 4.5:1", () => {
  const dist = (a, b) => { const p = toOklab(a), q = toOklab(b); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };
  for (const pr of THEME_PRESETS) for (const mode of ["light", "dark"]) for (const sw of ACCENT_SWATCHES) {
    const pal = palette({ preset: pr.id, accent: sw.hex }, mode), at = `${pr.id} ${mode} ${sw.label}`;
    const steps = DIST_STEPS.map((t) => mixOklab(pal.surface, pal.chart, t / 100));
    assert.ok(dist(pal.surface, steps[0]) >= 0.05, `${at}: stop 1 too close to the card`);
    for (let i = 0; i < 4; i++) assert.ok(dist(steps[i], steps[i + 1]) >= 0.055, `${at}: stops ${i + 1} and ${i + 2} too alike`);
    assert.ok(contrast(steps[4], pal.surface) >= 3, `${at}: stop 5 under 3:1`);
    steps.forEach((bg, i) => assert.ok(contrast(pal.distInk[i], bg) >= 4.5, `${at}: the number on stop ${i + 1} under 4.5:1`));
  }
});

test("a donut showing every row: 24 slice colours, each apart from all the others and more so from its neighbours", () => {
  for (const mode of ["light", "dark"]) {
    const block = mode === "light" ? css.slice(css.indexOf(":root {")) : css.slice(css.indexOf(':root[data-theme="dark"] {'));
    const slices = [1, 2, 3, 4, 5, 6, 7, ...Array.from({ length: 17 }, (_, i) => i + 9)].map((n) => toOklab(block.match(new RegExp(`--cat-${n}: (#[0-9a-f]{6});`))[1]));
    const apart = (a, b) => 100 * Math.hypot(...a.map((x, i) => x - b[i]));
    slices.forEach((a, i) => slices.slice(i + 1).forEach((b, j) =>
      assert.ok(apart(a, b) >= (j ? 9.5 : 18), `${mode} slices ${i + 1} and ${i + j + 2}: ${apart(a, b).toFixed(1)}`)));
  }
});
