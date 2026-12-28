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

test("what opens over a page stands out from the cards in the dark, and its text is readable", () => {
  const css = readFileSync(new URL("../src/web/styles.css", import.meta.url), "utf8");
  const dark = css.slice(css.indexOf(':root[data-theme="dark"] {'));
  const share = (name) => Number(dark.match(new RegExp(`${name}: color-mix\\(in srgb, var\\(--text\\) (\\d+)%, var\\(--surface\\)\\)`))[1]) / 100;
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const mix = (a, b, t) => "#" + rgb(a).map((x, i) => Math.round(x * t + rgb(b)[i] * (1 - t)).toString(16).padStart(2, "0")).join("");
  const danger = dark.match(/--danger: (#[0-9a-f]{6})/)[1];
  for (const p of THEME_PRESETS) {
    const s = p.dark, pop = mix(s.text, s.surface, share("--pop")), line = mix(s.text, s.surface, share("--pop-line"));
    assert.ok(contrast(pop, s.surface) >= 1.3, `${p.id}: the menu on a card ${contrast(pop, s.surface).toFixed(2)}`);
    assert.ok(contrast(line, s.surface) >= 1.8, `${p.id}: its outline on a card ${contrast(line, s.surface).toFixed(2)}`);
    for (const [name, c] of [["text", s.text], ["muted", s.muted], ["danger", mix(danger, s.text, 0.88)]])
      assert.ok(contrast(c, pop) >= 4.5, `${p.id}: ${name} on the menu ${contrast(c, pop).toFixed(2)}`);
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
    // --control-line (styles.css): an empty star, a scale stop that isn't picked.
    { const h = (x) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16)), a = h(pal.muted), b = h(pal.surface); const line = "#" + a.map((x, i) => Math.round(x * 0.8 + b[i] * 0.2).toString(16).padStart(2, "0")).join(""); assert.ok(contrast(line, pal.surface) >= 3, `${where}: control outline`); }
    assert.ok(contrast(pal.text, pal.accentSoft) >= 4.5, `${where}: text on the card wash`);
    assert.ok(contrast(pal.muted, pal.accentSoft) >= 4.5, `${where}: muted text on the card wash`);
    assert.ok(contrast(pal.selText, pal.sel) >= 4.5, `${where}: what's picked`);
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

test("a donut showing every row: 24 slice colours that stand out on every card and from each other, colour-blind vision included", () => {
  // Machado et al. 2009, severity 1, on linear RGB: protanopia, deuteranopia, tritanopia.
  const CVD = [[[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
    [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
    [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]]];
  const seen = (hex, m) => {
    const lin = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return "#" + m.map((r) => Math.max(0, Math.min(1, r[0] * lin[0] + r[1] * lin[1] + r[2] * lin[2])))
      .map((c) => Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)).toString(16).padStart(2, "0")).join("");
  };
  const apart = (a, b) => { const [x, y] = [toOklab(a), toOklab(b)]; return 100 * Math.hypot(...x.map((v, i) => v - y[i])); };
  for (const mode of ["light", "dark"]) {
    const block = mode === "light" ? css.slice(css.indexOf(":root {")) : css.slice(css.indexOf(':root[data-theme="dark"] {'));
    const cat = (n) => block.match(new RegExp(`--cat-${n}: (#[0-9a-f]{6});`))[1];
    const more = Array.from({ length: 17 }, (_, i) => cat(i + 9)), slices = [1, 2, 3, 4, 5, 6, 7].map(cat).concat(more);
    for (const p of THEME_PRESETS) for (const c of more) assert.ok(contrast(c, p[mode].surface) >= 3, `${p.id} ${mode} ${c}: ${contrast(c, p[mode].surface).toFixed(2)}`);
    slices.forEach((a, i) => slices.slice(Math.max(i + 1, 7)).forEach((b) => assert.ok(apart(a, b) >= 10, `${mode} ${a} ${b}: ${apart(a, b).toFixed(1)}`)));
    // Neighbours round the ring; past 24 the added colours start over, so the last meets the first of them; any added one can end the ring beside the first.
    const pairs = more.map((c, i) => [i ? more[i - 1] : slices[6], c]).concat([[more[16], more[0]]]);
    for (const [a, b] of pairs) {
      assert.ok(apart(a, b) >= 18, `${mode} neighbours ${a} ${b}`);
      for (const m of CVD) assert.ok(apart(seen(a, m), seen(b, m)) >= 12, `${mode} neighbours ${a} ${b}, colour-blind: ${apart(seen(a, m), seen(b, m)).toFixed(1)}`);
    }
    for (const c of more) for (const m of CVD) assert.ok(apart(seen(c, m), seen(slices[0], m)) >= 7.5, `${mode} ${c} closing the ring`);
  }
});
