// Does a tidied stylesheet look exactly like the one it replaces? With CSS_SAME=<old built css>, layout-audit.mjs calls `sameCss` on every screen:
// both stylesheets are put in turn on the very same page, and every element's computed style and box, and a picture of the screen, must be equal.
// States a picture can't show (pointed at, pressed, focused, print, motion allowed, Home Screen app, sharp screens, other widths) are forced in both.
import fs from "node:fs";

const FORCE = {
  plain: (c) => c,
  hover: (c) => c.replace(/:hover\b/g, ":not(._x)").replace(/\(hover: ?hover\)/g, "(min-width:0)").replace(/\((any-)?pointer: ?(fine|coarse)\)/g, "(min-width:0)"),
  active: (c) => c.replace(/:active\b/g, ":not(._x)"),
  focus: (c) => c.replace(/:focus(-visible|-within)?\b/g, ":not(._x)"),
  off: (c) => c.replace(/:(disabled|checked|invalid|placeholder-shown)\b/g, ":not(._x)"),
  device: (c) => c.replace(/\((display-mode: ?standalone|prefers-reduced-transparency: ?reduce|min-resolution: ?[23]dppx)\)/g, "(min-width:0)"),
  motion: (c) => c.replace(/\(prefers-reduced-motion: ?reduce\)/g, "(max-width:0)").replace(/\(prefers-reduced-motion: ?no-preference\)/g, "(min-width:0)"),
  print: (c) => c.replace(/@media print/g, "@media all"),
};
/** The stylesheet as a window `w` wide would read it. */
const atWidth = (w) => (c) => c.replace(/@media[^{]+/g, (m) => m
  .replace(/\((min|max)-width: ?([\d.]+)px\)/g, (_, k, n) => ((k === "min" ? w >= +n : w <= +n) ? "(min-width:0)" : "(max-width:0)"))
  .replace(/\(width ?([<>]=?) ?([\d.]+)px\)/g, (_, op, n) => (({ "<": w < +n, "<=": w <= +n, ">": w > +n, ">=": w >= +n })[op] ? "(min-width:0)" : "(max-width:0)")));
const WIDTHS = [320, 350, 360, 375, 395, 400, 410, 425, 435, 500, 560, 580, 620, 660, 720, 800, 1000];

/** Runs in the page: puts `css` on, and gives every element's styles as strings. */
async function read({ css, props }) {
  for (const l of document.querySelectorAll('link[rel="stylesheet"]')) l.disabled = true;
  let s = document.getElementById("css-same"), still = document.getElementById("css-same-still");
  if (!s) { s = document.createElement("style"); s.id = "css-same"; still = document.createElement("style"); still.id = "css-same-still"; document.head.append(s, still); }
  const motion = props.filter((p) => /^(transition|animation)/.test(p)), rest = props.filter((p) => !/^(transition|animation)/.test(p));
  still.textContent = ""; s.textContent = css;
  // The app measures itself (charts, tabs): let it answer the new styles first, and finish redrawing after a resize.
  for (let i = 0; i < 20; i++) { await new Promise((ok) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(ok)), 60)); if (!document.documentElement.classList.contains("repaint")) break; }
  const out = [], els = [...document.querySelectorAll("html, body, body *")];
  const moves = els.map((e) => { const c = getComputedStyle(e); return motion.map((p) => c.getPropertyValue(p)).join("|"); });
  still.textContent = "*, ::before, ::after { transition: none !important; animation: none !important; caret-color: transparent !important; }";
  els.forEach((e, i) => {
    const c = getComputedStyle(e), r = e.getBoundingClientRect(), row = [moves[i], [r.x, r.y, r.width, r.height].join(), rest.map((p) => c.getPropertyValue(p)).join("|")];
    if (e.placeholder) row.push(`::placeholder${rest.map((p) => getComputedStyle(e, "::placeholder").getPropertyValue(p)).join("|")}`);
    if (e.matches("li, summary")) row.push(`::marker${rest.map((p) => getComputedStyle(e, "::marker").getPropertyValue(p)).join("|")}`);
    for (const ps of ["::before", "::after"]) { const q = getComputedStyle(e, ps); if (q.content !== "none") row.push(ps + rest.map((p) => q.getPropertyValue(p)).join("|")); }
    out.push(row.join("\n"));
  });
  return out;
}
/** The properties either stylesheet sets, as longhands (a style no rule touches can't differ). */
const longhands = (css) => { const probe = document.createElement("i"), all = new Set(); for (const m of css.matchAll(/[{;]\s*(--[\w-]+|[a-z-]+)\s*:/g)) { if (m[1].startsWith("--")) { all.add(m[1]); continue; } probe.style.cssText = ""; probe.style.setProperty(m[1], "inherit"); for (const p of probe.style) all.add(p); } return [...all]; };
const name = (i) => { const e = [...document.querySelectorAll("html, body, body *")][i], one = (x) => x.tagName.toLowerCase() + (typeof x.className === "string" && x.className ? `.${x.className.trim().split(/\s+/).join(".")}` : ""); const up = []; for (let x = e; x && up.length < 4; x = x.parentElement) up.unshift(one(x)); return up.join(" > "); };

/** Whether two pictures look different: from one drawing to the next the browser itself changes a few single pixels on curved edges, always faintly. */
async function looksDifferent(p, a, b) {
  if (a.equals(b)) return false;
  return p.evaluate(async (two) => {
    const [x, y] = await Promise.all(two.map(async (d) => { const i = await createImageBitmap(new Blob([Uint8Array.from(atob(d), (c) => c.charCodeAt(0))], { type: "image/png" })), c = new OffscreenCanvas(i.width, i.height).getContext("2d"); c.drawImage(i, 0, 0); return c.getImageData(0, 0, i.width, i.height); }));
    return x.data.length !== y.data.length || (() => { let n = 0; for (let i = 0; i < x.data.length; i += 4) { const d = Math.max(...[0, 1, 2].map((k) => Math.abs(x.data[i + k] - y.data[i + k]))); if (d > 40) return true; if (d > 4) n++; } return n > 20; })();
  }, [a.toString("base64"), b.toString("base64")]);
}

let turn = Number(process.env.CSS_TURN || 0), props = null;
/** What differs on this screen: [] when nothing does. */
export async function sameCss(p, oldCss, newCss) {
  props ??= await p.evaluate(longhands, `${oldCss}\n${newCss}`);
  // A running timer and the camera hold still meanwhile.
  await p.evaluate(() => { const now = Date.now(); window.__clock ??= Date.now; Date.now = () => now; for (const v of document.querySelectorAll("video")) { v.pause(); v.style.visibility = "hidden"; } });
  const found = [], steps = [...Object.entries(FORCE), ...[0, 1].map(() => { const w = WIDTHS[turn++ % WIDTHS.length]; return [`${w}px wide`, atWidth(w)]; })];
  for (const [state, change] of steps) for (let go = 1, last = ""; go <= 4; go++) {
    // A difference counts once the old styles give the same twice around it: a page still busy by itself is read again.
    const a = await p.evaluate(read, { css: change(oldCss), props }), shotA = state === "plain" ? await p.screenshot() : null;
    const b = await p.evaluate(read, { css: change(newCss), props }), shotB = shotA && (await p.screenshot());
    const drawn = shotA ? await looksDifferent(p, shotA, shotB) : false;
    const diff = a.length === b.length ? a.map((x, i) => (x === b[i] ? -1 : i)).filter((i) => i >= 0) : [-1];
    if (!diff.length && !drawn) break;
    const again = await p.evaluate(read, { css: change(oldCss), props }), steady = again.length === a.length && again.every((x, i) => x === a[i]) && (!shotA || !(await looksDifferent(p, shotA, await p.screenshot())));
    if (!steady) { last = `${state}: the page doesn't hold still, so it couldn't be compared`; if (go === 4) found.push(last); continue; }
    if (diff[0] === -1) { found.push(`${state}: other elements on the page`); break; }
    for (const i of diff.slice(0, 3)) {
      const [la, lb] = [a[i].split("\n"), b[i].split("\n")], motion = props.filter((q) => /^(transition|animation)/.test(q)), rest = props.filter((q) => !/^(transition|animation)/.test(q)), what = [];
      la.forEach((x, k) => {
        if (x === lb[k]) return;
        if (k === 1) return what.push(`box ${x} → ${lb[k]}`);
        const [u, v] = [x.split("|"), (lb[k] ?? "").split("|")]; (k ? rest : motion).forEach((q, n) => { if (u[n] !== v[n]) what.push(`${q}: ${u[n]} → ${v[n]}`); });
      });
      found.push(`${state}: ${await p.evaluate(name, i)} { ${what.slice(0, 5).join("; ")} }${diff.length > 3 ? ` (+${diff.length - 3} more)` : ""}`);
    }
    if (drawn) {
      found.push("plain: the pictures differ");
      if (process.env.SHOTS) for (const [k, x] of [["was", shotA], ["now", shotB]]) fs.writeFileSync(`${process.env.SHOTS}/${process.pid}-${turn}-${k}.png`, x);
    }
    break;
  }
  await p.evaluate(() => { Date.now = window.__clock; for (const v of document.querySelectorAll("video")) { v.style.visibility = ""; void v.play().catch(() => {}); } for (const id of ["css-same", "css-same-still"]) document.getElementById(id)?.remove(); for (const l of document.querySelectorAll('link[rel="stylesheet"]')) l.disabled = false; });
  return found;
}
/** The two stylesheets: the old one from its file, the new one as built. */
export function bothCss() {
  const dir = new URL("../../dist/public/assets/", import.meta.url), file = fs.readdirSync(dir).find((f) => /^index.*\.css$/.test(f));
  return [fs.readFileSync(process.env.CSS_SAME, "utf8"), fs.readFileSync(new URL(file, dir), "utf8")];
}
/** Screens only this check opens: each Dialing in tab of the coffee with the most rated cups. */
export const morePages = ["best", "settings", "compare", "compass", "progress"].map((tab) => ({ name: `Dialing in, ${tab}`, hash: "brew/stash", act: async (p) => {
  const id = await p.evaluate(async () => { const n = {}; for (const b of await (await fetch("/api/brews")).json()) if (b.inventoryId != null && b.rating != null) n[b.inventoryId] = (n[b.inventoryId] ?? 0) + 1; return Object.entries(n).sort((a, b) => b[1] - a[1])[0][0]; });
  await p.evaluate((x) => { location.hash = `#/brew/stash/bag-${x}`; }, id); await p.getByTestId(`dial-tab-${tab}`).click(); await p.waitForTimeout(300);
} }));
