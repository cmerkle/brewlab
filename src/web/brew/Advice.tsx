// How a brew tasted / went (tag fields) and "For next time" (brew improvement suggestions): the
// card after a brew and on its Details page, the banner in Brew setup, and the follow-up that
// offers to keep a change that worked in the recipe. Rules and words: catalog/brew-vocab.json.
import { useEffect, useMemo, useState } from "react";
import { api, type Brew, type FollowUp, type Recipe, type Suggestion } from "../api";
import { TagInput, useData, useTemp, useVocab, fmtRating, CardHead, useShared, useInfo } from "../ui";
import { fmtGrind } from "../../shared/grind";
import { scaleSteps } from "../../shared/brew";
import { stepWord, type AdviceChange, type BrewVocab, type SliderDef } from "../../shared/suggest";

/** The brew taste/process words (catalog/brew-vocab.json); retried by itself if loading fails (`useShared`). */
export function useBrewVocab(): BrewVocab | null {
  return useShared<BrewVocab>("/api/brew-vocab");
}

/**
 * "Tasting notes" (everyone's own; still read for For next time's words) and "How it went" (the brewer's; left out when `onProcess` isn't
 * given). Suggestions: the bag's own tasting notes first, then the brew words, then your past tags.
 */
/**
 * The scales (catalog/brew-vocab.json "sliders"): where the cup landed between two words, five stops each; tapping the
 * chosen stop again clears it. "How it brewed" (the dial-in scales: they feed the compass and For next time) first,
 * then "Flavour" (describes the coffee), both always shown. Retired scales aren't asked.
 */
export function SliderFields({ idPrefix, value, onChange }: { idPrefix: string; value: Record<string, number>; onChange: (v: Record<string, number>) => void }) {
  const defs = (useBrewVocab()?.sliders ?? []).filter((d) => !d.retired);
  const help = useInfo("how it brewed", "Dashed = what you're aiming for.");
  if (!defs.length) return null;
  const set = (id: string, n: number) => {
    const next = { ...value };
    if (next[id] === n) delete next[id]; else next[id] = n;
    onChange(next);
  };
  const dial = defs.filter((d) => d.kind === "dialIn"), flavour = defs.filter((d) => d.kind !== "dialIn");
  const row = (d: SliderDef) => (
    <div key={d.id} className="scale-row" role="group" aria-label={`${d.label}: from ${d.low} to ${d.high}`} data-testid={`scale-${d.id}`}>
      <div className="scale-head"><span>{d.label}</span>{value[d.id] != null && <span className="muted small">{stepWord(d, value[d.id])}</span>}</div>
      <div className="scale-line">
        <span className="scale-end">{d.low}</span>
        <span className="scale-stops">
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} type="button" className={`scale-stop${value[d.id] === n ? " on" : ""}${(d.target === "high" ? n === 5 : d.kind === "dialIn" && n === 3) ? " target" : ""}`}
              aria-pressed={value[d.id] === n} aria-label={stepWord(d, n)} onClick={() => set(d.id, n)} />
          ))}
        </span>
        <span className="scale-end">{d.high}</span>
      </div>
      {d.middle && <div className="scale-middle muted small" aria-hidden="true">{d.middle}</div>}
    </div>
  );
  return (
    <div className="field slider-fields" data-testid={`${idPrefix}-sliders`}>
      {dial.length > 0 && <>
        <span className="label-row"><span className="row">How it brewed {help.button}</span><span className="muted small">optional</span></span>
        {help.panel}
        {dial.map(row)}
      </>}
      {flavour.length > 0 && <>
        <span className="label-row scale-section"><span>Flavour</span><span className="muted small">optional</span></span>
        {flavour.map(row)}
      </>}
    </div>
  );
}

/**
 * A brew's scale answers: each as a dot between its two words. `compact` (lists: Brew Log, a coffee's brews) is one line
 * of words instead ("A bit bitter · Just right · Clean · Leaning bright"), dial-in scales first, plain middles left out.
 */
export function SliderDots({ values, defs, compact, offMiddle }: { values: Record<string, number> | undefined; defs?: SliderDef[]; compact?: boolean; offMiddle?: boolean }) {
  const words = useBrewVocab();
  const list = (defs ?? words?.sliders ?? []).filter((d) => values?.[d.id] != null && (!offMiddle || values[d.id] !== 3));
  if (!list.length) return null;
  if (compact) {
    // A middle answer only says something on a scale with a named middle ("Balanced", "Just right").
    const ordered = [...list.filter((d) => d.kind === "dialIn"), ...list.filter((d) => d.kind !== "dialIn")].filter((d) => values![d.id] !== 3 || d.middle);
    if (!ordered.length) return null;
    const said = ordered.map((d) => { const w = stepWord(d, values![d.id]); return w[0].toUpperCase() + w.slice(1); });
    return <p className="small slider-words" data-testid="brew-sliders" aria-label={`How it brewed and tasted: ${said.join(", ")}`}>{said.join(" · ")}</p>;
  }
  return (
    <ul className="slider-dots" aria-label="How it brewed and tasted" data-testid="brew-sliders">
      {[...list.filter((d) => d.kind === "dialIn"), ...list.filter((d) => d.kind !== "dialIn")].map((d) => (
        <li key={d.id} role="img" aria-label={`${d.label}: ${stepWord(d, values![d.id])}`}>
          <span className="muted">{d.low}</span>
          <span className="dots" aria-hidden="true">{[1, 2, 3, 4, 5].map((n) => <i key={n} className={n === values![d.id] ? "on" : ""} />)}</span>
          <span className="muted">{d.high}</span>
          <span className="slider-said">{values![d.id] === 3 && !d.middle ? "In between" : (() => { const w = stepWord(d, values![d.id]); return w[0].toUpperCase() + w.slice(1); })()}</span>
        </li>
      ))}
    </ul>
  );
}

export function BrewTagFields({ idPrefix, taste, onTaste, process, onProcess, bagNotes = [], showTaste = true }: {
  idPrefix: string; taste: string[]; onTaste: (t: string[]) => void; process?: string[]; onProcess?: (t: string[]) => void; bagNotes?: string[];
  /** false: only "How it went" (the brewer didn't drink it). */
  showTaste?: boolean;
}) {
  const { brews } = useData();
  const words = useBrewVocab();
  const coffee = useVocab();
  const tasteSugg = useMemo(() => [...new Set([...bagNotes, ...(words?.taste.map((w) => w.label) ?? []), ...brews.flatMap((b) => b.tasteTags ?? []), ...coffee.tastingNotes.map((t) => t.toLowerCase())])], [bagNotes, words, brews, coffee]);
  const processSugg = useMemo(() => [...new Set([...(words?.process.map((w) => w.label) ?? []), ...brews.flatMap((b) => b.processTags ?? [])])], [words, brews]);
  return (
    <>
      {showTaste && <TagInput id={`${idPrefix}-taste`} label="Tasting notes" tags={taste} onChange={onTaste} suggestions={tasteSugg}
        placeholder="e.g. blueberry, jasmine" />}
      {onProcess && (
        <TagInput id={`${idPrefix}-process`} label="How it went" tags={process ?? []} onChange={onProcess} suggestions={processSugg}
          placeholder="e.g. fast drawdown, stalled" />
      )}
    </>
  );
}

/** One change in words, with the numbers in your units: "Grind finer · 4.2 → 3.9 clicks". */
export function useChangeText() {
  const { gear } = useData();
  const temp = useTemp();
  return (c: AdviceChange): string => {
    if (c.from == null || c.to == null) return c.text;
    const g = gear.find((x) => x.id === c.grinderId) ?? null;
    const f = c.kind === "grind" ? (n: number) => fmtGrind(n, g) : c.kind === "temp" ? (n: number) => temp.fmt(n) : (n: number) => `${n} g`;
    return `${c.text} · ${f(c.from)} → ${f(c.to)}`;
  };
}

/** The suggestion: what seems off, the changes, and why. */
export function AdviceBody({ s }: { s: Suggestion }) {
  const text = useChangeText();
  const a = s.advice;
  return (
    <div className="stack tight advice-body">
      <p><strong data-testid="advice-headline">{a.headline}</strong>{s.basis === "rules" ? <span className="muted small"> · rule of thumb</span> : s.model ? <span className="muted small"> · {s.model}</span> : null}</p>
      {a.changes.length > 0 && (
        <ul className="advice-changes" data-testid="advice-changes">
          {a.changes.map((c, i) => <li key={i}><strong>{text(c)}</strong><br /><span className="muted small">{c.why}</span></li>)}
        </ul>
      )}
      {a.note && <p className="muted small">{a.note}</p>}
    </div>
  );
}

/**
 * "For next time" on a brew's Details page and after logging: the suggestion with Use next time /
 * Dismiss / Ask again, or a button to ask for one. Only for the brewer.
 */
export function AdviceCard({ brew, initial, auto = false, offerAsk = true, unsaved = false }: { brew: Brew; initial?: Suggestion | null; auto?: boolean; offerAsk?: boolean; unsaved?: boolean }) {
  const { act } = useData();
  const [s, setS] = useState<Suggestion | null | undefined>(initial);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (initial !== undefined) return;
    api.get<Suggestion | null>(`/api/brews/${brew.id}/suggestion`).then(setS, () => setS(null));
  }, [brew.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const ask = () => act(async () => {
    setBusy(true);
    try { setS(await api.post<Suggestion | null>(`/api/brews/${brew.id}/suggestion`, {})); } finally { setBusy(false); }
  });
  const status = (st: string) => act(async () => setS(await api.put<Suggestion>(`/api/brews/${brew.id}/suggestion`, { status: st })));
  if (s === undefined || (s === null && !offerAsk && !busy)) return null;
  return (
    <section className="card stack advice" data-testid="advice-card">
      <h3>For next time</h3>
      {unsaved && <p className="hint">Save your changes before requesting a suggestion.</p>}
      {busy && <p className="muted small" role="status">Thinking about what to change…</p>}
      {!busy && !s && (
        <>
          <p className="muted small">Get a suggestion for what to change next time, from how this brew tasted and went.</p>
          <div className="row wrap"><button onClick={ask} disabled={unsaved} data-testid="advice-ask">Suggest improvements</button></div>
        </>
      )}
      {!busy && s && (
        <>
          <AdviceBody s={s} />
          {s.advice.changes.length > 0 && (
            <p className="muted small" data-testid="advice-status">
              {s.status === "applied" ? "You used this on a later brew."
                : s.status === "dismissed" ? "Dismissed."
                : s.status === "kept" ? "Saved to the recipe."
                : brew.recipeId != null ? "Brew setup will offer this the next time you brew this recipe." : "This brew has no recipe, so Brew setup can't offer it; change it by hand next time."}
            </p>
          )}
          <div className="row wrap">
            {s.advice.changes.length > 0 && s.status !== "dismissed" && s.status !== "applied" && <button onClick={() => status("dismissed")}>Dismiss</button>}
            <button className="link" onClick={ask} disabled={unsaved} data-testid="advice-again">Ask again</button>
          </div>
        </>
      )}
    </section>
  );
}

/** Brew setup: last time's suggestion for this recipe, with Apply. */
export function NextTimeBanner({ recipeId, inventoryId, grinderId, brewerId, method, onApply }: {
  recipeId: number | null; inventoryId: number | null; grinderId: string | null;
  brewerId: string | null; method: Brew["method"];
  onApply: (s: Suggestion, changes: AdviceChange[], source: Brew) => void;
}) {
  const { act, brews } = useData();
  const text = useChangeText();
  const [p, setP] = useState<(Suggestion & { brew: { brewedAt: string; inventoryId: number | null; coffee: string | null; grinderId: string | null } }) | null>(null);
  const [hidden, setHidden] = useState(false);
  const [applied, setApplied] = useState(false);
  useEffect(() => {
    if (recipeId == null) return;
    api.get<typeof p>(`/api/recipes/${recipeId}/suggestion`).then(setP, () => {});
  }, [recipeId]);
  if (!p || hidden) return null;
  const source = brews.find((b) => b.id === p.brewId && b.mine !== false);
  const otherBag = p.brew.inventoryId !== inventoryId;
  const otherSetup = source && (source.grinderId !== grinderId || source.brewerId !== brewerId || (source.method != null && source.method !== method));
  const usable = p.advice.changes.filter((c) => c.to != null && (c.kind !== "grind" || c.grinderId === grinderId));
  const grinderDiffers = p.advice.changes.some((c) => c.kind === "grind" && c.to != null && c.grinderId !== grinderId);
  return (
    <section className="note stack tight next-time" role="status" data-testid="next-time">
      <strong>Last time's suggestion · {p.advice.headline}</strong>
      <ul className="advice-changes small">{p.advice.changes.map((c, i) => <li key={i}>{text(c)}</li>)}</ul>
      {otherBag && <span className="small">It was for {p.brew.coffee ?? "another coffee"}.</span>}
      {grinderDiffers && <span className="small">The grind change was for another grinder, so it isn't applied.</span>}
      {otherSetup && !grinderDiffers && <span className="small">Use the previous brew's gear to apply this trial.</span>}
      {applied ? <span className="small">Applied to this brew. What counts is what you brew: change a value back and that part isn't counted as tried.</span> : (
        <div className="row wrap">
          {source && !otherBag && !otherSetup && usable.length > 0 && <button className="small-btn primary" onClick={() => { onApply(p, usable, source); setApplied(true); }} data-testid="next-time-apply">Apply</button>}
          <button className="small-btn" onClick={() => setHidden(true)}>Not now</button>
          <button className="small-btn link" onClick={() => act(async () => { await api.put(`/api/brews/${p.brewId}/suggestion`, { status: "dismissed" }); setHidden(true); })}>Dismiss</button>
        </div>
      )}
    </section>
  );
}

/**
 * The edits "Save to recipe" makes: each tested change against the recipe as it is now (only the
 * fields named; a grind only when the recipe uses that grinder; nothing that's already the same).
 */
export function followUpEdits(r: Recipe, changes: AdviceChange[]): { change: AdviceChange; from: number | null; to: number; field: "grindSetting" | "tempC" | "doseG" | "waterG" }[] {
  const out: ReturnType<typeof followUpEdits> = [];
  for (const c of changes) {
    if (c.to == null) continue;
    const field = c.kind === "grind" ? "grindSetting" : c.kind === "temp" ? "tempC" : c.kind === "dose" ? "doseG" : c.kind === "water" ? "waterG" : null;
    if (!field || (c.kind === "grind" && c.grinderId !== r.grinderId)) continue;
    const from = (r[field] as number | null) ?? null;
    if (from != null && Math.abs(from - c.to) < 1e-6) continue;
    out.push({ change: c, from, to: c.to, field });
  }
  return out;
}

/** After a brew that followed a suggestion and rated higher: keep what was brewed in the recipe? */
export function FollowUpCard({ f, onDone }: { f: FollowUp; onDone: () => void }) {
  const { recipes, gear, reload, act } = useData();
  const temp = useTemp();
  const r = recipes.find((x) => x.id === f.recipeId) ?? null;
  const mine = r && r.mine !== false;
  const edits = r ? followUpEdits(r, f.changes) : [];
  const skippedGrind = r && f.changes.some((c) => c.kind === "grind" && c.to != null && c.grinderId !== r.grinderId);
  const fmt = (e: (typeof edits)[number], n: number | null) => n == null ? "—"
    : e.field === "grindSetting" ? fmtGrind(n, gear.find((g) => g.id === r!.grinderId) ?? null) : e.field === "tempC" ? temp.fmt(n) : `${n} g`;
  const label = { grindSetting: "Grind", tempC: "Water temperature", doseG: "Coffee", waterG: "Water" } as const;
  const changed = (base: Recipe) => {
    const out: Recipe = { ...base };
    for (const e of edits) {
      if (e.field === "waterG") { out.steps = scaleSteps(base.steps, base.waterG, e.to); out.waterG = e.to; }
      else (out as any)[e.field] = e.to;
    }
    return out;
  };
  const done = (status: string) => act(async () => { await api.put(`/api/brews/${f.fromBrewId}/suggestion`, { status }); onDone(); });
  const save = (asNew: boolean) => act(async () => {
    const next = changed(r!);
    const { id, mine: _m, owner: _o, shared: _s, starter: _st, ...body } = next as any;
    if (asNew) await api.post("/api/recipes", { ...body, name: `${r!.name} (adjusted)`, favorite: false });
    else await api.put(`/api/recipes/${id}`, { ...body, favorite: Boolean(next.favorite) });
    await api.put(`/api/brews/${f.fromBrewId}/suggestion`, { status: "kept" });
    await reload(["recipes"]);
    onDone();
  }, asNew ? "Saved as a new recipe" : "Saved to the recipe");
  return (
    <section className="card stack" data-testid="follow-up">
      <h3>That worked</h3>
      <p className="small">You brewed last time's suggestion and rated this brew higher ({fmtRating(f.before!)}★ → {fmtRating(f.after!)}★).
        {edits.length ? ` Keep ${edits.length === 1 ? "it" : "them"} in ${r!.name}?` : ""}</p>
      {edits.length > 0 ? (
        <ul className="advice-changes small" data-testid="follow-up-edits">
          {edits.map((e, i) => <li key={i}>{label[e.field]}: {fmt(e, e.from)} → <strong>{fmt(e, e.to)}</strong></li>)}
        </ul>
      ) : (
        <p className="muted small">{r ? `${r.name} already has these values, so there's nothing to change.` : "The recipe isn't there any more."}</p>
      )}
      {skippedGrind && <p className="muted small">The grind change was on another grinder than the recipe's, so it isn't saved.</p>}
      {edits.length > 0 && <p className="muted small">Only {edits.length === 1 ? "this field changes" : "these fields change"}{edits.some((e) => e.field === "waterG") ? " (the pour steps scale with the water)" : ""}.</p>}
      <div className="row wrap">
        {r && mine && edits.length > 0 && <button className="primary" onClick={() => save(false)} data-testid="follow-up-save">Save to recipe</button>}
        {r && edits.length > 0 && <button onClick={() => save(true)}>Save as a new recipe</button>}
        <button className="link" onClick={() => done("declined")}>{edits.length ? "No thanks" : "OK"}</button>
      </div>
    </section>
  );
}

/** Settings → AI & Discover: Brew improvement suggestions (per person, off by default). */
export function BrewAdviceSettings({ demo }: { demo: boolean }) {
  const { settings, saveSettings, act } = useData();
  const cfg = settings.brewAdvice;
  const [ai, setAi] = useState<boolean | null>(null);
  useEffect(() => { if (!demo) api.get<{ using: string }>("/api/ai").then((x) => setAi(x.using !== "none"), () => setAi(false)); }, [demo]);
  const usesAi = cfg.useAi && ai;
  const save = (patch: Partial<typeof cfg>) => act(() => saveSettings({ brewAdvice: { ...cfg, ...patch } }));
  const seg = (label: string, value: unknown, options: [unknown, string][], on: (v: any) => void) => (
    <div className="seg big" role="group" aria-label={label}>
      {options.map(([v, l]) => <button key={String(v)} className={value === v ? "on" : ""} aria-pressed={value === v} onClick={() => on(v)}>{l}</button>)}
    </div>
  );
  return (
    <section className="card stack" data-testid="brew-advice-settings">
      <CardHead title="Brew improvement suggestions" info={<>
        <p>After you log a brew, Brewlab suggests changes to grind, temperature, dose or technique based on how it tasted and how it went. Brew setup offers the change next time you brew that recipe. Recipes change only when you choose to save the change.</p>
        {cfg.enabled && <p>{cfg.when === "off" ? `Something's off when the brew is rated below ${fmtRating(cfg.belowRating)}★, or a tag points to a problem (sour, bitter, stalled, fast drawdown…).` : "You'll get a suggestion after every brew you log. The suggestion may be to keep your settings."}</p>}
        {cfg.enabled && !usesAi && <p>The rules of thumb suggest a coarser grind and cooler water for bitter or harsh brews, a finer grind and hotter water for sour brews or a fast drawdown, and a coarser grind and gentler pours when a brew stalls.</p>}
      </>}>
        {seg("Brew improvement suggestions", cfg.enabled, [[true, "On"], [false, "Off"]], (v) => save({ enabled: v }))}
      </CardHead>
      {cfg.enabled && <>
        <div className="pref-row">
          <span>When</span>
          {seg("When to suggest", cfg.when, [["off", "When something's off"], ["always", "Every brew"]], (v) => save({ when: v }))}
        </div>
        {cfg.when === "off" && (
          <div className="pref-row">
            <span>Off when rated below</span>
            <select aria-label="Something's off when rated below" value={cfg.belowRating} onChange={(e) => save({ belowRating: Number(e.target.value) })}>
              {[3, 3.5, 4, 4.5, 5].map((r) => <option key={r} value={r}>{fmtRating(r)}★</option>)}
            </select>
          </div>
        )}
        <div className="pref-row">
          <span>Use AI</span>
          {seg("Use AI for suggestions", cfg.useAi, [[true, "When available"], [false, "Rules of thumb only"]], (v) => save({ useAi: v }))}
        </div>
        {usesAi && <p className="muted small">Your AI provider gets this brew's details, steps and timing, everyone's tags, ratings and notes, and your last few brews of the same recipe. It suggests one or two changes.</p>}
        {cfg.useAi && ai === false && <p className="muted small">No AI provider is set up for you, so Brewlab uses the rules of thumb.</p>}
      </>}
    </section>
  );
}
