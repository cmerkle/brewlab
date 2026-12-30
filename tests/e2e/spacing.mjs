// Spacing and alignment, measured (layout-audit.mjs runs it on every screen, as it opens and again with every ⓘ and fold open): dividers inset
// alike on both sides with even space around them, cards and boxes with even padding, nothing touching, things in a row one height and
// centred, left edges that line up, no word split in the middle. Runs in the page; returns [{ rule, where, what }].
export function spacingInPage({ isDialog }) {
  const out = [], seen = new Set();
  const cls = (el) => `${el.tagName.toLowerCase()}${typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\s+/).slice(0, 3).join(".") : ""}`;
  const path = (el) => [el.parentElement?.parentElement, el.parentElement, el].filter(Boolean).map(cls).join(" > ");
  const say = (el) => (el?.innerText || el?.value || el?.getAttribute?.("aria-label") || "").trim().replace(/\s+/g, " ").slice(0, 36);
  // Meant to be so: dates and step numbers centred in their column, a dialog's title cut to one line, a hint under its box, a "Can't do" row.
  const known = { "left edge": ".entry-date > *, .dial-n", "cut off": ".fs-head > h2", "row space": ".field:has(> .hint), .range-row:not(:has(input:not([type=checkbox])))", "stack gap": ".setup-nav" };
  const add = (rule, el, what) => { if (known[rule] && el.matches(known[rule])) return; const k = `${rule}|${path(el)}|${what.replace(/\d+/g, "#")}`; if (!seen.has(k)) { seen.add(k); out.push({ rule, where: path(el), what: `${what} "${say(el)}"` }); } };
  const scope = isDialog ? [...document.querySelectorAll('[role="dialog"]')].at(-1) : document.querySelector("main") ?? document.body;
  if (!scope) return [];
  const css = new Map(), st = (el) => css.get(el) ?? (css.set(el, getComputedStyle(el)), css.get(el));
  const clear = (c) => /^(transparent|rgba\(.*, 0\))$/.test(c);
  const shown = (el) => { if (el.checkVisibility && !el.checkVisibility()) return false; for (let e = el; e && e !== document.body; e = e.parentElement) { const s = st(e); if (s.display === "none" || s.visibility === "hidden" || +s.opacity === 0) return false; } return true; };
  const sr = (el) => el.closest(".sr-only");
  const outlined = (s) => parseFloat(s.borderTopWidth) > 0 && parseFloat(s.borderBottomWidth) > 0 && parseFloat(s.borderLeftWidth) > 0 && !clear(s.borderTopColor);
  const filled = (el) => { const s = st(el); return !clear(s.backgroundColor) || /gradient/.test(s.backgroundImage) && !el.matches("input, select") || outlined(s); };
  const back = (el) => { for (let e = el; e; e = e.parentElement) if (!clear(st(e).backgroundColor)) return st(e).backgroundColor; return ""; };
  // A box the colour of what it's on isn't seen as one.
  const boxed = (el) => filled(el) && (outlined(st(el)) || /gradient/.test(st(el).backgroundImage) || (st(el).backgroundColor !== back(el.parentElement) || /rgba|\/ /.test(st(el).backgroundColor)));
  const media = "svg, img, video, canvas, input:not([type=hidden]), select, textarea";
  const all = [...scope.querySelectorAll("*")].filter((el) => !(el instanceof SVGElement && el.tagName !== "svg") && !sr(el) && shown(el));
  // What the eye sees: text lines, controls, pictures and filled boxes.
  const ink = [];
  for (const el of all) {
    const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) continue;
    if (el.closest("svg") && !el.matches("svg")) continue;
    if (el.matches(media) || boxed(el)) { ink.push({ el, box: true, l: r.left, r: r.right, t: r.top, b: r.bottom }); if (el.matches(media)) continue; }
    for (const n of el.childNodes) if (n.nodeType === 3 && n.textContent.trim()) {
      const g = document.createRange(); g.selectNodeContents(n);
      const rs = [...g.getClientRects()].filter((x) => x.width > 0.5); if (!rs.length) continue;
      // Letters are shorter than their line: capital height is about .72 of the size, centred a little high.
      const f = parseFloat(st(el).fontSize);
      const trim = Math.max(0, (rs[0].height - f * .76) / 2);
      ink.push({ el, box: false, l: Math.min(...rs.map((x) => x.left)), r: Math.max(...rs.map((x) => x.right)), t: rs[0].top + trim, b: Math.min(rs.at(-1).bottom, st(el).webkitLineClamp !== "none" ? r.bottom : Infinity) - trim }); // lines a clamp hides don't count
      // A word split in the middle.
      if (rs.length > 1 && st(el).whiteSpace !== "pre" && !el.closest("code, pre, .cmd, a[href^=http]")) {
        const s = n.textContent; let last = null;
        for (let i = 0; i < Math.min(s.length, 400); i++) { g.setStart(n, i); g.setEnd(n, i + 1); const y = g.getBoundingClientRect(); if (!y.width) { last = null; continue; }
          if (last && y.top > last.top + 4 && /\p{L}/u.test(s[i]) && /\p{L}/u.test(s[i - 1])) { add("split word", el, `"${s.slice(Math.max(0, i - 10), i)}|${s.slice(i, i + 8)}"`); break; } last = y; }
      }
    }
    if (st(el).textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1 && !el.matches("select, input")) add("cut off", el, "text ends in …");
  }
  const ends = (its) => { const a = its.reduce((x, y) => (y.t < x.t ? y : x)), b = its.reduce((x, y) => (y.b > x.b ? y : x)); return `[${cls(a.el)} … ${cls(b.el)}]`; };
  const loose = (el) => !el.matches("svg") && ["absolute", "fixed"].includes(st(el).position);
  const holder = (el) => { for (let e = el.parentElement; e; e = e.parentElement) if (e === scope || boxed(e)) return e; return scope; };
  const byHolder = new Map(); for (const i of ink) { const h = holder(i.el === i.el && i.box ? i.el : i.el.matches(media) ? i.el : boxed(i.el) ? { parentElement: i.el } : i.el); (byHolder.get(h) ?? byHolder.set(h, []).get(h)).push(i); }
  const skip = (el) => el.matches(".setup-nav") || st(el).position === "absolute" || st(el).position === "fixed" || el.closest(".chart, svg, table, .stack-art, .filter-stack, .heat, .compass, .heatmap, .slider-dots, .scale-stops, [role=menu]");

  // 1. Dividers.
  for (const el of all) {
    const r = el.getBoundingClientRect(); if (r.width < 60) continue;
    const lines = [];
    const s = st(el), thin = (w, c) => parseFloat(w) > 0 && parseFloat(w) <= 1.5 && !clear(c);
    if (thin(s.borderTopWidth, s.borderTopColor) && !parseFloat(s.borderBottomWidth)) lines.push({ y: r.top, l: r.left, r: r.right });
    if (thin(s.borderBottomWidth, s.borderBottomColor) && !parseFloat(s.borderTopWidth)) lines.push({ y: r.bottom, l: r.left, r: r.right });
    if (!el.matches("input, textarea, select")) for (const p of ["::before", "::after"]) { const c = getComputedStyle(el, p); if (c.content === "none" || c.position !== "absolute" || !thin(c.borderTopWidth, c.borderTopColor) || parseFloat(c.borderBottomWidth) || parseFloat(c.width) < 60) continue; lines.push({ y: r.top + parseFloat(c.top), l: r.left + parseFloat(c.left), r: r.right - parseFloat(c.right) }); }
    if (!lines.length || el.closest("table, svg, .fs-head, .fs-foot, header.top, nav")) continue;
    const h = holder(el), hr = h.getBoundingClientRect();
    for (const d of lines) {
      if (h !== scope && Math.abs((d.l - hr.left) - (hr.right - d.r)) > 2 && d.r - d.l > hr.width * .6) add("divider sides", el, `${Math.round(d.l - hr.left)} left, ${Math.round(hr.right - d.r)} right`);
    }
  }
  // A row between dividers has as much space above what's in it as below (its last box in a card keeps the card's own distance).
  for (const row of scope.querySelectorAll("div.group > *, dl.rows > div, ul.rows > li, .range-row, ul.conv > li, ol.drivers > li, .card > .pref-row, .link-list > li")) {
    if (!shown(row) || boxed(row) || row.matches("input, textarea, select, button")) continue;
    if (row.matches(".converter > .tabs")) continue; // under its own title
    if (row.matches(".hint") && getComputedStyle(row, "::before").display === "none") continue; // it belongs to the row above
    const c = row.getBoundingClientRect(), its = ink.filter((i) => row.contains(i.el) && !loose(i.el)); if (!its.length || c.height < 20) continue;
    const top = Math.min(...its.map((i) => i.t)) - c.top, bottom = c.bottom - Math.max(...its.map((i) => i.b));
    // Even isn't enough: words keep off the row's edge, and a name doesn't wrap while there's room beside it.
    if (row.matches("div.group > .field")) {
      const words = its.filter((i) => !i.box), near = Math.min(...words.map((i) => Math.min(i.t - c.top, c.bottom - i.b)));
      if (words.length && near < 9.5) add("tight row", row, `words ${Math.round(near)} from the row's edge`);
      const l = row.querySelector(":scope > label, :scope > .label-info > label"), box = l && row.querySelector(":scope > .switch");
      if (box && l.getClientRects().length) {
        const g = document.createRange(); g.selectNodeContents(l); const lines = new Map(); for (const x of g.getClientRects()) lines.set(Math.round(x.top), (lines.get(Math.round(x.top)) ?? 0) + x.width);
        const info = l.parentElement.querySelector(":scope > .info-btn"), room = box.getBoundingClientRect().left - 12 - l.getBoundingClientRect().left - (info && info.parentElement !== row ? info.offsetWidth + 6 : 0);
        if (lines.size > 1 && [...lines.values()].reduce((x, y) => x + y, 0) + 6 < room) add("wraps early", l, `${Math.round(room)} of room`);
      }
    }
    // The first and last rows of a list in a card leave the outer space to the card.
    if (row.parentElement.matches("dl, ul, ol, .ranges") && (row === row.parentElement.firstElementChild || row === row.parentElement.lastElementChild)) continue;
    if (Math.abs(top - bottom) > (row === row.parentElement.lastElementChild ? 6 : 4)) add("row space", row, `${Math.round(top)} above, ${Math.round(bottom)} below ${ends(its)}`);
  }
  // 2. Padding of cards and boxes, 3. things that touch, 4. left edges that nearly line up.
  for (const [h, items] of byHolder) {
    if (h === scope || skip(h)) continue;
    const c = h.getBoundingClientRect(), its = items.filter((i) => i.el !== h && !loose(i.el) && !i.el.closest('.menu')); if (!its.length || c.height < 24 || c.width < 60) continue;
    const text = items.filter((i) => i.el === h), inside = [...its, ...text];
    const top = Math.min(...inside.map((i) => i.t)) - c.top, bottom = c.bottom - Math.max(...inside.map((i) => i.b));
    const stretched = h.parentElement && [...h.parentElement.children].some((x) => x !== h && Math.abs(x.getBoundingClientRect().top - c.top) < 2 && x.getBoundingClientRect().height > 0);
    if (!h.matches("div.group") && Math.abs(top - bottom) > (h.matches("button, a") ? 3 : 6) && !(stretched && bottom > top)) add("padding", h, `${Math.round(top)} top, ${Math.round(bottom)} bottom ${ends(inside)}`);
    if (h.matches("button, a")) continue;
    const s = its.filter((i) => !skip(i.el)).sort((a, b) => a.t - b.t);
    for (const a of s) for (const b of s) if (a !== b && !b.el.closest(".joined") && (a.box || b.box) && !a.el.contains(b.el) && !b.el.contains(a.el) && b.t >= a.b - 1 && b.t - a.b < 3.5 && Math.min(a.r, b.r) - Math.max(a.l, b.l) > 8 && a.b - a.t > 12 && b.b - b.t > 8) add("touching", b.el, `${Math.round(b.t - a.b)} under "${say(a.el)}" (${cls(a.el)})`);
    const lefts = s.filter((i) => i.l - c.left < 40 && !i.el.matches("code, .seg > *") && (i.box || st(i.el).textAlign !== "center") && i.b - i.t > 8), base = lefts.length ? Math.min(...lefts.map((i) => i.l)) : 0;
    for (const i of lefts) { const d = i.l - base; if (d > 1.5 && d < 6.5) add("left edge", i.el, `${Math.round(d)} in from "${say(lefts.find((x) => x.l === base).el)}"`); }
  }
  // A form's boxes are all one height (--field-h), whatever they hold.
  const fieldH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--field-h"));
  for (const f of scope.querySelectorAll("div.group > .field :is(input:not([type=checkbox], [type=radio], [type=range], [type=file]), select), div.group > .cols :is(input:not([type=checkbox]), select)")) if (shown(f) && !sr(f) && !f.closest(".seg, .ptag-row, .ptag-add, .range-row") && f.offsetHeight > 20 && Math.abs(f.getBoundingClientRect().height - fieldH) > 1) add("field height", f, `${Math.round(f.getBoundingClientRect().height * 10) / 10}, others ${fieldH}`);
  // Words between a form's cards start where the words in the cards do.
  for (const g of scope.querySelectorAll(".stack.grouped")) { const card = g.querySelector(":scope > div.group"); if (!card || !shown(card)) continue; const want = card.getBoundingClientRect().left + 16;
    for (const x of g.children) if (shown(x) && card.compareDocumentPosition(x) & 4 && !boxed(x) && ![...x.children].some(boxed) && !x.matches(".group, button, .row, .seg, details, form")) { const w = ink.filter((i) => !i.box && x.contains(i.el) && !loose(i.el)).sort((p, q) => p.t - q.t)[0]; if (w && w.l - card.getBoundingClientRect().left < 40 && Math.abs(w.l - want) > 1.5) add("between cards", x, `${Math.round(w.l - want)} from the cards' words`); }
  }
  // A switch between words sits as far from its card's top as from its side.
  for (const s of scope.querySelectorAll("div.group > .field > .seg")) if (shown(s)) { const r = s.getBoundingClientRect(), f = s.parentElement.getBoundingClientRect(), top = r.top - f.top, right = f.right - r.right; if (Math.abs(top - right) > 1.5 && r.top - f.top < 20) add("switch inset", s, `${Math.round(top)} above, ${Math.round(right)} beside`); }
  // A number is whole in its box.
  // A form's rows: pickers, fields and switches start at the same place.
  for (const g of scope.querySelectorAll("div.group")) {
    const boxes = [...g.querySelectorAll(":scope > .field > :is(input:not([type=checkbox]), select, .seg, .unit-box)")].filter((b) => shown(b) && b.previousElementSibling && Math.abs(b.getBoundingClientRect().top + b.getBoundingClientRect().height / 2 - (b.previousElementSibling.getBoundingClientRect().top + b.previousElementSibling.getBoundingClientRect().height / 2)) < 12);
    const at = boxes.map((b) => Math.round(b.getBoundingClientRect().left)); if (at.length > 1 && Math.max(...at) - Math.min(...at) > 1) add("field width", g, `boxes start at ${[...new Set(at)].join(", ")}`);
  }
  // A settings picker that dropped under its label fills the row; beside it, it keeps its own width.
  for (const s of scope.querySelectorAll(".pref-row > .seg, .card-head > .seg")) if (shown(s) && s.previousElementSibling && shown(s.previousElementSibling)) { const r = s.getBoundingClientRect(), a = s.previousElementSibling.getBoundingClientRect(), h = s.parentElement.getBoundingClientRect(); if (r.top >= a.bottom - 2) { if (h.width - r.width > 2) add("picker row", s, `${Math.round(r.width)} of ${Math.round(h.width)} on its own line`); if (r.top - a.bottom < 7) add("picker row", s, `${Math.round(r.top - a.bottom)} under its label`); } }
  for (const f of scope.querySelectorAll("input.num")) if (shown(f) && f.value && f.scrollWidth > f.clientWidth + 1) add("number cut", f, `${f.scrollWidth} in ${f.clientWidth}`);
  // The labels over fields side by side are on one line (their last lines, when one wraps).
  for (const row of scope.querySelectorAll("div.group > .cols")) if (shown(row)) {
    const ls = [...row.querySelectorAll(":scope > .field > label, :scope > .field > :is(.label-info, .label-row) > label")].filter(shown).map((l) => { const g = document.createRange(); g.selectNodeContents(l); const r = [...g.getClientRects()].at(-1); return r && { l, y: (r.top + r.bottom) / 2, box: l.closest(".field").getBoundingClientRect().top }; }).filter(Boolean);
    for (const x of ls) { const off = x.y - ls[0].y; if (Math.abs(x.box - ls[0].box) < 2 && Math.abs(off) > 1 && Math.abs(off) < 14) add("label line", x.l, `${Math.round(off * 10) / 10} from "${say(ls[0].l)}"`); }
  }
  // iPhones write dates and times out ("Dec 29, 2026", "11:06 AM"), wider than this browser does.
  for (const f of scope.querySelectorAll("input[type=date], input[type=time]")) if (shown(f)) { const s = st(f), room = f.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight), need = parseFloat(s.fontSize) * (f.type === "date" ? 6.2 : 5); if (room < need - 1) add("date too narrow", f, `${Math.round(room)} of ${Math.round(need)} for an iPhone's date`); }
  // Save and Cancel keep off the field above them.
  for (const b of scope.querySelectorAll(".field + .row, .cols + .row, .group + .row")) if (shown(b) && b.querySelector("button")) { const f = b.previousElementSibling, d = Math.min(...[...b.children].map((x) => x.getBoundingClientRect().top)) - f.getBoundingClientRect().bottom; if (d >= 0 && d < 8) add("buttons close", b, `${Math.round(d)} under the field`); }
  // The title bar's last thing ends where the page's cards do (a drawn icon's tap area may reach further; the account picture is a circle you can see).
  const face = !isDialog && document.querySelector("header.top .avatar-btn, .desk-pagebar .avatar-btn"), wide = face && scope.querySelector(".card, div.group");
  if (face && wide && face.closest(".pagebar") && innerWidth < 900) { const d = wide.getBoundingClientRect().right - face.getBoundingClientRect().right; if (innerWidth - wide.getBoundingClientRect().right < 40 && Math.abs(d) > 2) add("title bar", face, `${Math.round(-d)} past the cards' edge`); }
  for (const p of scope.querySelectorAll(".info-panel:not([hidden])")) { const h = p.closest(".card, .group, .panel"); if (h && shown(p) && !p.closest(".cols, .coffee-condition") && p.offsetWidth < h.clientWidth * .7) add("squeezed", p, `${p.offsetWidth} of ${h.clientWidth} wide`); }
  // A table's first column starts, and its last ends, with the rest of the card.
  for (const t of scope.querySelectorAll("table:not(.heat)")) { const h = t.closest(".card"); if (!h || !shown(t) || t.closest(".taste-panel")) continue;
    const c = h.getBoundingClientRect(), p = parseFloat(st(h).paddingLeft), cell = t.querySelector("tbody tr > *"), i = ink.filter((x) => cell?.contains(x.el)); if (!i.length || !p) continue;
    const d = Math.min(...i.map((x) => x.l)) - c.left - p; if (d > 1.5) add("table edge", t, `${Math.round(d)} in from the card's text`); }
  // 5. Side by side: one height, centred on each other. 6. Even gaps down a stack.
  for (const el of all) {
    if (skip(el)) continue;
    const kids = [...el.children].filter((k) => { const r = k.getBoundingClientRect(); return r.width > 4 && r.height > 4 && shown(k) && !sr(k) && !["absolute", "fixed"].includes(st(k).position); });
    if (kids.length < 2) continue;
    const s = st(el);
    if (s.display.includes("flex") || s.display.includes("grid")) for (let i = 0; i + 1 < kids.length; i++) {
      const A = kids[i], B = kids[i + 1], a = A.getBoundingClientRect(), b = B.getBoundingClientRect();
      if (Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) < 6 || b.left < a.right - 1) continue;
      const control = (k) => (k.matches("button, select, input:not(.switch), .seg, .joined, .with-suffix, .menu") && filled(k));
      if (control(A) && control(B) && Math.abs(a.height - b.height) > 1.5) add("row heights", B, `${Math.round(a.height)} beside ${Math.round(b.height)} (${say(A)})`);
      if (s.alignItems === "center" && st(B).alignSelf !== "flex-start" && Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2) > 2) add("off centre", B, `${Math.round((b.top + b.bottom - a.top - a.bottom) / 2)} from "${say(A)}"`);
    }
    if (kids.length > 2 && kids.every((k) => k.getBoundingClientRect().width > el.getBoundingClientRect().width * .8)) {
      const gaps = []; for (let i = 0; i + 1 < kids.length; i++) gaps.push([kids[i + 1].getBoundingClientRect().top - kids[i].getBoundingClientRect().bottom, kids[i], kids[i + 1]]);
      const boxes = gaps.filter(([, a, b]) => filled(a) && filled(b)); if (boxes.length > 1) { const usual = boxes.map((g) => g[0]).sort((a, b) => a - b)[boxes.length >> 1]; for (const [g, a, b] of boxes) if (Math.abs(g - usual) > 2) add("stack gap", b, `${Math.round(g)}, others ${Math.round(usual)} (after "${say(a)}")`); }
    }
  }
  return out;
}
/** Every ⓘ and fold of the screen open. */
export function openAll({ isDialog }) {
  const scope = isDialog ? [...document.querySelectorAll('[role="dialog"]')].at(-1) : document.querySelector("main") ?? document.body; if (!scope) return;
  for (const d of scope.querySelectorAll("details:not([open])")) d.open = true;
  for (const b of scope.querySelectorAll('button[aria-expanded="false"][aria-controls]')) if (document.getElementById(b.getAttribute("aria-controls"))?.classList.contains("info-panel")) b.click();
}
/** The same rules for a screen only another test can open: throws with what it found, as it is and with every ⓘ and fold open. */
export async function checkSpacing(page, what) {
  const o = { isDialog: (await page.getByRole("dialog").count()) > 0 };
  await page.waitForTimeout(250);
  const found = await page.evaluate(spacingInPage, o);
  await page.evaluate(openAll, o); await page.waitForTimeout(250);
  found.push(...await page.evaluate(spacingInPage, o));
  if (found.length) throw new Error(`Spacing on ${what}:\n${[...new Set(found.map((x) => `  ${x.rule}: ${x.what} — ${x.where}`))].join("\n")}`);
}
