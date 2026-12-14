// Dialing in, on a coffee's page: four tabs over that coffee's brews.
//  Best      the best cup's settings (Brew it this way) and the last few changes;
//  Settings  each number setting as a strip of cups (brighter = rated higher) with the best value outlined, and the
//            choices (recipe, water, brewer, grinder) against the coffee's average;
//  Compass   cups placed by their dial-in scales (sour ↔ bitter, weak ↔ strong; clarity as the ring), with For next time;
//  Progress  the ratings cup by cup, numbered like the list of what changed before each.
// The logic is src/shared/dialin.ts; scales and rules are data (catalog/brew-vocab.json).
import { useMemo, useState } from "react";
import type { Brew, Gear } from "../api";
import { useData, usePref, useTemp, fmtDate, fmtRating } from "../ui";
import { useWidth, DriverList } from "../insights/charts";
import { ratingDrivers } from "../../shared/insights";
import { bestCup, dialSteps, compassPoints, settingStrip, ratioOf, type DialBrew } from "../../shared/dialin";
import { agesAt, type BagLife } from "../../shared/coffee";
import { dialToValue, valueToDial, fmtGrind } from "../../shared/grind";
import { adviseFromRules, stepWord, type SliderDef } from "../../shared/suggest";
import { useBrewVocab, SliderDots } from "./Advice";

type Tab = "best" | "settings" | "compass" | "progress";
const TABS: { id: Tab; label: string }[] = [{ id: "best", label: "Best" }, { id: "settings", label: "Settings" }, { id: "compass", label: "Compass" }, { id: "progress", label: "Progress" }];

export function DialIn({ bag, brews, win, dialogs }: {
  bag: BagLife; brews: Brew[]; win: { rest: number; peakEnd: number } | null;
  dialogs: { open: (b: Brew) => void; rebrew: (b: Brew) => void };
}) {
  const { gear } = useData();
  const temp = useTemp();
  const [tab, setTab] = usePref<Tab>("coffee.dialInTab", "best");
  const grind = (b: DialBrew, n: number) => fmtGrind(n, gear.find((g) => g.id === b.grinderId) ?? null);
  const fmt = useMemo(() => ({ grind, temp: (c: number) => temp.fmt(c) }), [gear, temp]); // eslint-disable-line react-hooks/exhaustive-deps
  const rated = brews.filter((b) => b.rating != null);
  if (!rated.length) return (
    <section className="card dial-in" data-testid="coffee-dial-in">
      <div className="card-head"><h3>Dialing in</h3></div>
      <p className="muted small" data-testid="dial-empty">Rate your cups of this coffee and this shows your best cup so far, how each setting went, where your cups landed (sour or bitter, weak or strong) and what to change next.</p>
    </section>
  );
  return (
    <section className="card dial-in" data-testid="coffee-dial-in">
      <div className="card-head"><h3>Dialing in</h3><span className="muted small">{rated.length} rated cup{rated.length === 1 ? "" : "s"}</span></div>
      <div className="seg dial-tabs" role="tablist" aria-label="Dialing in view">
        {TABS.map((t) => <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? "on" : ""} onClick={() => setTab(t.id)} data-testid={`dial-tab-${t.id}`}>{t.label}</button>)}
      </div>
      <div role="tabpanel" aria-label={TABS.find((t) => t.id === tab)!.label}>
        {tab === "best" && <BestTab bag={bag} brews={brews} fmt={fmt} gear={gear} dialogs={dialogs} onAll={() => setTab("progress")} />}
        {tab === "settings" && <SettingsTab bag={bag} brews={brews} gear={gear} win={win} fmt={fmt} />}
        {tab === "compass" && <CompassTab brews={brews} gear={gear} fmt={fmt} dialogs={dialogs} />}
        {tab === "progress" && <ProgressTab brews={brews} fmt={fmt} dialogs={dialogs} />}
      </div>
    </section>
  );
}

/** A rating's colour on the red (1★ and below) → green (5★) ramp (theme tokens --rate-0…4, mixed between neighbours). */
export function rateColor(r: number): string {
  const t = Math.min(4, Math.max(0, r - 1)), i = Math.min(3, Math.floor(t)), f = t - i;
  return f < 0.01 ? `var(--rate-${i})` : `color-mix(in oklab, var(--rate-${i}) ${Math.round((1 - f) * 100)}%, var(--rate-${i + 1}))`;
}

type Fmt = { grind: (b: DialBrew, n: number) => string; temp: (c: number) => string };

function BestTab({ bag, brews, fmt, gear, dialogs, onAll }: { bag: BagLife; brews: Brew[]; fmt: Fmt; gear: Gear[]; dialogs: { open: (b: Brew) => void; rebrew: (b: Brew) => void }; onAll: () => void }) {
  const best = bestCup(brews)!;
  const b = best.brew;
  const day = agesAt(bag, new Date(b.brewedAt)).day;
  const steps = dialSteps(brews, fmt).filter((s) => s.changes.length).slice(-1);
  const tiles: [string, string | null][] = [
    ["Grind", b.grindSetting != null ? fmt.grind(b, b.grindSetting) : null],
    ["Water", b.tempC != null ? fmt.temp(b.tempC) : null],
    ["Ratio", ratioOf(b) != null ? `1:${ratioOf(b)}` : null],
    ["Dose", `${Math.round(b.doseG * 10) / 10} g`],
    ["Off roast", day != null ? `day ${Math.floor(day)}` : null],
    ["Recipe", b.recipeName],
  ];
  return (
    <div className="stack" data-testid="dial-best">
      <div className="dial-best">
        <div className="dial-best-head">
          <span className="eyebrow">{best.same > 1 ? "Best so far" : "Your top cup"}</span>
          <span><strong>{fmtRating(b.rating!)}★</strong> <span className="muted small">{best.same > 1 ? `· ${best.same} cups made this way, ${best.avg.toFixed(1)}★ on average` : `· ${fmtDate(b.brewedAt)}`}</span></span>
        </div>
        <div className="dial-tiles">
          {tiles.filter(([, v]) => v).map(([k, v]) => <div key={k} className={`dial-tile${k === "Recipe" ? " wide" : ""}`}><span className="muted small">{k}</span><strong>{v}</strong></div>)}
        </div>
        <p className="muted small">{[b.grinderName, b.brewerName, b.waterName].filter(Boolean).join(" · ")}</p>
        <SliderDots values={b.sliders} compact />
        <div className="row wrap">
          <button className="primary" onClick={() => dialogs.rebrew(b)} data-testid="dial-brew-best">Brew it this way</button>
          <button onClick={() => dialogs.open(b)}>Open that brew</button>
        </div>
      </div>
      {steps.length > 0 && (
        <div>
          <h4 className="eyebrow">Latest change</h4>
          <ol className="dial-steps">{steps.map((s) => <StepRow key={s.n} s={s} fmt={fmt} onOpen={() => dialogs.open(s.brew)} />)}</ol>
          <button className="link small" onClick={onAll}>Every cup in order</button>
        </div>
      )}
    </div>
  );
}

function StepRow({ s, fmt, onOpen, landed }: { s: ReturnType<typeof dialSteps<Brew>>[number]; fmt: Fmt; onOpen: () => void; landed?: string }) {
  const b = s.brew;
  const first = [b.grindSetting != null ? fmt.grind(b, b.grindSetting) : null, b.tempC != null ? fmt.temp(b.tempC) : null, ratioOf(b) != null ? `1:${ratioOf(b)}` : null, `${b.doseG} g`].filter(Boolean).join(", ");
  const what = s.n === 1 ? `First cup · ${first}` : s.changes.length ? s.changes.map((c) => c.text).join(" · ") : "Same again";
  const d = s.delta;
  return (
    <li>
      <button type="button" className="dial-step" onClick={onOpen} aria-label={`Cup ${s.n}, ${fmtDate(s.brew.brewedAt)}: ${landed ? `${landed}. ` : ""}${what}. ${fmtRating(s.brew.rating!)} stars${d ? `, ${Math.abs(d).toFixed(1)} ${d > 0 ? "up" : "down"}` : ""}`}>
        <span className="dial-n" aria-hidden="true">{s.n}</span>
        <span className="dial-what">{landed && <span className="dial-landed block">{landed}</span>}<span className={what === "Same again" ? "muted" : landed ? "small" : ""}>{what}</span><span className="muted small block">{fmtDate(s.brew.brewedAt)}</span></span>
        <strong>{fmtRating(s.brew.rating!)}★</strong>
        <span className={`dial-delta small${d && d > 0 ? " up" : ""}`}>{d == null ? "" : d === 0 ? "±0" : `${d > 0 ? "▲" : "▼"} ${Math.abs(d).toFixed(1)}`}</span>
      </button>
    </li>
  );
}

/* ---------------- Settings ---------------- */

function SettingsTab({ bag, brews, gear, win, fmt }: { bag: BagLife; brews: Brew[]; gear: Gear[]; win: { rest: number; peakEnd: number } | null; fmt: Fmt }) {
  const strips = useMemo(() => {
    const out: { id: string; label: string; unit: string; points: { v: number; rating: number; brew: Brew }[]; best: number | null; show: (v: number) => string; band?: [number, number] }[] = [];
    const grinders = [...new Set(brews.filter((b) => b.rating != null && b.grindSetting != null).map((b) => b.grinderId ?? b.grinderName ?? ""))];
    for (const gid of grinders) {
      const mine = brews.filter((b) => (b.grinderId ?? b.grinderName ?? "") === gid);
      const g = gear.find((x) => x.id === mine[0].grinderId) ?? null;
      const show = (v: number) => fmtGrind(g ? valueToDial(g, v) : v, g);
      // Settings the grinder shows alike are one value (the first one seen stands for them).
      const alike = new Map<string, number>();
      const s = settingStrip(mine, (b) => {
        if (b.grindSetting == null) return null;
        const v = g ? dialToValue(g, b.grindSetting) : b.grindSetting, k = show(v);
        if (!alike.has(k)) alike.set(k, v);
        return alike.get(k)!;
      });
      out.push({ id: `grind-${gid}`, label: "Grind", unit: mine[0].grinderName ?? "", ...s, show });
    }
    out.push({ id: "temp", label: "Water", unit: "temperature", ...settingStrip(brews, (b) => b.tempC), show: fmt.temp });
    out.push({ id: "ratio", label: "Ratio", unit: "water per gram", ...settingStrip(brews, ratioOf), show: (v) => `1:${v}` });
    out.push({ id: "dose", label: "Dose", unit: "coffee", ...settingStrip(brews, (b) => b.doseG), show: (v) => `${Math.round(v * 10) / 10} g` });
    out.push({ id: "age", label: "Off roast", unit: "days, frozen time left out", ...settingStrip(brews, (b) => { const d = agesAt(bag, new Date(b.brewedAt)).day; return d == null ? null : Math.floor(d); }), show: (v) => `day ${v}`, band: win ? [win.rest, win.peakEnd] : undefined });
    return out.filter((s) => new Set(s.points.map((p) => p.v)).size >= 2);
  }, [brews, gear, bag, win, fmt]);
  const choices = useMemo(() => ratingDrivers(brews, (b) => b.rating, [
    { id: "recipe", label: "Recipe", get: (b) => b.recipeName ?? "No recipe" },
    { id: "water", label: "Water recipe", get: (b) => b.waterName ?? "No water recipe" },
    { id: "brewer", label: "Brewer", get: (b) => b.brewerName },
    { id: "grinder", label: "Grinder", get: (b) => b.grinderName },
  ], 8), [brews]);
  if (!strips.length && !choices.dims.length) return <p className="muted" data-testid="dial-settings">Brew this coffee a few ways (a different grind, temperature or ratio) and each setting shows here with how its cups were rated.</p>;
  return (
    <div className="stack" data-testid="dial-settings">
      {strips.length > 0 && <>
        <p className="muted small">Every rated cup on each setting, coloured by its rating; the outline is the value whose cups did best (of values with 2 or more cups).{strips.every((s) => s.best == null) ? " No value has 2 cups yet, so there's no best to mark." : ""}</p>
        <div className="dial-legend muted small" aria-hidden="true"><span>1★</span><i className="rate-ramp" /><span>5★</span></div>
        {strips.map((s) => <Strip key={s.id} {...s} quiet={strips.every((x) => x.best == null)} />)}
      </>}
      {choices.dims.map((d) => (
        <div key={d.id}>
          <h4 className="eyebrow">{d.label}</h4>
          <DriverList rows={d.rows} overall={choices.overall!} few={2} averageLabel="this coffee" />
        </div>
      ))}
      {choices.dims.some((d) => d.rows.some((r) => r.n < 2)) && <p className="muted small" data-testid="dial-paler">Paler: only one cup, so take it lightly.</p>}
    </div>
  );
}

function Strip({ label, unit, points, best, show, band, quiet = false }: { label: string; unit: string; points: { v: number; rating: number; brew: Brew }[]; best: number | null; show: (v: number) => string; band?: [number, number]; quiet?: boolean }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const vs = points.map((p) => p.v).concat(band ?? []);
  const lo = Math.min(...vs), hi = Math.max(...vs), pad = (hi - lo) * 0.04 || 1;
  const L = 10, R = 10;
  const x = (v: number) => L + ((v - lo + pad) / (hi - lo + 2 * pad)) * Math.max(0, W - L - R);
  // Cups at the same value stack upward (lowest rating at the bottom); more than STACK of them are one dot (their
  // average rating) with the count above it.
  const STACK = 4, step = 10;
  const groups = new Map<number, typeof points>();
  for (const p of [...points].sort((a, b) => a.v - b.v || a.rating - b.rating)) groups.set(p.v, [...(groups.get(p.v) ?? []), p]);
  const level = new Map<number, number>();
  const dots: { v: number; rating: number; brew: Brew | null; k: number; n: number }[] = [];
  for (const [v, cups] of groups) {
    if (cups.length > STACK) { dots.push({ v, rating: cups.reduce((a, p) => a + p.rating, 0) / cups.length, brew: null, k: 0, n: cups.length }); level.set(v, 1); }
    else { cups.forEach((p, k) => dots.push({ ...p, k, n: 1 })); level.set(v, cups.length); }
  }
  // Only as tall as the highest stack needs (plus the ×n count and the peak window's label when there are any).
  const tallest = Math.max(1, ...level.values()), base = Math.max(band || dots.some((d) => d.n > 1) ? 34 : 22, 18 + (tallest - 1) * step), H = base + 22;
  // Ticks at the ends and the best value, each label once (a grinder's dial can show two values the same way).
  const ticks = [...new Set([lo, hi, ...(best != null ? [best] : [])])].sort((a, b) => a - b)
    .filter((t, i, all) => all.findIndex((u) => show(u) === show(t)) === i && (i === 0 || i === all.length - 1 || Math.abs(t - lo) / (hi - lo || 1) > 0.12 && Math.abs(hi - t) / (hi - lo || 1) > 0.12));
  const h = hover != null ? dots[hover] : null;
  return (
    <div className="dial-strip" data-testid="dial-strip">
      <div className="dial-strip-head"><span><strong>{label}</strong> <span className="muted small">{unit}</span></span>{best != null ? <span className="small muted">best <strong className="text">{show(best)}</strong></span> : !quiet && <span className="small muted">too few cups to tell</span>}</div>
      <div className="chart" ref={ref}>
        {W > 0 && (
          <svg width={W} height={H} role="group" aria-label={`${label}: ${points.length} rated cups${best != null ? `; best ${show(best)}` : ""}`}>
            {band && <><rect x={x(band[0])} y={4} width={Math.max(2, x(band[1]) - x(band[0]))} height={base - 2} rx={6} className="band" /><text x={(x(band[0]) + x(band[1])) / 2} y={14} className="tick" textAnchor="middle">peak window</text></>}
            <line x1={L} x2={W - R} y1={base + 2} y2={base + 2} className="axis" />
            {best != null && <rect x={x(best) - 10} y={base - 4 - (Math.max(1, level.get(best) ?? 1) - 1) * step - 10} width={20} height={(Math.max(1, level.get(best) ?? 1) - 1) * step + 20} rx={10} className="dial-best-ring" />}
            {dots.map((p, i) => <g key={i}>
              <circle cx={x(p.v)} cy={base - 4 - p.k * step} r={(p.n > 1 ? 7 : 5) + (hover === i ? 1.5 : 0)} className="dot" style={{ fill: rateColor(p.rating), fillOpacity: 1 }} />
              {p.n > 1 && <text x={x(p.v)} y={base - 20} className="tick" textAnchor="middle">×{p.n}</text>}
            </g>)}
            {dots.map((p, i) => (
              <circle key={`h${i}`} cx={x(p.v)} cy={base - 4 - p.k * step} r={10} className="hit" tabIndex={0} role="img"
                aria-label={p.brew ? `${show(p.v)}: ${fmtRating(p.rating)} stars, ${fmtDate(p.brew.brewedAt)}` : `${show(p.v)}: ${p.n} cups, ${p.rating.toFixed(1)} stars on average`}
                onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} />
            ))}
            {ticks.map((t) => <text key={t} x={Math.min(Math.max(x(t), 24), W - 24)} y={H - 4} className="tick" textAnchor="middle">{show(t)}</text>)}
          </svg>
        )}
        {h && W > 0 && (
          <div className="tip" style={{ left: Math.min(Math.max(x(h.v), 70), W - 70), top: base - 10 - h.k * step }} role="status">
            {h.brew
              ? <><strong>{fmtRating(h.rating)}★</strong> at {show(h.v)}<div className="muted">{fmtDate(h.brew.brewedAt)}{h.brew.recipeName ? ` · ${h.brew.recipeName}` : ""}</div></>
              : <><strong>{h.n} cups</strong> at {show(h.v)}<div className="muted">{h.rating.toFixed(1)}★ on average</div></>}
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------------- Compass ---------------- */

function CompassTab({ brews, gear, fmt, dialogs }: { brews: Brew[]; gear: Gear[]; fmt: Fmt; dialogs: { open: (b: Brew) => void } }) {
  const vocab = useBrewVocab();
  const { settings } = useData();
  const defs = vocab?.sliders ?? [];
  const xd = defs.find((d) => d.id === "extraction"), yd = defs.find((d) => d.id === "strength"), rd = defs.find((d) => d.id === "clarity");
  const all = useMemo(() => compassPoints(brews), [brews]);
  const steps = useMemo(() => new Map(dialSteps(brews, fmt).map((s) => [s.n, s])), [brews, fmt]);
  const [every, setEvery] = useState(false);
  const [allRows, setAllRows] = useState(false);
  const RECENT = 8;
  const pts = every ? all : all.slice(-RECENT), older = every ? [] : all.slice(0, -RECENT);
  const [ref, W] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  if (!xd || !yd) return null;
  if (!all.length) return (
    <p className="muted" data-testid="dial-compass">When you rate a cup, mark <strong>{xd.label}</strong> and <strong>{yd.label}</strong> under "How it brewed", and your cups show here, with what to change next.</p>
  );
  const last = pts[pts.length - 1];
  // A square plot with the left/right words in their own margins.
  const side = 52, S = Math.max(0, Math.min(W - 2 * side, 320)), pad = 26, c = S / 2, unit = (S / 2 - pad) / 2;
  const at = (p: { x: number; y: number; n: number }) => {
    // Cups on the same spot fan out a little around it, so each can be seen and focused.
    const same = pts.filter((q) => q.x === p.x && q.y === p.y), i = same.findIndex((q) => q.n === p.n);
    const a = (i / Math.max(1, same.length)) * Math.PI * 2 - Math.PI / 2, r = same.length > 1 ? 7 + 2.2 * same.length : 0;
    return { cx: c + p.x * unit + Math.cos(a) * r, cy: c - p.y * unit + Math.sin(a) * r };
  };
  const advice = vocab && adviseFromRules({
    ratings: last.brew.rating != null ? [last.brew.rating] : [], tasteTags: [], processTags: [], sliders: [last.brew.sliders ?? {}],
    doseG: last.brew.doseG, waterG: last.brew.waterG, tempC: last.brew.tempC, grindSetting: last.brew.grindSetting, method: null,
    grinder: gear.find((g) => g.id === last.brew.grinderId) ?? null,
  }, vocab);
  const liked = last.brew.rating != null && last.brew.rating >= settings.freshness.goodRating;
  const words = (b: Brew) => [xd, yd, rd].filter((d): d is SliderDef => !!d && b.sliders?.[d.id] != null).map((d) => stepWord(d, b.sliders![d.id])).join(", ");
  const h = hover != null ? pts[hover] : null;
  return (
    <div className="stack" data-testid="dial-compass">
      <p className="muted small">Where each cup landed (How it brewed), numbered in the order you brewed them. The middle is what you're after{rd ? `; a filled dot was ${rd.high.toLowerCase()}, a hollow one ${rd.low.toLowerCase()}` : ""}.</p>
      <div className="chart dial-compass" ref={ref}>
        {S > 0 && (
          <svg width={S + 2 * side} height={S} viewBox={`${-side} 0 ${S + 2 * side} ${S}`} role="group" aria-label={`Compass: ${xd.low} to ${xd.high} across, ${yd.low} to ${yd.high} up`} style={{ display: "block", margin: "0 auto" }}>
            <rect x={pad - 8} y={pad - 8} width={S - 2 * pad + 16} height={S - 2 * pad + 16} rx={14} className="compass-ground" />
            <circle cx={c} cy={c} r={unit * 0.6} className="compass-target" />
            <line x1={pad} x2={S - pad} y1={c} y2={c} className="grid" /><line x1={c} x2={c} y1={pad} y2={S - pad} className="grid" />
            <text x={c} y={12} className="tick" textAnchor="middle">{yd.high}</text>
            <text x={c} y={S - 3} className="tick" textAnchor="middle">{yd.low}</text>
            <text x={pad - 12} y={c + 4} className="tick" textAnchor="end">{xd.low}</text>
            <text x={S - pad + 12} y={c + 4} className="tick">{xd.high}</text>
            {older.map((p) => <circle key={`o${p.n}`} cx={c + p.x * unit} cy={c - p.y * unit} r={4} className="compass-old" />)}
            {pts.length > 1 && <path d={pts.map((p, i) => `${i ? "L" : "M"}${at(p).cx.toFixed(1)},${at(p).cy.toFixed(1)}`).join("")} className="compass-path" />}
            {pts.map((p, i) => {
              const { cx, cy } = at(p), isLast = p === last;
              const hollow = p.ring != null && p.ring <= 2;
              return (
                <g key={p.n}>
                  <circle cx={cx} cy={cy} r={isLast ? 12 : 10} className={`compass-dot${hollow ? " hollow" : ""}${isLast ? " last" : ""}`} />
                  <text x={cx} y={cy + 3.5} className="compass-n" textAnchor="middle">{p.n}</text>
                  <circle cx={cx} cy={cy} r={13} className="hit" tabIndex={0} role="img" aria-label={`Cup ${p.n}, ${fmtDate(p.brew.brewedAt)}: ${words(p.brew)}${p.brew.rating != null ? `, ${fmtRating(p.brew.rating)} stars` : ""}`}
                    onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} onClick={() => dialogs.open(p.brew)} />
                </g>
              );
            })}
          </svg>
        )}
        {h && S > 0 && (
          <div className="tip" style={{ left: (W - S) / 2 + Math.min(Math.max(at(h).cx, 70 - side), S + side - 70), top: at(h).cy - 14 }} role="status">
            <strong>Cup {h.n}</strong> · {words(h.brew)}<div className="muted">{fmtDate(h.brew.brewedAt)}{h.brew.rating != null ? ` · ${fmtRating(h.brew.rating)}★` : ""}</div>
          </div>
        )}
      </div>
      {older.length > 0 || every ? (
        <button className="link small" onClick={() => setEvery(!every)} data-testid="dial-compass-all">
          {every ? `Number only the last ${RECENT} cups` : `Showing the last ${RECENT} cups numbered; ${older.length} older as faint dots. Number them all`}
        </button>
      ) : null}
      {advice && (
        <div className="dial-next" data-testid="dial-next">
          <strong>Next cup:</strong>{" "}
          {advice.diagnosis === "good" || (advice.changes.length === 0 && advice.diagnosis !== "unclear")
            ? <>cup {last.n} was where you want it. Brew it the same way.</>
            : liked
              // A cup you rated well: keep it; the scales' nudge is only an option.
              ? <>you rated cup {last.n} {fmtRating(last.brew.rating!)}★, so brew it the same way. It was {words(last.brew)}; if you want to try something, {advice.changes.map((ch) => ch.text.replace(/[.\s]+$/, "").replace(/^./, (c) => c.toLowerCase())).join("; ")}.</>
              : <>cup {last.n} was {words(last.brew)}. {advice.headline}: {advice.changes.map((ch) => ch.text.replace(/[.\s]+$/, "")).join("; ")}.</>}
          <div className="muted small">A rule of thumb from For next time, not a measurement.</div>
        </div>
      )}
      <ol className="dial-steps" data-testid="dial-compass-rows">
        {[...all].reverse().slice(0, allRows ? undefined : 10).map((p) => steps.get(p.n) && (
          <StepRow key={p.n} s={steps.get(p.n)!} fmt={fmt} landed={words(p.brew)} onOpen={() => dialogs.open(p.brew)} />
        ))}
      </ol>
      {all.length > 10 && <button className="link small" onClick={() => setAllRows(!allRows)}>{allRows ? "Show the latest 10" : `Show all ${all.length} cups`}</button>}
    </div>
  );
}

/* ---------------- Progress ---------------- */

function ProgressTab({ brews, fmt, dialogs }: { brews: Brew[]; fmt: Fmt; dialogs: { open: (b: Brew) => void } }) {
  const steps = useMemo(() => dialSteps(brews, fmt), [brews, fmt]);
  const [all, setAll] = useState(false);
  const [ref, W] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const avg = steps.reduce((a, s) => a + s.brew.rating!, 0) / steps.length;
  const rs = steps.map((s) => s.brew.rating!);
  const yLo = Math.max(0, Math.floor(Math.min(...rs, avg) - 0.5));
  const L = 30, R = 12, T = 12, H = 200, B = 30, ph = H - T - B, pw = Math.max(0, W - L - R);
  const x = (i: number) => L + (steps.length > 1 ? (i / (steps.length - 1)) * pw : pw / 2);
  const y = (r: number) => T + ph - ((r - yLo) / (5 - yLo)) * ph;
  const every = Math.max(1, Math.ceil(steps.length / Math.max(1, Math.floor(pw / 22))));
  const short: Record<string, string> = { grinder: "grinder", grind: "grind", temp: "temp", ratio: "ratio", dose: "dose", recipe: "recipe", brewer: "brewer", water: "water" };
  const h = hover != null ? steps[hover] : null;
  return (
    <div className="stack" data-testid="dial-progress">
      <p className="muted small">Every rated cup in the order you brewed it. The numbers match the list: what you changed before that cup, and how its rating moved from the cup before.</p>
      <div className="chart" ref={ref}>
        {W > 0 && (
          <svg width={W} height={H} role="group" aria-label={`Ratings of ${steps.length} cups in order`}>
            {Array.from({ length: 5 - yLo + 1 }, (_, i) => yLo + i).filter((r) => r > 0).map((r) => (
              <g key={r}><line x1={L} x2={W - R} y1={y(r)} y2={y(r)} className="grid" /><text x={L - 6} y={y(r)} className="tick" textAnchor="end" dominantBaseline="middle">{r}★</text></g>
            ))}
            <line x1={L} x2={W - R} y1={y(avg)} y2={y(avg)} className="avg-line" />
            <text x={W - R} y={y(avg) - 5} className="tick" textAnchor="end">avg {avg.toFixed(1)}★</text>
            <path d={steps.map((s, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(s.brew.rating!).toFixed(1)}`).join("")} className="trend" />
            {steps.map((s, i) => (
              <g key={s.n}>
                <circle cx={x(i)} cy={y(s.brew.rating!)} r={hover === i ? 6 : 4.5} className="dot" />
                {(i % every === 0 || i === steps.length - 1) && <text x={x(i)} y={T + ph + 14} className="tick" textAnchor="middle">{s.n}</text>}
                {s.changes.length > 0 && steps.length <= 16 && <text x={x(i)} y={T + ph + 26} className="tick dial-change-word" textAnchor="middle">{short[s.changes[0].field]}</text>}
                <circle cx={x(i)} cy={y(s.brew.rating!)} r={11} className="hit" tabIndex={0} role="img"
                  aria-label={`Cup ${s.n}: ${fmtRating(s.brew.rating!)} stars`} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} />
              </g>
            ))}
          </svg>
        )}
        {h && W > 0 && (
          <div className="tip" style={{ left: Math.min(Math.max(x(hover!), 70), W - 70), top: y(h.brew.rating!) - 8 }} role="status">
            <strong>Cup {h.n} · {fmtRating(h.brew.rating!)}★</strong><div className="muted">{h.n === 1 ? "First cup" : h.changes.map((c) => c.text).join(" · ") || "Same again"}</div>
          </div>
        )}
      </div>
      <ol className="dial-steps">{[...steps].reverse().slice(0, all ? undefined : 10).map((s) => <StepRow key={s.n} s={s} fmt={fmt} onOpen={() => dialogs.open(s.brew)} />)}</ol>
      {steps.length > 10 && <button className="link small" onClick={() => setAll(!all)} data-testid="dial-progress-all">{all ? "Show the latest 10" : `Show all ${steps.length} cups`}</button>}
    </div>
  );
}
