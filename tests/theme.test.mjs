// Settings → App → Appearance: every preset keeps text readable, and any accent is moved until its button text,
// its marks and the chart colour derived from it are readable (WCAG contrast).
import { test } from "node:test";
import assert from "node:assert/strict";
import { THEME_PRESETS, ACCENT_SWATCHES, palette, contrast, over, DEFAULT_APPEARANCE } from "../dist/shared/theme.js";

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
    for (const bg of [pal.surface, pal.bg, pal.accentSoft]) assert.ok(contrast(pal.accentText, bg) >= 4.5, `${where}: accent text on ${bg}`);
  }
});

test("the default is Brewlab's own colours, untouched", () => {
  const d = palette(DEFAULT_APPEARANCE, "dark"), l = palette(DEFAULT_APPEARANCE, "light");
  assert.equal(d.accent, "#dba476"); assert.equal(d.chart, "#cf7f3e"); assert.equal(d.bg, "#000000");
  assert.equal(l.accent, "#8a5530"); assert.equal(l.chart, "#a85a22"); assert.equal(l.surface, "#ffffff");
  assert.equal(palette({ preset: "neutral", accent: "not a colour" }, "dark").accent, "#dba476");
});
