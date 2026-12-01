// How a brew tasted / went (tag fields) and "For next time" (brew improvement suggestions): the
// card after a brew and on its Details page, the banner in Brew setup, and the follow-up that
// offers to keep a change that worked in the recipe. Rules and words: catalog/brew-vocab.json.
import { useEffect, useMemo, useState } from "react";
import { api, type Brew, type FollowUp, type Recipe, type Suggestion } from "../api";
import { TagInput, useData, useTemp, useVocab, fmtRating } from "../ui";
import { fmtGrind } from "../../shared/grind";
import { scaleSteps } from "../../shared/brew";
import type { AdviceChange, BrewVocab } from "../../shared/suggest";

let vocabCache: BrewVocab | null = null;
let vocabPromise: Promise<BrewVocab> | null = null;
export function useBrewVocab(): BrewVocab | null {
  const [v, setV] = useState<BrewVocab | null>(vocabCache);
  useEffect(() => {
    if (vocabCache) return;
    vocabPromise ??= api.get<BrewVocab>("/api/brew-vocab").then((x) => (vocabCache = x));
    let live = true;
    vocabPromise.then((x) => live && setV(x), () => { vocabPromise = null; });
    return () => { live = false; };
  }, []);
  return v;
}

/**
 * "How it tasted" (everyone's own) and "How it went" (the brewer's; left out when `onProcess` isn't
 * given). Suggestions: the bag's own tasting notes first, then the brew words, then your past tags.
 */
export function BrewTagFields({ idPrefix, taste, onTaste, process, onProcess, bagNotes = [] }: {
  idPrefix: string; taste: string[]; onTaste: (t: string[]) => void; process?: string[]; onProcess?: (t: string[]) => void; bagNotes?: string[];
}) {
  const { brews } = useData();
  const words = useBrewVocab();
  const coffee = useVocab();
  const tasteSugg = useMemo(() => [...new Set([...bagNotes, ...(words?.taste.map((w) => w.label) ?? []), ...brews.flatMap((b) => b.tasteTags ?? []), ...coffee.tastingNotes.map((t) => t.toLowerCase())])], [bagNotes, words, brews, coffee]);
  const processSugg = useMemo(() => [...new Set([...(words?.process.map((w) => w.label) ?? []), ...brews.flatMap((b) => b.processTags ?? [])])], [words, brews]);
  return (
    <>
      <TagInput id={`${idPrefix}-taste`} label="How it tasted" tags={taste} onChange={onTaste} suggestions={tasteSugg}
        placeholder="e.g. blueberry, sweet, bitter" />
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
export function NextTimeBanner({ recipeId, inventoryId, grinderId, onApply }: {
  recipeId: number | null; inventoryId: number | null; grinderId: string | null;
  onApply: (s: Suggestion, changes: AdviceChange[]) => void;
}) {
  const { act } = useData();
  const text = useChangeText();
  const [p, setP] = useState<(Suggestion & { brew: { brewedAt: string; inventoryId: number | null; coffee: string | null; grinderId: string | null } }) | null>(null);
  const [hidden, setHidden] = useState(false);
  const [applied, setApplied] = useState(false);
  useEffect(() => {
    if (recipeId == null) return;
    api.get<typeof p>(`/api/recipes/${recipeId}/suggestion`).then(setP, () => {});
  }, [recipeId]);
  if (!p || hidden) return null;
  const otherBag = p.brew.inventoryId != null && inventoryId != null && p.brew.inventoryId !== inventoryId;
  const usable = p.advice.changes.filter((c) => c.to != null && (c.kind !== "grind" || c.grinderId === grinderId));
  const grinderDiffers = p.advice.changes.some((c) => c.kind === "grind" && c.to != null && c.grinderId !== grinderId);
  return (
    <section className="note stack tight next-time" role="status" data-testid="next-time">
      <strong>Last time's suggestion · {p.advice.headline}</strong>
      <ul className="advice-changes small">{p.advice.changes.map((c, i) => <li key={i}>{text(c)}</li>)}</ul>
      {otherBag && <span className="small">It was for {p.brew.coffee ?? "another coffee"}.</span>}
      {grinderDiffers && <span className="small">The grind change was for another grinder, so it isn't applied.</span>}
      {applied ? <span className="small">Applied to this brew. What counts is what you brew: change a value back and that part isn't counted as tried.</span> : (
        <div className="row wrap">
          {usable.length > 0 && <button className="small-btn primary" onClick={() => { onApply(p, usable); setApplied(true); }} data-testid="next-time-apply">Apply</button>}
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

/** Settings → Discover & AI: Brew improvement suggestions (per person, off by default). */
export function BrewAdviceSettings({ demo }: { demo: boolean }) {
  const { settings, saveSettings, act } = useData();
  const cfg = settings.brewAdvice;
  const [ai, setAi] = useState<boolean | null>(null);
  useEffect(() => { if (!demo) api.get<{ using: string }>("/api/ai").then((x) => setAi(x.using !== "none"), () => setAi(false)); }, [demo]);
  const save = (patch: Partial<typeof cfg>) => act(() => saveSettings({ brewAdvice: { ...cfg, ...patch } }));
  const seg = (label: string, value: unknown, options: [unknown, string][], on: (v: any) => void) => (
    <div className="seg big" role="group" aria-label={label}>
      {options.map(([v, l]) => <button key={String(v)} className={value === v ? "on" : ""} aria-pressed={value === v} onClick={() => on(v)}>{l}</button>)}
    </div>
  );
  return (
    <section className="card stack" data-testid="brew-advice-settings">
      <div className="pref-row">
        <h2>Brew improvement suggestions</h2>
        {seg("Brew improvement suggestions", cfg.enabled, [[true, "On"], [false, "Off"]], (v) => save({ enabled: v }))}
      </div>
      <p className="muted small">After you log a brew, Brewlab suggests what to change next time (grind, temperature, dose or technique) from how it tasted and how it went, and Brew setup offers it the next time you brew that recipe. Nothing changes in your recipes unless you choose to.</p>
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
        <p className="muted small">{cfg.when === "off" ? `Something's off when the brew is rated below ${fmtRating(cfg.belowRating)}★, or a tag points to a problem (sour, bitter, stalled, fast drawdown…).` : "You'll get a suggestion after every brew you log (it may be to change nothing)."}</p>
        <div className="pref-row">
          <span>Use AI</span>
          {seg("Use AI for suggestions", cfg.useAi, [[true, "When available"], [false, "Rules of thumb only"]], (v) => save({ useAi: v }))}
        </div>
        <p className="muted small">
          {cfg.useAi && ai ? "Your AI provider gets this brew's details, steps and timing, everyone's tags, ratings and notes, and your last few brews of the same recipe, and suggests one or two changes." : "General rules of thumb: bitter or harsh → grind coarser and cooler water; sour or a fast drawdown → finer and hotter; stalled → coarser and gentler pours."}
          {cfg.useAi && ai === false ? " No AI provider is set up for you, so it uses these rules of thumb." : ""}
        </p>
      </>}
    </section>
  );
}
