// How a brew tasted / went (tag fields) and "For next time" (brew improvement suggestions): the
// card after a brew and on its Details page, the banner in Brew setup, and the follow-up that
// offers to keep a change that worked in the recipe. Rules and words: catalog/brew-vocab.json.
import { fellowsOwn, mineName } from "../../shared/aidensync";
import { prepWords } from "../../shared/puckprep";
import { basketWords } from "../../shared/basket";
import { bladeWords } from "../../shared/blade";
import { filtersWords, readFilters } from "../../shared/coffeefilter";
import { preGroundWords } from "../../shared/grindsize";
import { useEffect, useMemo, useState } from "react";
import { api, type Brew, type FollowUp, type Recipe, type Suggestion } from "../api";
import { AidenPutBack } from "./AidenProfile";
import { RecipeEditor } from "./Recipes";
import { Switch, TagInput, useData, useTemp, useVocab, fmtRating, CardHead, useShared, useInfo, usePref } from "../ui";
import { G_PER_OZ } from "../../shared/brew";
import { fmtGrind } from "../../shared/grind";
import { brewedSteps } from "../../shared/timeline";
import { recipeEditsFromTrial, type TrialRecipeEdit } from "../../shared/brew-trial";
import { stepWord, type AdviceChange, type BrewVocab, type SliderDef } from "../../shared/suggest";
import { Seg } from "../parts";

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
    <ScaleRow key={d.id} label={d.label} low={d.low} high={d.high} value={value[d.id]} middle={d.middle}
      target={d.target === "high" ? 5 : d.kind === "dialIn" ? 3 : undefined}
      word={(n) => stepWord(d, n)} onSelect={(n) => set(d.id, n)} testId={`scale-${d.id}`} />
  );
  return (
    <div className="field slider-fields" data-testid={`${idPrefix}-sliders`}>
      {dial.length > 0 && <>
        <span className="label-row"><span className="row">How it brewed {help.button}</span><span className="muted small">optional</span></span>
        {help.panel}
        {dial.map(row)}
      </>}
      {flavour.length > 0 && <>
        <span className="label-row scale-section"><span>Flavor</span><span className="muted small">optional</span></span>
        {flavour.map(row)}
      </>}
    </div>
  );
}

export function ScaleRow({ label, low, high, middle, value, target, word, onSelect, testId }: {
  label: string; low: string; high: string; middle?: string; value?: number; target?: number;
  word: (n: number) => string; onSelect: (n: number) => void; testId?: string;
}) {
  return (
    <div className="scale-row" role="group" aria-label={`${label}: from ${low} to ${high}`} data-testid={testId}>
      <div className="scale-head"><span>{label}</span>{value != null && <span className="muted small">{word(value)}</span>}</div>
      <div className="scale-line">
        <span className="scale-end">{low}</span>
        <span className="scale-stops">
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} type="button" className={`scale-stop${value === n ? " on" : ""}${target === n ? " target" : ""}`}
              aria-pressed={value === n} aria-label={word(n)} onClick={() => onSelect(n)} />
          ))}
        </span>
        <span className="scale-end">{high}</span>
      </div>
      {middle && <div className="scale-middle muted small" aria-hidden="true">{middle}</div>}
    </div>
  );
}

export function ScaleReading({ label, low, high, value, reading }: {
  label: string; low: string; high: string; value: number; reading: string;
}) {
  return (
    <li>
      <span className="sr-only">{label}: {reading}</span>
      <span className="slider-name" aria-hidden="true">{label}</span>
      <span className="slider-low muted" aria-hidden="true">{low}</span>
      <span className="dots" aria-hidden="true">
        {[1, 2, 3, 4, 5].map((stop) => <i key={stop} className={stop === value ? "on" : ""} />)}
      </span>
      <span className="slider-high muted" aria-hidden="true">{high}</span>
    </li>
  );
}

/**
 * A brew's scale answers: each as a named reading with five dots. `compact` (lists: Brew Log, a coffee's brews) is one line
 * of words instead ("A bit bitter · Just right · Clean · Leaning bright"), dial-in scales first, plain middles left out.
 */
export function SliderDots({ values, defs, compact, offMiddle }: { values: Record<string, number> | undefined; defs?: SliderDef[]; compact?: boolean; offMiddle?: boolean }) {
  const words = useBrewVocab();
  const list = (defs ?? words?.sliders ?? []).filter((d) => values?.[d.id] != null && (!offMiddle || values[d.id] !== 3));
  if (!list.length) return null;
  const ordered = [...list.filter((d) => d.kind === "dialIn"), ...list.filter((d) => d.kind !== "dialIn")];
  if (compact) {
    // A middle answer only says something on a scale with a named middle ("Balanced", "Just right").
    const shown = ordered.filter((d) => values![d.id] !== 3 || d.middle);
    if (!shown.length) return null;
    const said = shown.map((d) => {
      const word = stepWord(d, values![d.id]);
      return d.named ? `${d.label}: ${word}` : word[0].toUpperCase() + word.slice(1);
    });
    return <p className="small slider-words" data-testid="brew-sliders" aria-label={`How it brewed and tasted: ${said.join(", ")}`}>{said.join(" · ")}</p>;
  }
  return (
    <ul className="slider-dots" aria-label="How it brewed and tasted" data-testid="brew-sliders">
      {ordered.map((d) => {
        const value = values![d.id];
        return <ScaleReading key={d.id} label={d.label} low={d.low} high={d.high} value={value} reading={stepWord(d, value)} />;
      })}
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
    if (c.kind === "filter") return `${c.text} · ${filtersWords(c.fromFilters) ?? "—"} → ${filtersWords(c.filters)}`;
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
  const [followUp, setFollowUp] = useState<FollowUp | null>(null);
  useEffect(() => {
    if (initial !== undefined || brew.mine === false) return;
    let active = true;
    api.get<FollowUp | null>(`/api/brews/${brew.id}/follow-up`).then((f) => { if (active) setFollowUp(f && f.before != null && f.after != null ? f : null); },
      () => { if (active) setFollowUp(null); });
    return () => { active = false; };
  }, [brew, initial]);
  const trialResult = followUp && !unsaved && <FollowUpCard f={followUp} brew={brew} onDone={() => setFollowUp(null)} />;
  useEffect(() => {
    if (initial !== undefined) return;
    api.get<Suggestion | null>(`/api/brews/${brew.id}/suggestion`).then(setS, () => setS(null));
  }, [brew.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const ask = () => act(async () => {
    setBusy(true);
    try { setS(await api.post<Suggestion | null>(`/api/brews/${brew.id}/suggestion`, {})); } finally { setBusy(false); }
  });
  const status = (st: string) => act(async () => setS(await api.put<Suggestion>(`/api/brews/${brew.id}/suggestion`, { status: st })));
  if (s === undefined || (s === null && !offerAsk && !busy)) return trialResult || null;
  return <>
    {trialResult}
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
                : brew.recipeId != null ? "Brew setup will offer this the next time you brew this recipe." : "Open Re-brew to use this suggestion."}
            </p>
          )}
          <div className="row wrap">
            {s.advice.changes.length > 0 && s.status !== "dismissed" && s.status !== "applied" && <button onClick={() => status("dismissed")}>Dismiss</button>}
            {s.appliedBrewId == null && <button className="link" onClick={ask} disabled={unsaved} data-testid="advice-again">Ask again</button>}
          </div>
        </>
      )}
    </section>
  </>;
}

/** Brew setup: last time's suggestion for this recipe, with Apply. */
export function NextTimeBanner({ sourceBrewId, recipeId, inventoryId, grinderId, brewerId, method, appliedId, preview, onApply, onPickBag }: {
  sourceBrewId?: number; recipeId: number | null; inventoryId: number | null; grinderId: string | null;
  /** Switch Brew setup to the coffee the trial was for (null = no Stash coffee). */
  onPickBag?: (id: number | null) => void;
  brewerId: string | null; method: Brew["method"];
  appliedId: number | null;
  preview: (source: Brew, changes: AdviceChange[]) => string[];
  onApply: (s: Suggestion, changes: AdviceChange[], source: Brew) => void;
}) {
  const { act, brews, bags } = useData();
  const text = useChangeText();
  const [p, setP] = useState<(Suggestion & { brew: { brewedAt: string; inventoryId: number | null; coffee: string | null; grinderId: string | null } }) | null>(null);
  const [hidden, setHidden] = useState(false);
  const [checking, setChecking] = useState(false);
  const rebrewSource = sourceBrewId == null ? null : brews.find((b) => b.id === sourceBrewId && b.mine !== false);
  useEffect(() => {
    let active = true;
    if (rebrewSource) {
      api.get<Suggestion | null>(`/api/brews/${rebrewSource.id}/suggestion`).then((s) => {
        if (active) setP(s && ["new", "next"].includes(s.status) && s.advice.changes.length ? { ...s, brew: rebrewSource } : null);
      }, () => { if (active) setP(null); });
    } else if (recipeId != null && sourceBrewId == null) {
      api.get<typeof p>(`/api/recipes/${recipeId}/suggestion`).then((s) => { if (active) setP(s); }, () => {});
    }
    return () => { active = false; };
  }, [recipeId, rebrewSource, sourceBrewId]);
  if (!p || hidden || p.brewId === appliedId) return null;
  const source = brews.find((b) => b.id === p.brewId && b.mine !== false);
  const otherBag = p.brew.inventoryId !== inventoryId;
  const otherSetup = source && (source.grinderId !== grinderId || source.brewerId !== brewerId || (source.method != null && source.method !== method));
  const usable = p.advice.changes.filter((c) => c.kind === "technique" || c.kind === "filter" || (c.to != null && (c.kind !== "grind" || c.grinderId === grinderId)));
  const technique = usable.some((c) => c.kind === "technique");
  const ready = source && !otherBag && !otherSetup && usable.length > 0;
  const previewLines = ready ? preview(source, usable) : [];
  // The preview already says what each number becomes: list only what it doesn't cover (a technique, another grinder's change).
  const listed = previewLines.length ? p.advice.changes.filter((c) => c.kind === "technique" || !usable.includes(c)) : p.advice.changes;
  const apply = () => {
    if (!ready || checking) return;
    setChecking(true);
    act(async () => {
      const current = await api.get<Suggestion | null>(`/api/brews/${p.brewId}/suggestion`);
      if (!current || !["new", "next"].includes(current.status)) {
        setP(null);
        throw new Error("This trial is no longer available. Check the previous brew for a new suggestion.");
      }
      if (JSON.stringify(current.advice.changes) !== JSON.stringify(p.advice.changes)) {
        setP({ ...current, brew: p.brew });
        return;
      }
      onApply(current, usable, source);
    }).finally(() => setChecking(false));
  };
  const grinderDiffers = p.advice.changes.some((c) => c.kind === "grind" && c.to != null && c.grinderId !== grinderId);
  return (
    <section className="note stack tight next-time" aria-label="Last time’s suggestion" data-testid="next-time">
      <strong>Last time's suggestion · {p.advice.headline}</strong>
      {listed.length > 0 && <ul className="advice-changes small">{listed.map((c, i) => <li key={i}>{text(c)}</li>)}</ul>}
      {otherBag && (() => {
        const trialBag = p.brew.inventoryId == null ? null : bags.find((b) => b.id === p.brew.inventoryId && b.status !== "finished") ?? null;
        const name = trialBag?.name ?? p.brew.coffee;
        if (p.brew.inventoryId == null) return <span className="small row wrap">It was brewed without a coffee from your Stash, so this trial applies only without one.
          {onPickBag && <button type="button" className="link small" onClick={() => onPickBag(null)} data-testid="next-time-pick-bag">Brew without a Stash coffee</button>}</span>;
        return <span className="small row wrap">It was for {name ?? "another coffee"}{trialBag ? "; choose that coffee to apply it." : ", which isn't in your Stash any more."}
          {trialBag && onPickBag && <button type="button" className="link small" onClick={() => onPickBag(trialBag.id)} data-testid="next-time-pick-bag">Use {trialBag.name}</button>}</span>;
      })()}
      {grinderDiffers && <span className="small">The grind change was for another grinder, so it isn't applied.</span>}
      {otherSetup && !grinderDiffers && <span className="small">Use the previous brew's gear to apply this trial.</span>}
      {!usable.length && p.advice.note && <p className="small" role="status">{p.advice.note}</p>}
      {previewLines.length > 0 && <ul className="advice-changes small" aria-label="Changes to this brew setup" data-testid="trial-preview">
        {previewLines.map((line) => <li key={line}>{line}</li>)}
      </ul>}
      <div className="row wrap">
        {ready && <button className="small-btn primary" onClick={apply} disabled={checking} data-testid="next-time-apply">{checking ? "Checking…" : technique ? "Try this technique" : "Apply"}</button>}
        <button className="small-btn" onClick={() => setHidden(true)}>Not now</button>
        <button className="small-btn link" onClick={() => act(async () => { await api.put(`/api/brews/${p.brewId}/suggestion`, { status: "dismissed" }); setHidden(true); })}>Dismiss</button>
      </div>
    </section>
  );
}

/**
 * After a trial rated higher. "Save to recipe" applies only the tested change to the recipe as it is (`recipeEditsFromTrial`:
 * the grind's step, the temperature, the tested ratio at the recipe's own amounts, a technique into the notes) and lists each
 * field before → after. "Save as a new recipe" keeps the brew's whole setup, coffee and pours as brewed.
 */
export function FollowUpCard({ f, brew, onDone }: { f: FollowUp; brew: Brew; onDone: () => void }) {
  const { recipes, gear, bags, reload, act } = useData();
  const temp = useTemp();
  const [waterUnit] = usePref<"g" | "oz">("waterUnit", "g");
  const recipe = recipes.find((x) => x.id === f.recipeId) ?? null;
  const roastLevel = bags.find((bag) => bag.id === brew.inventoryId)?.roastLevel ?? null;
  const grinder = gear.find((g) => g.id === brew.grinderId) ?? null;
  const recipeGrinder = recipe ? gear.find((g) => g.id === recipe.grinderId) ?? null : null;
  const technique = f.changes.some((c) => c.kind === "technique");
  const mine = recipe != null && recipe.mine !== false;
  const { edits, skipped } = recipe ? recipeEditsFromTrial(recipe, brew, f.changes, recipeGrinder) : { edits: [], skipped: [] };
  const done = (status: string) => api.put(`/api/brews/${f.fromBrewId}/suggestion`, { status });
  // One of Fellow's stays as it is: a change to what the Aiden runs is kept in a recipe of your own.
  const fixed = recipe != null && fellowsOwn(recipe.aidenProfile) && edits.some((e) => ["tempC", "doseG", "waterG", "pulses"].includes(e.field));
  const label = { grindSetting: "Grind", tempC: "Water temperature", doseG: "Coffee", waterG: brew.method === "espresso" ? "Yield" : "Water", pulses: "Pulses", filters: "Filter", notes: "Notes" } as const;
  const show = (e: TrialRecipeEdit, n: TrialRecipeEdit["from"]) => n == null || n === "" ? "—" : e.field === "filters" ? filtersWords(readFilters(n)) : e.field === "notes" ? String(n).split("\n").at(-1)
    : e.field === "pulses" ? String(n) : e.field === "grindSetting" ? fmtGrind(Number(n), recipeGrinder) : e.field === "tempC" ? temp.fmt(Number(n))
    : waterUnit === "oz" ? `${(Number(n) / G_PER_OZ).toFixed(1)} oz (${n} g)` : `${n} g`;
  // The server applies the change and marks the trial kept together; a repeat or a recipe changed since changes nothing.
  const saveToRecipe = () => act(async () => {
    if (!recipe) return;
    try {
      await api.post(`/api/brews/${brew.id}/follow-up/keep`, { edits });
    } finally {
      await reload(["recipes"]);
    }
    onDone();
  }, "Saved to the recipe");
  // A new recipe opens the editor with the brewed setup filled in (name it, check it, save); nothing is saved until then.
  const [drafting, setDrafting] = useState(false);
  const newRecipe: Partial<Recipe> = {
    name: recipe && fixed ? mineName(recipe.name, recipes.filter((r) => r.mine !== false).map((r) => r.name)) : recipe ? `${recipe.name} (adjusted)` : `${brew.coffee ?? brew.brewerName ?? "Brew"} (trial)`,
    brewerId: brew.brewerId, brewerName: brew.brewerName, method: brew.method, coffee: brew.coffee,
    doseG: brew.doseG, waterG: brew.waterG, tempC: brew.tempC, grindSetting: brew.grindSetting, preGround: brew.preGround || null, grindSize: brew.grindSize, grindTimeSec: brew.grindTimeSec,
    grinderId: brew.grinderId, grinderName: brew.grinderName, grindSecondary: brew.grindSecondary,
    steps: brewedSteps(brew.steps ?? [], brew.timeline),
    notes: [recipe?.notes, ...f.changes.filter((c) => c.kind === "technique").map((c) => c.text)].filter(Boolean).join("\n") || null,
    inventoryId: brew.inventoryId, roastLevel, waterId: brew.waterId, waterName: brew.waterName, filters: brew.filters, basket: brew.basket, puckPrep: brew.puckPrep, accessories: brew.accessories, targetSec: brew.targetSec,
    // What the shot was made into, as Re-brew carries it.
    drink: brew.drink ?? null, milkG: brew.milkG ?? null, milkType: brew.milkType ?? null,
  };
  if (!f.better) return <TrialDidNotHelp f={f} brew={brew} onDone={onDone} />;
  const setup = [preGroundWords(brew) ?? bladeWords(brew) ?? fmtGrind(brew.grindSetting, grinder), `${brew.doseG} g coffee / ${brew.waterG} g ${brew.method === "espresso" ? "yield" : "water"}`,
    brew.tempC != null && temp.fmt(brew.tempC), basketWords(brew.basket), prepWords(brew.puckPrep), brew.filters != null && filtersWords(brew.filters), roastLevel && `${roastLevel} roast`].filter(Boolean).join(" · ");
  return (
    <section className="card stack" data-testid="follow-up">
      <h3>Trial rated higher</h3>
      <p className="small">{fmtRating(f.before!)}★ → {fmtRating(f.after!)}★{technique ? " after trying the suggested technique." : ""}{recipe && edits.length && !fixed ? ` Keep ${edits.length === 1 ? "it" : "them"} in ${recipe.name}?` : ""}</p>
      {recipe && edits.length > 0 && <ul className="advice-changes small" data-testid="follow-up-edits">
        {edits.map((e) => <li key={e.field}>{label[e.field]}: {show(e, e.from)} → <strong>{show(e, e.to)}</strong></li>)}
      </ul>}
      {fixed && <p className="muted small">Fellow's own recipes can't be changed. Keep it as a recipe of your own.</p>}
      {recipe && edits.length > 0 && !fixed && <p className="muted small">Only {edits.length === 1 ? "this field changes" : "these fields change"}{edits.some((e) => e.field === "waterG") ? " (the pour steps scale with the water)" : recipe.aidenProfile ? " (the recipe's pours follow)" : ""}; the rest of {recipe.name} stays as it is.</p>}
      {recipe && !edits.length && !skipped.length && <p className="muted small">{recipe.name} already has this change.</p>}
      {skipped.includes("grind") && <p className="muted small">The grind change was on another grinder than the recipe's (or the recipe has no grind), so it isn't saved to the recipe.</p>}
      {!recipe && <p className="muted small">This brew has no recipe of yours; you can keep the whole setup as a new recipe.</p>}
      {drafting && <RecipeEditor recipe={null} initial={newRecipe} sourceNote="From the trial brew that rated higher: check the name and save." onClose={() => setDrafting(false)}
        onSaved={() => { void done("kept").then(() => { setDrafting(false); onDone(); }); }} />}
      <p className="muted small">A new recipe keeps the whole setup you brewed: {setup}.</p>
      <div className="row wrap">
        {mine && edits.length > 0 && !fixed && <button className="primary" onClick={saveToRecipe} data-testid="follow-up-save">Save to recipe</button>}
        <button className={fixed ? "primary" : undefined} onClick={() => setDrafting(true)} data-testid="follow-up-save-new">Save as a new recipe…</button>
        <button className="link" onClick={() => act(async () => { await done("declined"); onDone(); })}>No thanks</button>
      </div>
    </section>
  );
}

/** A trial that rated the same or lower: go back to the earlier setup next time (a suggestion Brew setup offers), or leave it. */
function TrialDidNotHelp({ f, brew, onDone }: { f: FollowUp; brew: Brew; onDone: () => void }) {
  const { act, recipes } = useData();
  const numeric = f.changes.some((c) => c.kind !== "technique");
  const worse = f.after! < f.before!;
  return (
    <section className="card stack" data-testid="follow-up-worse">
      <h3>Trial {worse ? "rated lower" : "didn't change the rating"}</h3>
      <p className="small">{fmtRating(f.before!)}★ → {fmtRating(f.after!)}★. {numeric
        ? "Go back to what you had next time, then try the other direction or another change."
        : "The technique didn't help this time; leave it out next time."}</p>
      <AidenPutBack recipe={recipes.find((r) => r.id === f.recipeId) ?? null} />
      <div className="row wrap">
        {numeric && <button className="primary" data-testid="follow-up-revert" onClick={() => act(async () => {
          await api.post(`/api/brews/${brew.id}/follow-up/revert`, {});
          onDone();
        }, "Brew setup will offer the earlier settings next time")}>Go back next time</button>}
        <button className="link" onClick={() => act(async () => {
          await api.put(`/api/brews/${f.fromBrewId}/suggestion`, { status: "declined" });
          onDone();
        })}>{numeric ? "Keep it" : "OK"}</button>
      </div>
    </section>
  );
}

/** Settings → Brewing → Brew suggestions: Brew improvement suggestions (per person, off by default). */
export function BrewAdviceSettings({ demo }: { demo: boolean }) {
  const { settings, saveSettings, act } = useData();
  const cfg = settings.brewAdvice;
  const [ai, setAi] = useState<boolean | null>(null);
  useEffect(() => { if (!demo) api.get<{ using: string }>("/api/ai").then((x) => setAi(x.using !== "none"), () => setAi(false)); }, [demo]);
  const usesAi = cfg.useAi && ai;
  const save = (patch: Partial<typeof cfg>) => act(() => saveSettings({ brewAdvice: { ...cfg, ...patch } }));
  const seg = (label: string, value: string | boolean, options: [string | boolean, string][], on: (v: any) => void) => <Seg big label={label} value={value} options={options} onChange={on} />;
  return (
    <section className="card stack" data-testid="brew-advice-settings">
      <CardHead title="Brew improvement suggestions" info={<>
        <p>After you log a brew, Brewlab suggests changes to grind, temperature, dose or technique based on how it tasted and how it went. Brew setup offers the change next time you brew that recipe. Recipes change only when you choose to save the change.</p>
        {cfg.enabled && <p>{cfg.when === "off" ? `Something's off when the brew is rated below ${fmtRating(cfg.belowRating)}★, or a tag points to a problem (sour, bitter, stalled, fast drawdown…).` : "You'll get a suggestion after every brew you log. The suggestion may be to keep your settings."}</p>}
        {cfg.enabled && !usesAi && <p>The rules of thumb suggest a coarser grind and cooler water for bitter or harsh brews, a finer grind and hotter water for sour brews or a fast drawdown, and a coarser grind and gentler pours when a brew stalls.</p>}
      </>}>
        <Switch aria-label="Brew improvement suggestions" checked={cfg.enabled} onChange={(v) => save({ enabled: v })} />
      </CardHead>
      {cfg.enabled && <>
        <div className="pref-row">
          <span>When</span>
          {seg("When to suggest", cfg.when, [["off", "When something's off"], ["always", "Every brew"]], (v) => save({ when: v }))}
        </div>
        {cfg.when === "off" && (
          <div className="pref-row">
            <span>Off when rated below</span>
            <select className="pref-select" aria-label="Something's off when rated below" value={cfg.belowRating} onChange={(e) => save({ belowRating: Number(e.target.value) })}>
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
