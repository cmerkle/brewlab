// Fellow Aiden: a recipe for one *is* its brew profile (owner's choice 2026-12-25), so the recipe editor's fields for it (water,
// ratio, bloom, pulses, temperatures) offer only what the Aiden takes, and there's no separate profile to make. Also sending a recipe
// (and its brew.link), importing a brew.link, and the Fellow account card in Settings → Brewing. All of it shows only when you can see
// a brewer that takes Aiden profiles (gear `profiles`). Sending goes through Fellow's private service (src/server/fellow.ts).
import { basketOn, basketWords as basketName, inMode, usedBasket, type BasketUsed } from "../../shared/basket";
import { useEffect, useRef, useState } from "react";
import { api, ApiError, type Gear, type Recipe } from "../api";
import { Switch, copyText, useData, useDemo, useTemp, cToF, FullScreen, Field, focusField, NumInput, TimeInput, CardHead } from "../ui";
import {
  aidenTitle, AIDEN_PROFILES, AIDEN_LIMITS, BASKETS, BASKET_METHOD, basketTemps, bothBaskets, eitherBasket, basketWords, basketOf, maxDose, pulseCount, recipeFingerprint, resizeTemps, recipeFromProfile, sameProfile, aidenProfileText, basketTemp, usualProfile,
  type AidenProfile, type AidenBasket, type RecipeAiden,
} from "../../shared/aiden";
import { httpUrl } from "../../shared/url";
import { aidenAmountsFor, aidenRatios, asAidenRecipe, type AidenRecipe } from "../../shared/aidenfit";
import { AIDEN_ML_PER_CUP, AIDEN_TANK_ML, BATCH_KEY, aidenAmounts, aidenWaterProblem, basketAt, basketRanges, coffeeFor, fitAidenWater, parseRanges, rangesText, type AidenWater } from "../../shared/aidenwater";
import { MetricCards } from "../cards";
import { RecipeEditor } from "./Recipes";
import { Seg } from "../parts";
import { useBasketNoun } from "./BasketSelect";
import { useFilterCatalog } from "./Filters";
import { fellowsOwn, mineName, ownName, recipeFromMachine } from "../../shared/aidensync";
import { AidenChanges, usePull, type useOnAidenNow } from "./AidenSync";

/** Brewers you can see that take Aiden profiles. */
export function useAidenBrewers(): Gear[] {
  const { gear } = useData();
  return gear.filter((g) => g.type === "brewer" && g.profiles === AIDEN_PROFILES);
}
export const takesAidenProfile = (r: Pick<Recipe, "brewerId">, brewers: Gear[]) => !!r.brewerId && brewers.some((b) => b.id === r.brewerId);

const steps = (r: { min: number; max: number; step: number }) => {
  const out: number[] = [];
  for (let v = r.min; v <= r.max + 1e-9; v += r.step) out.push(Math.round(v * 10) / 10);
  return out;
};
const TEMPS = steps(AIDEN_LIMITS.temperature);
/** A temperature choice: in °F with a decimal, so neighbouring half degrees (°C) never read the same. */
function useTempOption() {
  const temp = useTemp();
  return (c: number) => (temp.unit === "F" ? `${Math.round(cToF(c) * 10) / 10}°F` : temp.fmt(c));
}
/** Profile text (°C inside) in the person's unit. */
export function useProfileWords() {
  const opt = useTempOption();
  return (text: string) => text.replace(/(\d+(?:\.\d)?)°C/g, (_m, c) => opt(Number(c)));
}
const clamp = (n: number | null, r: { min: number; max: number }, d: number) => Math.min(r.max, Math.max(r.min, Math.round(n ?? d)));

type Account = { connected: boolean; email: string | null };
export function useFellowAccount() {
  const demo = useDemo();
  const [account, setAccount] = useState<Account | null>(null);
  // Not reached (offline, say): nothing is known about the account, which isn't the same as having none.
  const [unreached, setUnreached] = useState(false);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (demo) return;
    setUnreached(false);
    api.get<Account>("/api/aiden/account").then(setAccount, () => setUnreached(true));
  }, [demo, tries]);
  return { account, setAccount, demo: Boolean(demo), unreached: unreached && !account, retry: () => setTries((n) => n + 1) };
}

export const UNREACHED = "Brewlab couldn't be reached. Check your connection, then try again.";

/** Email + password for Fellow; tried before it's kept. */
/** `formId`: a sheet whose footer has the Connect button (it submits this form); `onBusy` tells it while that runs. */
export function ConnectFellow({ onConnected, idPrefix, formId, onBusy }: { onConnected: (a: Account & { devices: { name: string }[] }) => void; idPrefix: string; formId?: string; onBusy?: (busy: boolean) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const connect = async () => {
    if (busy) return;
    setBusy(true); onBusy?.(true); setError(null);
    try { onConnected(await api.put(`/api/aiden/account`, { email, password })); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(false); onBusy?.(false); }
  };
  return (
    <form id={formId} className={formId ? "group" : "stack"} data-testid="fellow-connect" onSubmit={(e) => { e.preventDefault(); void connect(); }}>
      <Field label="Fellow email" htmlFor={`${idPrefix}-email`}><input id={`${idPrefix}-email`} type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      <Field label="Password" htmlFor={`${idPrefix}-password`}><input id={`${idPrefix}-password`} type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
      {error && <p className="error" role="alert">{error}</p>}
      {!formId && <div className="row"><button type="submit" className="primary" disabled={busy || !email || !password}>{busy ? "Connecting…" : "Connect"}</button></div>}
      <p className="hint">The account you use in Fellow's app. Brewlab keeps it in a private file on your server (not in the database, exports or backups) and never shows the password again.</p>
    </form>
  );
}

/** Is this recipe's profile on the Aiden as it is now? */
export const onAiden = (a: RecipeAiden | null | undefined) => !!a?.deviceProfileId && !a.stale && !a.createPending;

/** Cold brew is one of the Aiden's own profiles (Guided Brew); Brewlab only makes hot ones. */
export const aidenCold = (method: string | null | undefined) => method === "coldbrew";

/**
 * Which basket, picked before the water (owner's choice 2026-12-25). `onPick` gets the basket and an amount on its dial: the same water
 * when it's there, else the nearest. Switching straight back gives back the water it was.
 */
function AidenBasketField({ basket, waterG, onPick, idPrefix, brewerId, used, onBasket }: { basket: AidenBasket; waterG: number; onPick: (k: AidenBasket, waterG: number) => void; idPrefix: string } & AidenBaskets) {
  const { settings, gear } = useData(), noun = useBasketNoun(brewerId);
  // The brewer's own list, a mode none of its baskets runs in (the machine still does), and one taken off it that this brew used.
  const its = gear.find((g) => g.id === brewerId)?.baskets?.filter((b) => b.mode) ?? [], kept = used && !basketOn(its, used) && (its.length || !stock(used)) ? used : null, own = kept ? null : inMode(its, basket, used);
  const list = [...(kept ? [{ id: "kept", name: `${basketName(kept)} (not on this brewer)`, mode: basket, b: kept as BasketUsed }] : []), ...its.map((b) => ({ id: b.id, name: basketName(b)!, mode: b.mode!, b: usedBasket(b) as BasketUsed })), ...(Object.keys(BASKETS) as AidenBasket[]).filter((k) => !its.some((b) => b.mode === k)).map((k) => ({ id: `mode-${k}`, name: BASKETS[k], mode: k, b: null as BasketUsed }))];
  const at = list.find((x) => kept ? x.id === "kept" : (own ? x.id === own.id : x.id === `mode-${basket}`)) ?? list[0], both = list.length === 2 && list[0].mode !== list[1].mode && list.every((x) => x.name.length <= 14);
  const choose = (id: string) => { const to = list.find((x) => x.id === id); if (!to || to.id === at.id) return; onBasket(to.b); pick(to.mode); };
  const moved = useRef<{ from: number; to: number } | null>(null);
  // Another amount picked since: there's nothing to go back to.
  useEffect(() => { if (moved.current && moved.current.to !== waterG) moved.current = null; }, [waterG]);
  const pick = (k: AidenBasket) => {
    if (k === basket) return;
    const fit = fitAidenWater(waterG, settings.aidenWater, k), was = moved.current, before = was?.to === waterG && fitAidenWater(was.from, settings.aidenWater, k)?.exact ? was.from : null;
    const to = before ?? (!fit || fit.exact ? waterG : fit.nearest.g);
    moved.current = before != null || Math.abs(to - waterG) < 0.05 ? null : { from: waterG, to };
    onPick(k, to);
  };
  return (
    <Field label={noun} htmlFor={`${idPrefix}-basket`}>
      {both ? <Seg big label={noun} id={`${idPrefix}-basket`} value={at.id} onChange={choose} options={list.map((x) => [x.id, x.name, { testId: `${idPrefix}-basket-${x.mode}` }] as const)} />
        : <select id={`${idPrefix}-basket`} value={at.id} onChange={(e) => choose(e.target.value)}>{list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}
    </Field>
  );
}

/** One of the two baskets it comes with (or none recorded), whatever they're called now: those have their own colours. */
const stock = (used: BasketUsed) => !used || ["single-serve", "batch"].includes(used.id ?? "") || Object.values(BASKETS).some((x) => x.toLowerCase() === used.name.trim().toLowerCase());
/** The filters that go in this basket, as its gear entry lists them; null when it lists none. */
function useBasketFilters(brewerId: string | null, basket: AidenBasket, used: BasketUsed): string | null {
  const { gear } = useData(), cat = useFilterCatalog();
  const fits = inMode(gear.find((g) => g.id === brewerId)?.baskets, basket, used)?.fits?.map((x) => cat?.shapes.find((s) => s.id === x)?.label).filter(Boolean);
  return fits?.length ? fits.join(" or ") : null;
}


/** An amount of water in a basket: the ratio it had, or the strongest the basket takes when that would be too much coffee, and the coffee for it. */
const amountsIn = (g: number, k: AidenBasket, ratio: number) => {
  const can = aidenRatios(g, k), r = can.includes(ratio) ? ratio : can[0];
  return { doseG: coffeeFor(g, r), ratio: r };
};

/** The basket, right under the brewer (it's the Aiden's dripper; owner's choice 2026-12-27): the filter under it and the water further down follow. */
type AidenBaskets = { brewerId: string | null; /** Which of its baskets, as recorded. */ used: BasketUsed; onBasket: (b: BasketUsed) => void };
export function AidenBasketPick({ recipe, onChange, idPrefix, ...its }: AidenBaskets & { recipe: Pick<AidenRecipe, "waterG" | "ratio" | "basket">; onChange: (doseG: number | null, waterG: number, basket: AidenBasket, ratio: number) => void; idPrefix: string }) {
  return <AidenBasketField basket={recipe.basket} waterG={recipe.waterG} idPrefix={idPrefix} {...its} onPick={(k, g) => { const a = amountsIn(g, k, recipe.ratio); onChange(a.doseG, g, k, a.ratio); }} />;
}

/**
 * Coffee and water for an Aiden, set like the machine is: an amount on its dial for the basket picked above and a half-step ratio; the coffee follows.
 * In Brew setup (`weighed`; owner's choice 2026-12-25) you can type the coffee you really use: the water and ratio stay, as they're what
 * the Aiden is set to, until either is picked again.
 */
export function AidenAmountFields({ recipe, cold, onChange, idPrefix, weighed = false, past = false, used = null, brewerId }: { brewerId: string | null; /** The basket picked, when it's one you added. */ used?: BasketUsed; recipe: Pick<AidenRecipe, "waterG" | "ratio" | "basket"> & { doseG: number | null }; cold: boolean;
  onChange: (doseG: number | null, waterG: number, basket: AidenBasket, ratio: number) => void; idPrefix: string; weighed?: boolean; /** The log: the brew is made. */ past?: boolean }) {
  const { settings, limits } = useData(), takes = useBasketFilters(brewerId, recipe.basket, used);
  const { waterG, doseG, ratio, basket } = recipe, all = aidenAmounts(settings.aidenWater, cold ? undefined : basket), max = maxDose(basket, cold), ratios = aidenRatios(waterG, basket);
  // More water at this ratio can be too much coffee: then the strongest ratio the basket takes.
  const setWater = (g: number) => {
    const k = basket;
    if (cold) { const most = maxDose(basketAt(g, basketOf(g), settings.aidenWater), true), d = doseG && coffeeFor(g, waterG / doseG); return onChange(d && most != null ? Math.min(most, d) : d, g, k, ratio); }
    const a = amountsIn(g, k, ratio);
    onChange(a.doseG, g, k, a.ratio);
  };
  const asks = coffeeFor(waterG, ratio), over = max != null && doseG != null && doseG > max;
  const typed = <Field label="Coffee (g)" htmlFor={`${idPrefix}-dose`} info={cold ? undefined : "Worked out from the water and the ratio. Type over it if you weigh out another amount: the Aiden keeps its settings."}>
    <NumInput id={`${idPrefix}-dose`} value={doseG} onChange={(n) => (n || weighed) && onChange(n && max != null && !weighed ? Math.min(max, n) : n, waterG, basket, ratio)} min={1} max={weighed ? limits?.doseG.max : max ?? undefined} decimals={1} />
  </Field>;
  return (
    <>
      <Field label="Water" htmlFor={`${idPrefix}-water`} info={`The amounts your Aiden can be set to (Settings → Brewing → Fellow Aiden)${cold ? "" : `, with the ${BASKETS[basket].toLowerCase()} basket`}.`}>
        <select id={`${idPrefix}-water`} value={waterG} onChange={(e) => setWater(Number(e.target.value))}>
          {all.map((a) => <option key={a.g} value={a.g}>{a.label}</option>)}
          {!all.some((a) => a.g === waterG) && <option value={waterG}>{waterG > 0 ? `${waterG} ml, not on the dial` : "Not set"}</option>}
        </select>
      </Field>
      {cold ? typed : <>
        <Field label="Ratio" htmlFor={`${idPrefix}-ratio`} info={max != null && ratios[0] > AIDEN_LIMITS.ratio.min ? `The batch basket takes at most ${max} g of coffee, so ${waterG} ml starts at 1:${ratios[0]}.` : undefined}>
          <select id={`${idPrefix}-ratio`} value={ratio} onChange={(e) => { const r = Number(e.target.value); onChange(coffeeFor(waterG, r), waterG, basket, r); }}>
            {ratios.map((r) => <option key={r} value={r}>1:{r}</option>)}
            {!ratios.includes(ratio) && <option value={ratio}>1:{ratio}</option>}
          </select>
        </Field>
        {weighed ? typed : <Field label="Coffee"><output id={`${idPrefix}-dose`} className="aiden-dose" htmlFor={`${idPrefix}-water ${idPrefix}-ratio`}>{doseG} g</output></Field>}
      </>}
      {over ? <p className="note" role="status" id="sd-aiden-amounts" data-testid="aiden-dose-note">Fellow's limit for the batch basket is {max} g of coffee; more can overflow.{past ? "" : " Use less to go on."}</p>
        : weighed && !cold && waterG > 0 && doseG != null && Math.abs(doseG - asks) >= 0.05 ? <p className="muted small hint" role="status" data-testid="aiden-weighed">The Aiden {past ? "asked" : "will ask"} for {asks} g. With {doseG} g {past ? "it brewed" : "this brews"} at 1:{Math.round((waterG / doseG) * 10) / 10}. <button type="button" className="link" onClick={() => onChange(asks, waterG, basket, ratio)}>Use {asks} g</button></p> : null}
      <p className="muted small hint" data-testid="aiden-basket">{used && !stock(used) ? `${used.name}, run as ${BASKETS[basket].toLowerCase()}` : used?.name ?? BASKETS[basket]}{takes ? `: ${takes}` : ""}{max != null ? `, at most ${max} g of coffee` : ""}.</p>
    </>
  );
}

function TempSelect({ id, value, onChange }: { id: string; value: number; onChange: (c: number) => void }) {
  const opt = useTempOption();
  return <select id={id} value={value} onChange={(e) => onChange(Number(e.target.value))}>{TEMPS.map((v) => <option key={v} value={v}>{opt(v)}</option>)}</select>;
}

/** One basket's pulses: how many (1 = one pour), how far apart, and each one's temperature when they differ. */
function PulseFields({ k, p, set, idPrefix, each }: { k: AidenBasket; p: AidenProfile; set: (patch: Partial<AidenProfile>) => void; idPrefix: string; /** A temperature per pulse. */ each: boolean }) {
  const n = pulseCount(p, k), temps = p[`${k}PulseTemperatures`];
  const count = (m: number) => set({ [`${k}PulsesEnabled`]: true, [`${k}PulsesNumber`]: m, [`${k}PulseTemperatures`]: resizeTemps(p[`${k}PulsesEnabled`] ? temps : temps.slice(0, 1), m, p.bloomTemperature) } as Partial<AidenProfile>);
  return (
    <>
      <Field label="Pulses" htmlFor={`${idPrefix}-${k}-n`} info="How many times it pours after the bloom. It splits the rest of the water equally.">
        <select id={`${idPrefix}-${k}-n`} value={n} onChange={(e) => count(Number(e.target.value))}>
          {steps(AIDEN_LIMITS.pulses).map((v) => <option key={v} value={v}>{v === 1 ? "1 (one pour)" : v}</option>)}
        </select>
      </Field>
      {n > 1 && <Field label="Time between pulses" htmlFor={`${idPrefix}-${k}-int`}>
        <TimeInput id={`${idPrefix}-${k}-int`} value={p[`${k}PulsesInterval`]} min={AIDEN_LIMITS.interval.min} max={AIDEN_LIMITS.interval.max}
          onChange={(v) => set({ [`${k}PulsesInterval`]: clamp(v, AIDEN_LIMITS.interval, 25) } as Partial<AidenProfile>)} />
      </Field>}
      {each && temps.slice(0, n).map((t, i) => (
        <Field key={i} label={n === 1 ? "Pour temperature" : `Pulse ${i + 1} temperature`} htmlFor={`${idPrefix}-${k}-t${i}`}>
          <TempSelect id={`${idPrefix}-${k}-t${i}`} value={t} onChange={(c) => set({ [`${k}PulseTemperatures`]: temps.map((x, j) => (j === i ? c : x)) } as Partial<AidenProfile>)} />
        </Field>
      ))}
    </>
  );
}

/**
 * How the Aiden brews the recipe, in place of its steps: the bloom, the pulses and the temperature. The other basket follows the one
 * this recipe's water uses until it's set on its own.
 */
export function AidenProgramFields({ p, onChange, waterG, basket: own, idPrefix, logged = false }: { /** A brew that was made: only the basket it used. */ logged?: boolean; p: AidenProfile; onChange: (p: AidenProfile) => void; waterG: number; basket: AidenBasket; idPrefix: string }) {
  const other: AidenBasket = own === "ss" ? "batch" : "ss", either = eitherBasket(waterG, own);
  const pulses = (q: AidenProfile, k: AidenBasket) => JSON.stringify([pulseCount(q, k), pulseCount(q, k) > 1 ? q[`${k}PulsesInterval`] : 0, q[`${k}PulseTemperatures`].slice(0, pulseCount(q, k))]);
  const [own2, setApart] = useState(() => pulses(p, "ss") !== pulses(p, "batch"));
  const apart = own2 && !either;
  const temps = [...basketTemps(p, own), ...(logged ? [] : basketTemps(p, other))];
  const [each, setEach] = useState(() => temps.some((t) => t !== temps[0]));
  const set = (patch: Partial<AidenProfile>) => { const q = { ...p, ...patch }; onChange(apart ? q : bothBaskets(q, own)); };
  const all = (c: number): Partial<AidenProfile> => ({ bloomTemperature: c, ssPulseTemperatures: p.ssPulseTemperatures.map(() => c), batchPulseTemperatures: p.batchPulseTemperatures.map(() => c) });
  return (
    <>
      <h3 className="group-title">{logged ? "Aiden profile" : "How the Aiden brews it"}</h3>
      <div className="group" data-testid="aiden-program">
        {!each && <Field label="Temperature" htmlFor={`${idPrefix}-temp`}><TempSelect id={`${idPrefix}-temp`} value={basketTemp(p, own)} onChange={(c) => set(all(c))} /></Field>}
        <Field label="Bloom" htmlFor={`${idPrefix}-bloom`}>
          <Switch id={`${idPrefix}-bloom`} checked={p.bloomEnabled} onChange={(v) => set({ bloomEnabled: v })} />
        </Field>
        {p.bloomEnabled && <>
          <Field label="Bloom water" htmlFor={`${idPrefix}-bratio`}>
            <select id={`${idPrefix}-bratio`} value={p.bloomRatio} onChange={(e) => set({ bloomRatio: Number(e.target.value) })}>
              {steps(AIDEN_LIMITS.bloomRatio).map((v) => <option key={v} value={v}>{v}× · {Math.round((waterG / p.ratio) * v)} g</option>)}
            </select>
          </Field>
          <Field label="Bloom time" htmlFor={`${idPrefix}-bdur`}>
            <TimeInput id={`${idPrefix}-bdur`} value={p.bloomDuration} min={AIDEN_LIMITS.bloomDuration.min} max={AIDEN_LIMITS.bloomDuration.max} onChange={(v) => set({ bloomDuration: clamp(v, AIDEN_LIMITS.bloomDuration, 30) })} />
          </Field>
          {each && <Field label="Bloom temperature" htmlFor={`${idPrefix}-btemp`}><TempSelect id={`${idPrefix}-btemp`} value={p.bloomTemperature} onChange={(c) => set({ bloomTemperature: c })} /></Field>}
        </>}
        <PulseFields k={own} p={p} set={set} idPrefix={idPrefix} each={each} />
        <button type="button" className="link" data-testid="aiden-each-temp" onClick={() => { if (each) set(all(basketTemp(p, own))); setEach(!each); }}>{each ? "Use one temperature" : "Temperature by pour"}</button>
      </div>
      {logged ? null : apart ? <>
        <h3 className="group-title">If you brew it in the {BASKETS[other].toLowerCase()} basket</h3>
        <div className="group" data-testid="aiden-other-basket">
          <PulseFields k={other} p={p} set={set} idPrefix={idPrefix} each={each} />
          <button type="button" className="link" onClick={() => { setApart(false); onChange(bothBaskets(p, own)); }}>Use the same for both baskets</button>
        </div>
      </> : either ? <p className="hint" data-testid="aiden-either">Fellow doesn't say which basket's pulses the Aiden uses for a batch of {waterG} ml, so both baskets get these.</p>
        : <p className="hint">The {BASKETS[other].toLowerCase()} basket brews it the same way. <button type="button" className="link" data-testid="aiden-apart" onClick={() => setApart(true)}>Set it separately</button></p>}
    </>
  );
}

/** What fitting a recipe to the Aiden changed. */
export function AidenFitNotes({ notes }: { notes: string[] }) {
  const words = useProfileWords();
  return notes.length ? <div className="note" role="status" data-testid="aiden-fit"><p>Changed to fit the Aiden:</p><ul>{notes.map((n, i) => <li key={i}>{words(n)}</li>)}</ul></div> : null;
}

/** The program one brew runs on the Aiden: kept with the brew, so the machine's screen and the log say the same thing. */
export interface AidenRun { profile: AidenProfile; /** It's on the Aiden (as last sent), not to be entered by hand. */ ready: boolean; deviceName: string | null }

/** Brew setup for an Aiden, in place of the pours (the Aiden does those): how it will brew, and whether the recipe is on it. */
export function AidenSetupCard({ recipe, theirs, cold, basket: k, program, onIt, asks, blocked, connected, now: there, onSend, onSkip, onTake }: {
  recipe: Recipe | null; theirs: boolean; cold: boolean; /** The one this brew uses. */ basket: AidenBasket;
  /** What this brew runs (programFor). */ program: AidenProfile | null; /** That's what is on the Aiden now. */ onIt: boolean;
  /** This brew runs another program than the recipe's own. */ asks: boolean; /** The amounts can't be brewed: nothing goes on. */ blocked: boolean; connected: boolean;
  /** The Aiden looked at just now: the recipe changed or was removed there. */ now?: ReturnType<typeof useOnAidenNow>;
  onSend: () => void; onSkip: () => void; onTake?: (r: Recipe) => void;
}) {
  const opt = useTempOption();
  const a = recipe?.aidenProfile, on = onAiden(a), mine = !!recipe && !theirs && !cold;
  // A brew.link gives the recipe as it is, not as changed for this brew.
  const link = asks ? null : httpUrl(a?.link);
  const now = a && on ? basketTemp(a.profile, k) : null, wants = program ? basketTemp(program, k) : null;
  const device = a?.deviceName ?? "your Aiden";
  const { pull, busy } = usePull();
  const [problem, setProblem] = useState<string | null>(null);
  const gone = there?.state === "gone", moved = (there?.state === "aiden" || there?.state === "both") && !!there.there;
  const where = cold ? "Cold brew uses the Aiden's own Cold Brew profile, so there's nothing to send."
    : !recipe ? "Save this as a recipe to send it to your Aiden."
    : theirs ? (link ? "Open this recipe's brew.link to add it to your Aiden." : asks ? "This brew changes the recipe: the next screen has the settings to enter on your Aiden." : "The next screen has this recipe's settings to enter on your Aiden. Copy the recipe to your own to send it.")
    : gone ? `This recipe isn't on ${device} any more.`
    : moved ? `This recipe was changed on ${device}.`
    : onIt ? <>“{a!.profile.title}” is on {device}.</>
    : on && a!.oneOff && !asks ? `${device} still has the settings you changed for an earlier brew. Update it to go back to the recipe's.`
    : on ? `${device} isn't set for this brew.`
    : a?.deviceProfileId ? "The recipe has changed since it was sent to your Aiden."
    : "This recipe isn't on your Aiden yet.";
  return (
    <section className="card stack" data-testid="aiden-setup">
      <h3 className="eyebrow">Fellow Aiden</h3>
      <p>{where}</p>
      {moved && a && <AidenChanges from={usualProfile(a)} to={there!.there!} takes={onTake ? recipe : null} />}
      {problem && <p className="error" role="alert">{problem}</p>}
      {!moved && !cold && program && <p className="muted small" data-testid="aiden-setup-program">{BASKETS[k]} basket: {basketWords(program, k).replace(/^./, (c) => c.toLowerCase())}, at {[...new Set(basketTemps(program, k))].map(opt).join(", ")}.</p>}
      {mine && asks && !onIt && !moved && !gone && <p className="note" data-testid="aiden-temp-note">{now != null && wants != null && Math.abs(now - wants) > 0.25 ? `The Aiden is set to ${opt(now)}, this brew says ${opt(wants)}. ` : ""}{connected ? "Sending changes this recipe on your Aiden. Brewlab keeps the recipe as it is, and the next time you brew it, Brew setup offers to put it back." : "Enter this brew's settings on the Aiden (the next screen lists them)."}</p>}
      <div className="row wrap">
        {theirs && !cold && link && <a className="button" href={link} target="_blank" rel="noreferrer">Open brew.link</a>}
        {mine && moved && onTake && <button type="button" data-testid="aiden-setup-take" disabled={busy} onClick={async () => { const r = await pull(recipe, there!.there!); if (typeof r === "string") setProblem(r); else { setProblem(null); onTake(r); } }}>Update recipe</button>}
        {mine && !onIt && !connected && !blocked && <button type="button" data-testid="aiden-card-send" onClick={onSend}>Send to Aiden…</button>}
        {mine && !onIt && connected && !blocked && <button type="button" className="link" data-testid="aiden-skip" onClick={onSkip}>{on && !gone ? "Brew with what's on it" : "Continue without sending"}</button>}
      </div>
    </section>
  );
}

/** "340 ml", "6½ cups": the number and its unit. */
const dialParts = (label: string) => { const m = /^(\S+) (.+)$/.exec(label); return { value: m?.[1] ?? label, unit: m?.[2] }; };
/** What to do at the machine, instead of the timer: the Aiden pours by itself. */
export function AidenBrewScreen({ run, cold, basket, used = null, brewerId, name, dose, water, grind, blade = "", ground = false, grinderName, filter = null, onResend }: {
  /** The coffee filter(s) picked, in words. */ filter?: string | null;
  run: AidenRun | null; cold: boolean; basket: AidenBasket; brewerId: string | null; used?: BasketUsed;
  name: string; dose: number; water: number; grind: string; /** On a blade grinder: bladeHow. */ blade?: string; grinderName: string | null; /** Bought ground: weigh it, don't grind it. */ ground?: boolean;
  /** Send it again (removed on the Aiden since). */ onResend?: () => void;
}) {
  const { settings } = useData(), noun = useBasketNoun(brewerId).toLowerCase(), takes = useBasketFilters(brewerId, basket, used);
  const words = useProfileWords();
  const { label, max, blocked } = aidenAmountsFor(dose, water, null, settings.aidenWater, basket, cold);
  const profile = cold ? null : run?.profile ?? null, ready = !!run?.ready;
  const suggests = profile ? coffeeFor(water, profile.ratio) : dose;
  const single = basket === "ss";
  if (blocked) return (
    <div className="stack" data-testid="aiden-brew">
      <p className="note" role="alert">{water > AIDEN_TANK_ML ? `${water} ml is more than the Aiden's ${AIDEN_TANK_ML} ml tank holds.` : `${dose} g is more than the batch basket's ${max} g limit and can overflow.`} Go back and brew less.</p>
    </div>
  );
  return (
    <div className="stack" data-testid="aiden-brew">
      <MetricCards label="At the Aiden" tiles={[
        { key: "dose", label: "Coffee", value: String(dose), unit: "g" },
        { key: "water", label: "Water", ...dialParts(label) },
      ]} />
      {!ready && profile && (
        <section className="card stack" data-testid="aiden-by-hand">
          <p>First, the recipe. Unless your Aiden already has it, add a profile there or in Fellow's app with these settings:</p>
          <p className="pre-line small">{words(aidenProfileText(profile))}</p>
        </section>
      )}
      <section className="card">
        <ol className="aiden-do">
          {ground ? <li>Weigh <b>{dose} g</b> of ground coffee.</li> : <li>Grind <b>{dose} g</b>{grind && !blade ? <> at <b>{grind}</b></> : null}{grinderName ? ` on ${grinderName}` : ""}{blade ? <> <b>{blade}</b></> : null}.</li>}
          <li>Put {filter ?? takes ? <b>{filter ?? takes}</b> : "the filter"} and the coffee in the {stock(used) ? (single ? "green " : "blue ") : ""}<b>{!used || Object.values(BASKETS).includes(used.name) ? BASKETS[basket].toLowerCase() : used.name}</b> {noun}.</li>
          <li>Turn the shower head to <b>{single ? "one green dot" : "three blue dots"}</b>.</li>
          <li>Fill the tank with at least {water} ml, and put {single ? `a mug that holds ${water} ml under the basket` : "the carafe in place with its lid on"}.</li>
          <li>On {run?.deviceName ?? "the Aiden"}, open <b>Guided Brew</b>. Set the quantity to <b>{label}</b> and {cold ? <>choose <b>Cold Brew</b></>
            : <>choose the profile <b>{profile?.title ?? name}</b></>}.</li>
          <li>Press the dial to start. The Aiden pours by itself and shows the time left.</li>
        </ol>
        {ready && onResend && <p className="small muted">It isn't there? <button type="button" className="link" data-testid="aiden-resend" onClick={onResend}>Send it again</button></p>}
      </section>
      {Math.abs(suggests - dose) >= 0.5 && <p className="note" data-testid="aiden-ratio-note">The Aiden is set to 1:{profile!.ratio}, so it will ask for {suggests} g of coffee. Use your {dose} g.</p>}
      <p className="hint">Tap <b>Log brew</b> when it's done. You can leave the app meanwhile: this screen is kept for three hours.</p>
    </div>
  );
}

/** After a trial that didn't help: the Aiden still has its settings; put the recipe's own back. */
export function AidenPutBack({ recipe }: { recipe: Recipe | null }) {
  const [open, setOpen] = useState(false);
  const a = recipe?.aidenProfile;
  if (!recipe || recipe.owner || !a?.oneOff) return null;
  return (
    <>
      <p className="small" data-testid="aiden-put-back">Your Aiden still has the trial's settings. <button type="button" className="link" onClick={() => setOpen(true)}>Put the recipe's own back</button> now, or Brew setup offers it next time.</p>
      {open && <AidenSendSheet recipe={recipe} auto onClose={() => setOpen(false)} onSent={() => setOpen(false)} />}
    </>
  );
}

/** Settings: the amounts the dial offers with one basket. */
function AidenAmountsInput({ k, w, save }: { k: AidenBasket; w: AidenWater; save: (patch: Partial<AidenWater>) => void }) {
  const key = w.units, by = basketRanges(w), shown = rangesText(by[k]);
  const [text, setText] = useState(shown);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setText(shown); setError(null); }, [shown]);
  const commit = () => {
    if (text === shown) return setError(null);
    const r = parseRanges(text), max = k === "ss" ? AIDEN_LIMITS.singleServeMaxG : AIDEN_TANK_ML;
    if (!r) return setError('Write each range like "150–450 by 10", separated by commas.');
    if (r.some((x) => x.to * (key === "cups" ? w.mlPerCup ?? AIDEN_ML_PER_CUP : 1) > max)) return setError(k === "ss" ? `The single-serve basket takes up to ${max} ml, so no amount can be larger.` : `The Aiden's tank holds ${max} ml, so no amount can be larger.`);
    // Both are saved, so a list from before each basket had its own is split once.
    const patch = { [key]: by.ss, [BATCH_KEY[key]]: by.batch, [k === "ss" ? key : BATCH_KEY[key]]: r }, problem = aidenWaterProblem({ ...w, ...patch });
    if (problem) return setError(problem);
    setError(null); save(patch);
  };
  const id = k === "ss" ? "aw-list" : "aw-list-batch";
  return (
    <>
      <Field label={`${BASKETS[k]} amounts (${key})`} htmlFor={id} info={k === "ss" ? "The amounts the Aiden's dial offers with each basket, in these units. Brewlab fits a brew's water to them. Fellow doesn't publish the list, so these come from owners' reports: change them if your Aiden shows others." : undefined}>
        <input id={id} autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); }} />
      </Field>
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}

/** Settings: whether the Aiden's screen is in ml or cups, and the amounts its dial offers. */
function AidenWaterSettings() {
  const { settings, saveSettings, act } = useData();
  const w = settings.aidenWater, key = w.units;
  const [cupProblem, setCupProblem] = useState<string | null>(null);
  const save = (patch: Partial<typeof w>) => void act(() => saveSettings({ aidenWater: { ...w, ...patch } }));
  const own = w[key] != null || w[BATCH_KEY[key]] != null || (key === "cups" && w.mlPerCup != null);
  return (
    <div className="stack" data-testid="aiden-water-settings">
      <div className="pref-row">
        <label htmlFor="aw-units">Units on the Aiden</label>
        <select id="aw-units" className="pref-select" value={key} onChange={(e) => save({ units: e.target.value as typeof key })}>
          <option value="ml">Precise (ml)</option>
          <option value="cups">Cups</option>
        </select>
      </div>
      {(Object.keys(BASKETS) as AidenBasket[]).map((k) => <AidenAmountsInput key={`${key}-${k}`} k={k} w={w} save={save} />)}
      {key === "cups" && <div className="pref-row"><label htmlFor="aw-cup">One cup (ml)</label>
        <NumInput id="aw-cup" className="short" value={w.mlPerCup ?? AIDEN_ML_PER_CUP} min={50} max={500} decimals={1} onChange={(n) => { if (n == null || n < 50 || n > 500) return;
          const problem = aidenWaterProblem({ ...w, mlPerCup: n });
          setCupProblem(problem);
          if (!problem && n !== (w.mlPerCup ?? AIDEN_ML_PER_CUP)) save({ mlPerCup: n });
        }} /></div>}
      {key === "cups" && cupProblem && <p className="error" role="alert" data-testid="aw-cup-problem">{cupProblem} The cup size wasn't changed.</p>}
      {own && <div><button type="button" className="link" onClick={() => save({ [key]: null, [BATCH_KEY[key]]: null, ...(key === "cups" ? { mlPerCup: null } : {}) })}>Use the default amounts</button></div>}
    </div>
  );
}

/** Settings → Brewing: your Fellow account (only when you have an Aiden). */
export function FellowAccountCard() {
  const brewers = useAidenBrewers();
  const { account, setAccount, demo, unreached, retry } = useFellowAccount();
  const [devices, setDevices] = useState<string[] | null>(null);
  const [importing, setImporting] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!brewers.length) return null;
  const test = async () => {
    setTesting(true); setError(null);
    try { setDevices((await api.post<{ devices: { name: string }[] }>("/api/aiden/account/test")).devices.map((d) => d.name)); }
    catch (e: any) { setError(e.message); }
    finally { setTesting(false); }
  };
  const disconnect = async () => {
    if (!confirm("Disconnect your Fellow account? Profiles already on your Aiden and their brew.links stay.")) return;
    setAccount(await api.del<Account>("/api/aiden/account")); setDevices(null);
  };
  return (
    <section className="card stack" data-testid="fellow-account">
      <CardHead title="Fellow Aiden" info={<>
        <p>Pick your Aiden as a recipe's brewer, then <b>Save and send to Aiden</b> in the recipe. Brewlab saves it to your Aiden and gives you its brew.link to share or open in Fellow's app.</p>
        <p>Fellow only makes brew.links for profiles saved on an Aiden, so this needs your Fellow account. It uses Fellow's own (unofficial, undocumented) service, which Fellow can change at any time; if it stops working, <b>Copy settings as text</b> still works.</p>
      </>} sub="Send recipes to your Aiden and get their brew.links." />
      {demo ? <p className="muted">Not available in the demo.</p>
        : unreached ? <p className="error" role="alert" data-testid="fellow-unreached">{UNREACHED} <button type="button" className="link" onClick={retry}>Try again</button></p>
        : !account ? <p className="muted">Loading…</p>
        : account.connected ? (
          <>
            <p>Connected as <b>{account.email}</b>{devices ? <> · {devices.length ? devices.join(", ") : "no Aiden on this account yet"}</> : null}</p>
            {error && <p className="error" role="alert">{error}</p>}
            <div className="row wrap">
              <button onClick={test} disabled={testing}>{testing ? "Checking…" : "Check connection"}</button>
              <button onClick={() => setImporting(true)}>Import a brew.link…</button>
              <button className="danger" onClick={disconnect}>Disconnect</button>
            </div>
          </>
        ) : (
          <>
            <ConnectFellow idPrefix="fa" onConnected={(a) => { setAccount(a); setDevices(a.devices.map((d) => d.name)); }} />
            <div className="row"><button className="link" onClick={() => setImporting(true)}>Import a brew.link…</button></div>
          </>
        )}
      <AidenWaterSettings />
      {importing && <ImportBrewLink onClose={() => setImporting(false)} />}
    </section>
  );
}

/** A brew.link with Copy, Share and Open. */
function LinkPanel({ a, recipeName }: { a: RecipeAiden; recipeName: string }) {
  const { toast } = useData();
  const link = httpUrl(a.link);
  if (!link) return null;
  const copy = async () => { if (await copyText(link)) toast("brew.link copied"); else toast("Couldn't copy. Press and hold the link to copy it.", "err"); };
  const share = () => navigator.share?.({ title: `${recipeName} (Fellow Aiden)`, url: link }).catch(() => {});
  return (
    <section className={`card stack aiden-link${a.stale ? " stale" : ""}`} data-testid="aiden-link">
      <div className="muted small">brew.link</div>
      <a className="aiden-url" href={link} target="_blank" rel="noreferrer">{link.replace(/^https:\/\//, "")}</a>
      <div className="row wrap">
        <button className="primary" onClick={copy}>Copy</button>
        {typeof navigator.share === "function" && <button onClick={share}>Share</button>}
        <a className="button" href={link} target="_blank" rel="noreferrer">Open</a>
      </div>
      <p className="hint">
        {a.linkPending ? `The recipe was saved on ${a.deviceName ?? "your Aiden"}, but its new link wasn't made. Make the brew.link to finish (it won't add a second copy).`
          : a.stale ? "You've changed the recipe since this link was made. Update it to send the changes to your Aiden and get a new link."
          : a.deviceProfileId ? `Also saved on ${a.deviceName ? `your Aiden "${a.deviceName}"` : "your Aiden"} as "${a.profile.title}". Opening the link on a phone with Fellow's app adds it to any Aiden.`
          : "The link this recipe was imported from. Opening it on a phone with Fellow's app adds it to an Aiden."}
      </p>
    </section>
  );
}

/** Names a copy can't have: your recipes', and what's on the Aiden (names are unique there). Only your recipes' when it doesn't answer soon. */
export async function takenNames(recipes: Recipe[]): Promise<string[]> {
  const yours = recipes.filter((x) => x.mine !== false).map((x) => x.name);
  const there = await Promise.race([
    api.get<{ profiles: { name: string }[] }>("/api/aiden/profiles").then((l) => l.profiles.map((p) => p.name), () => []),
    new Promise<string[]>((go) => setTimeout(() => go([]), 3000)),
  ]);
  return [...yours, ...there];
}
/** Fellow's own recipes stay as they are: a change is offered as a copy of the person's. */
export const askFellowsCopy = (name: string) => confirm(`Fellow's own recipes can't be changed. Save your version as “${name}”?`);
/** A brew that changes one of Fellow's. */
export const changesFellows = (r: Recipe, run: { profile: AidenProfile; usual: AidenProfile }) => fellowsOwn(r.aidenProfile) && !sameProfile(run.usual, run.profile);

/**
 * Puts a recipe on the Aiden and makes its brew.link. Nothing is edited here (that's the recipe): it starts by itself when it was asked
 * for (`auto`) and there's nothing to decide, and otherwise says what's needed: an account, which Aiden, or changes to look at first.
 */
export function AidenSendSheet({ recipe, onClose, onSent, run = null, auto = false, seen = null, copyAs: asked = null, onCopied }: { recipe: Recipe; onClose: () => void;
  /** Brew setup: this brew's program, and the recipe's own (kept, when they differ, to put back later). */ run?: { profile: AidenProfile; usual: AidenProfile; basket: AidenBasket } | null;
  /** The name asked about for a copy of one of Fellow's, changed for this brew. */ copyAs?: string | null;
  /** That copy was saved: the brew goes on with it. */ onCopied?: (r: Recipe) => void;
  auto?: boolean; /** What was changed on the Aiden, seen before choosing to replace it. */ seen?: AidenProfile | null; /** Go on once it is on the Aiden, with what that is. */ onSent?: (r: Recipe, sent: AidenProfile) => void }) {
  const { reload, toast, settings, recipes } = useData();
  const { account, setAccount, demo, unreached, retry } = useFellowAccount();
  const words = useProfileWords();
  const [saved, setSaved] = useState<RecipeAiden | null>(recipe.aidenProfile ?? null);
  // The recipe as the Aiden brews it, worked out once: sending saves it, and must not change what this says.
  // One of Fellow's, changed: added as the person's own, under its own name.
  // Changed in Brew setup, it's a recipe of its own, and Fellow's stays in Brewlab too.
  const [taken] = useState(() => recipes.filter((x) => x.mine !== false && x.id !== recipe.id).map((x) => x.name));
  const [copyAs] = useState(() => (run && changesFellows(recipe, run) ? asked ?? mineName(recipe.name, taken) : null));
  const id = useRef(recipe.id);
  const [mine, setMine] = useState(() => copyAs ?? ownName(recipe, taken));
  const [fit] = useState(() => asAidenRecipe({ ...recipe, name: mine ?? recipe.name }, recipe.aidenProfile, settings.aidenWater));
  const [asOwn] = useState(mine);
  const named = (x: AidenProfile) => (asOwn ? { ...x, title: aidenTitle(asOwn) } : x);
  const usual = named((copyAs ? run!.profile : run?.usual) ?? fit.profile!), p = named(run?.profile ?? usual), oneOff = !sameProfile(usual, p);
  const [notes, setNotes] = useState(fit.notes);
  const [devices, setDevices] = useState<{ id: string; name: string }[] | null>(null);
  const [deviceId, setDeviceId] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  // What a tap brings up is scrolled to (and its first field focused).
  const sheet = useRef<HTMLDivElement>(null);
  const [reveal, setReveal] = useState<{ what: "connect" | "device" | "link" | "error" | "pending" | "conflict" } | null>(null);
  useEffect(() => {
    const el = reveal && sheet.current?.querySelector<HTMLElement>(`[data-reveal="${reveal.what}"]`);
    if (!el) return;
    if (reveal.what === "connect" || reveal.what === "device") focusField(el.querySelector<HTMLElement>("input, select"), { preventScroll: true });
    el.scrollIntoView({ block: "center" });
  }, [reveal]);
  const openConnect = () => { wanted.current = true; setConnecting(true); setReveal({ what: "connect" }); };
  const same = !!saved && sameProfile(saved.profile, p) && !notes.length && !mine;

  // The recipe as this sheet read it: a change made somewhere else since is never written over.
  const rev = useRef(recipe.updatedAt), wrote = useRef(false);
  const save = async () => {
    if (same && !!saved.oneOff === oneOff) return;
    if (copyAs && id.current === recipe.id) {
      const x = recipeFromMachine({ name: copyAs, profile: p, cold: null }, run!.basket, settings.aidenWater, recipe);
      if (!x) throw new ApiError("No amount on your Aiden's dial suits its ratio.", 400, null);
      const body = { ...recipe, ...x, favorite: false };
      const r = await api.post<Recipe>("/api/recipes", { ...body, aiden: { profile: p, fromRecipe: recipeFingerprint(body) } });
      id.current = r.id; rev.current = r.updatedAt; wrote.current = true;
      setSaved(r.aidenProfile ?? null); setNotes([]); setMine(null);
      await reload(["recipes"]);
      return onCopied?.(r);
    }
    const body = { ...recipe, ...(asOwn ? { name: asOwn } : {}), ...(notes.length ? { doseG: fit.doseG, waterG: fit.waterG, tempC: fit.tempC, method: fit.method, steps: fit.steps } : {}) };
    const aiden = { profile: p, ...(oneOff ? { oneOff: usual } : {}), fromRecipe: recipeFingerprint(body) }, ifUpdatedAt = rev.current;
    // The recipe and what the Aiden runs are one thing: what had to change for it (listed above the button) is saved in the recipe too.
    const r = notes.length || mine ? await api.put<Recipe>(`/api/recipes/${id.current}`, { ...body, aiden, ifUpdatedAt }) : await api.put<Recipe>(`/api/recipes/${id.current}/aiden`, { ...aiden, ifUpdatedAt });
    rev.current = r.updatedAt; wrote.current = true;
    setSaved(r.aidenProfile ?? null); setNotes([]); setMine(null);
  };
  // Changed on the Aiden as well: which one stays is the person's choice.
  const [conflict, setConflict] = useState<AidenProfile | null>(null);
  const { pull, busy: pulling } = usePull();
  const send = async (retryCreate = false, replace: AidenProfile | null = seen) => {
    setBusy(true); setError(null); setConflict(null);
    try {
      await save();
      const out = await api.post<{ recipe: Recipe; deviceName: string; sent: AidenProfile }>(`/api/aiden/recipes/${id.current}/send`, { expect: p, ...(deviceId ? { deviceId } : {}), ...(retryCreate ? { retryCreate } : {}), ...(replace ? { overwrite: replace } : {}) });
      setSaved(out.recipe.aidenProfile ?? null); setDevices(null);
      await reload(["recipes"]);
      toast(`Sent to ${out.deviceName}; brew.link ready`);
      rev.current = out.recipe.updatedAt;
      if (onSent) onSent(out.recipe, out.sent); else setReveal({ what: "link" });
    } catch (e: any) {
      if (e instanceof ApiError && e.body?.onAiden) { if (e.body.updatedAt) rev.current = e.body.updatedAt; setConflict(e.body.onAiden); setReveal({ what: "conflict" }); return void reload(["recipes"]).catch(() => {}); }
      setError(e instanceof ApiError ? e.message : UNREACHED); setReveal({ what: "error" });
      if (wrote.current || (e instanceof ApiError && e.body?.changed)) void reload(["recipes"]).catch(() => {});
      if (e instanceof ApiError && /Connect your Fellow account/.test(e.message)) { setAccount({ connected: false, email: null }); openConnect(); } // disconnected elsewhere
      // Choose an Aiden: nothing was sent yet.
      if (e instanceof ApiError && e.status === 409 && Array.isArray(e.body?.devices)) { setDevices(e.body.devices); setDeviceId(""); setReveal({ what: "device" }); }
      // Saved on the Aiden, but no link yet: show that (sending again only makes the link).
      if (e instanceof ApiError && e.body?.recipe) {
        rev.current = e.body.recipe.updatedAt;
        setSaved(e.body.recipe.aidenProfile ?? null); reload(["recipes"]);
        // It may be there already: what to check, and the button to try again, are together at the top.
        if (e.body.recipe.aidenProfile?.createPending) { setError(null); setReveal({ what: "pending" }); }
      }
    } finally { setBusy(false); }
  };
  // Asked for already: go on as soon as the account is known (or was connected here), unless there's something to read first.
  const wanted = useRef(auto && !fit.notes.length && !recipe.aidenProfile?.createPending);
  useEffect(() => {
    if (!account || demo || !wanted.current) return;
    if (!account.connected) { if (!connecting) openConnect(); return; }
    wanted.current = false;
    if (!saved?.createPending) void send();
  }, [account]);
  // If the browser won't copy, the text is shown selected so it can be copied by hand.
  const [settingsText, setSettingsText] = useState<string | null>(null);
  const text = words(aidenProfileText(p));
  const copySettings = async () => {
    if (await copyText(text)) { toast("Settings copied"); setSettingsText(null); } else setSettingsText(text);
  };
  const needsLink = !same || !saved?.link || saved.stale || saved.linkPending || !saved.deviceProfileId;
  const sendLabel = busy ? "Sending to your Aiden…" : same && saved?.deviceProfileId && !saved.stale && !saved.link && !fellowsOwn(saved) ? "Make brew.link" : saved?.deviceProfileId && !fellowsOwn(saved) ? "Update on Aiden" : "Send to Aiden";
  const choosing = !!devices && devices.length > 0;

  return (
    <FullScreen title="Send to Aiden" onClose={onClose}
      footer={
        <div className="row">
          {!demo && account?.connected && !needsLink && !busy && !conflict && <button className="primary grow" data-testid="aiden-done" onClick={onClose}>Done</button>}
          {!demo && account?.connected && (needsLink || busy) && !conflict && <button className="primary grow" data-testid="aiden-send" disabled={busy || !!saved?.createPending || (choosing && !deviceId)} onClick={() => send()}>{sendLabel}</button>}
          {!demo && account && !account.connected && (connecting
            ? <button type="submit" form="ap-connect" className="primary grow" disabled={signingIn} data-testid="aiden-connect">{signingIn ? "Connecting…" : "Connect and send"}</button>
            : <button className="primary grow" onClick={openConnect}>Connect Fellow to send</button>)}
          {conflict && !busy && <>
            <button className="grow" data-testid="aiden-keep-machine" disabled={pulling} onClick={async () => { const r = await pull({ id: id.current, updatedAt: rev.current }, conflict); if (typeof r === "string") { setConflict(null); setError(r); setReveal({ what: "error" }); } else onClose(); }}>Update recipe</button>
            <button className="primary grow" data-testid="aiden-keep-brewlab" disabled={pulling} onClick={() => send(false, conflict)}>Update Aiden</button>
          </>}
          {!demo && unreached && <button className="primary grow" data-testid="aiden-retry" onClick={retry}>Try again</button>}
          {demo && <button className="primary grow" onClick={onClose}>Done</button>}
        </div>
      }>
      <div className="stack form grouped" data-testid="aiden-sheet" ref={sheet}>
        {saved?.link && <div data-reveal="link"><LinkPanel a={saved} recipeName={recipe.name} /></div>}
        {saved?.createPending && (
          <div className="note stack" role="alert" data-reveal="pending" data-testid="aiden-create-pending">
            <p>Fellow may have saved “{saved.createPending.title}” on {saved.createPending.deviceName}. Check in Fellow’s app and remove any copy there before creating it again.</p>
            {!demo && account?.connected && <button type="button" disabled={busy || (choosing && !deviceId)} onClick={() => send(true)}>I checked · try again</button>}
          </div>
        )}
        {!saved?.createPending && saved?.linkPending && !saved.link && (
          <p className="note" data-testid="aiden-link-pending">Saved on {saved.deviceName ?? "your Aiden"}, but its brew.link wasn't made. Make the brew.link to finish (it won't add a second copy).</p>
        )}
        {conflict && (
          <section className="card stack" role="alert" data-reveal="conflict" data-testid="aiden-conflict">
            <p>This recipe was also changed on your Aiden. Which one do you want to keep?</p>
            <p className="muted small">In Brewlab → on your Aiden</p>
            <AidenChanges from={usual} to={conflict} takes={recipe} />
          </section>
        )}
        {choosing && (
          <div className="group" data-reveal="device">
            <Field label="Send to" htmlFor="ap-device" hint="The Aiden the recipe is saved on. Its brew.link works on any Aiden.">
              <select id="ap-device" data-testid="aiden-device" value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
                <option value="">Choose an Aiden…</option>
                {devices!.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </Field>
          </div>
        )}
        {connecting && account && !account.connected && (
          <div data-reveal="connect">
            <ConnectFellow idPrefix="ap" formId="ap-connect" onBusy={setSigningIn} onConnected={(a) => { setConnecting(false); toast(`Connected${a.devices[0] ? ` to ${a.devices[0].name}` : ""}`); setAccount(a); }} />
          </div>
        )}
        {unreached && <p className="error" role="alert" data-testid="aiden-unreached">{UNREACHED}</p>}
        {error && <p className="error" role="alert" data-reveal="error" data-testid="aiden-error">{error}</p>}
        {demo && <p className="note">The demo can't reach Fellow, so it can't send recipes. Copy settings works.</p>}
        {oneOff && <p className="note" data-testid="aiden-one-off">Changed for this brew: {p.ratio !== usual.ratio ? `1:${p.ratio}, ` : ""}{words(`${basketTemp(p, run!.basket)}°C`)}, {basketWords(p, run!.basket).replace(/^./, (c) => c.toLowerCase())}. This changes the recipe on your Aiden. Brewlab keeps the recipe as it is, and Brew setup offers to put it back next time.</p>}
        {!oneOff && saved?.oneOff && <p className="note">This puts the recipe's own settings back on your Aiden.</p>}
        {asOwn && <p className="note" data-testid="aiden-as-own">Fellow's own stays as it is. Yours is “{asOwn}”.</p>}
        <AidenFitNotes notes={notes} />
        <section className="card stack">
          <h3>{p.title}</h3>
          <p className="pre-line small" data-testid="aiden-settings">{text.split("\n").slice(1).join("\n")}</p>
        </section>
        <div className="row wrap">
          {!demo && account?.connected && !needsLink && !busy && <button type="button" data-testid="aiden-send-again" onClick={() => send()}>Send again</button>}
          <button type="button" onClick={copySettings}>Copy settings as text</button>
        </div>
        {settingsText && (
          <div className="stack" data-testid="aiden-settings-text">
            <p className="hint">This browser won't copy here. Press and hold the text, then Select All and Copy.</p>
            <textarea readOnly rows={settingsText.split("\n").length} value={settingsText} aria-label="Aiden settings" ref={(el) => el?.select()} />
          </div>
        )}
      </div>
    </FullScreen>
  );
}

/** Paste a brew.link → see what it brews → make it a recipe. */
export function ImportBrewLink({ onClose }: { onClose: () => void }) {
  const brewers = useAidenBrewers();
  const words = useProfileWords();
  const [link, setLink] = useState("");
  // Which basket the recipe is for.
  const [basket, setBasket] = useState<AidenBasket>("ss");
  const [found, setFound] = useState<{ profile: AidenProfile; link: string } | null>(null);
  const { settings } = useData();
  // The Aiden is set by water, so that's what's asked; the coffee follows from the profile's ratio.
  const [picked, setPicked] = useState<Record<AidenBasket, number | null>>({ ss: null, batch: null });
  const ratio = found?.profile.ratio ?? 16;
  const amounts = aidenAmounts(settings.aidenWater, basket).filter((a) => aidenRatios(a.g, basket).includes(ratio));
  const usual = basket === "ss" ? 300 : 900;
  const water = amounts.find((a) => a.g === picked[basket])?.g ?? amounts.reduce<number | null>((b, a) => (b == null || Math.abs(a.g - usual) < Math.abs(b - usual) ? a.g : b), null);
  const dose = water == null ? null : coffeeFor(water, ratio);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  // Only the latest link's answer counts: typing another one while it's looked up drops the first.
  const asked = useRef(0);
  const look = async () => {
    if (busy) return;
    const n = ++asked.current, now = () => asked.current === n;
    setBusy(true); setError(null);
    try { const r = await api.get<{ profile: AidenProfile; link: string }>(`/api/aiden/shared?link=${encodeURIComponent(link.trim())}`); if (now()) setFound(r); }
    catch (e: any) { if (now()) setError(e.message); }
    finally { if (now()) setBusy(false); }
  };
  if (editing && found) {
    const r = recipeFromProfile(found.profile, dose ?? 20, basket, water ?? undefined);
    // Saved as the recipe's settings, with the link it came from while they're unchanged.
    return (
      <RecipeEditor recipe={null} initial={{ ...r, brewerId: brewers[0]?.id ?? null, method: BASKET_METHOD[basket], notes: `From ${found.link} (${BASKETS[basket].toLowerCase()} basket)` }}
        sourceNote={`From a brew.link. Check it, then save.`}
        aidenDraft={found.profile} aidenLink={found.link}
        onClose={onClose} />
    );
  }
  const p = found?.profile;
  return (
    <FullScreen title="Import a brew.link" onClose={onClose}
      footer={found ? <button className="primary block" onClick={() => setEditing(true)} disabled={!dose}>Make a recipe</button>
        : <button className="primary block" disabled={busy || !link.trim()} onClick={look}>{busy ? "Looking it up…" : "Look it up"}</button>}>
      <div className="stack form grouped" data-testid="aiden-import">
        <div className="group">
          <Field label="brew.link" htmlFor="ai-link" hint="A link to an Aiden recipe, shared from Fellow's app or by someone else. Paste it to save the recipe here.">
            <input id="ai-link" inputMode="url" placeholder="https://brew.link/p/…" value={link} onChange={(e) => { asked.current++; setBusy(false); setError(null); setLink(e.target.value); setFound(null); }}
              onKeyDown={(e) => { if (e.key === "Enter" && link.trim()) look(); }} autoFocus />
          </Field>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        {p && (
          <>
            <section className="card stack" data-testid="aiden-import-found">
              <h3>{p.title}</h3>
              <p className="pre-line small">{words(aidenProfileText(p).split("\n").slice(1).join("\n"))}</p>
            </section>
            <div className="group">
              <Field label="Basket" htmlFor="ai-basket">
                <Seg label="Basket" id="ai-basket" value={basket} onChange={setBasket} options={(Object.keys(BASKETS) as AidenBasket[]).map((k) => [k, BASKETS[k], { testId: `ai-basket-${k}` }] as const)} />
              </Field>
              <Field label="Water" htmlFor="ai-water" hint={dose == null ? "No amount on your Aiden's dial suits this basket." : `${dose} g of coffee at the profile's 1:${ratio}.`}>
                <select id="ai-water" value={water ?? ""} onChange={(e) => setPicked((x) => ({ ...x, [basket]: Number(e.target.value) }))}>
                  {amounts.map((a) => <option key={a.g} value={a.g}>{a.label}</option>)}
                </select>
              </Field>
            </div>
          </>
        )}
      </div>
    </FullScreen>
  );
}
