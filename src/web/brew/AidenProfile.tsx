// Fellow Aiden profiles: a recipe's profile (⋯ → Aiden profile…), its brew.link, importing a brew.link as a recipe,
// and the Fellow account card in Settings → Brewing. All of it shows only when you can see a brewer that takes Aiden
// profiles (gear `profiles`, set in the gear library's data or the gear editor). Sending goes through Fellow's
// private service (src/server/fellow.ts); saving a profile and "Copy settings" work without it.
import { useEffect, useRef, useState } from "react";
import { api, ApiError, type Gear, type Recipe } from "../api";
import { copyText, useData, useDemo, useTemp, cToF, FullScreen, Field, NumInput, TimeInput, CardHead, confirmDiscard } from "../ui";
import {
  AIDEN_PROFILES, AIDEN_LIMITS, BASKETS, BASKET_METHOD, aidenProblems, aidenFromRecipe, basketFor, basketTemps, basketWords, maxDose, profileBehind, recipeFingerprint, resizeTemps, recipeFromProfile, sameProfile, aidenProfileText, basketTemp,
  type AidenProfile, type AidenBasket, type RecipeAiden,
} from "../../shared/aiden";
import { httpUrl } from "../../shared/url";
import { aidenAmountsFor, checkAiden, largestBatch, type AidenCheck } from "../../shared/aidenfit";
import { AIDEN_CUPS, AIDEN_ML, AIDEN_ML_PER_CUP, AIDEN_TANK_ML, aidenAmounts, coffeeFor, fitAidenWater, parseRanges, rangesText } from "../../shared/aidenwater";
import { MetricCards } from "../cards";
import type { HeldRatio } from "./RatioCalculator";
import { RecipeEditor } from "./Recipes";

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
function useProfileWords() {
  const opt = useTempOption();
  return (text: string) => text.replace(/(\d+(?:\.\d)?)°C/g, (_m, c) => opt(Number(c)));
}
const clamp = (n: number | null, r: { min: number; max: number }, d: number) => Math.min(r.max, Math.max(r.min, Math.round(n ?? d)));

type Account = { connected: boolean; email: string | null };
export function useFellowAccount() {
  const demo = useDemo();
  const [account, setAccount] = useState<Account | null>(null);
  useEffect(() => {
    if (demo) return;
    api.get<Account>("/api/aiden/account").then(setAccount, () => setAccount({ connected: false, email: null }));
  }, [demo]);
  return { account, setAccount, demo: Boolean(demo) };
}

/** Email + password for Fellow; tried before it's kept. */
function ConnectFellow({ onConnected, idPrefix }: { onConnected: (a: Account & { devices: { name: string }[] }) => void; idPrefix: string }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const connect = async () => {
    setBusy(true); setError(null);
    try { onConnected(await api.put(`/api/aiden/account`, { email, password })); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };
  return (
    <div className="stack" data-testid="fellow-connect">
      <Field label="Fellow email" htmlFor={`${idPrefix}-email`}><input id={`${idPrefix}-email`} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      <Field label="Password" htmlFor={`${idPrefix}-password`}><input id={`${idPrefix}-password`} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && email && password) connect(); }} /></Field>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row"><button className="primary" disabled={busy || !email || !password} onClick={connect}>{busy ? "Connecting…" : "Connect"}</button></div>
      <p className="hint">The account you use in Fellow's app. Brewlab keeps it in a private file on your server (not in the database, exports or backups) and never shows the password again.</p>
    </div>
  );
}

/** Is this recipe's profile on the Aiden as it is now? */
export const onAiden = (a: RecipeAiden | null | undefined) => !!a?.deviceProfileId && !a.stale && !a.createPending;

/** Cold brew is one of the Aiden's own profiles (Guided Brew); Brewlab only makes hot ones. */
export const aidenCold = (method: string | null | undefined) => method === "coldbrew";

/** Brew setup, under the coffee / water fields: water the Aiden can't be set to (what this brew will use instead, the ratio kept), or too much coffee. */
export function AidenWaterNote({ held, cold = false }: { held: HeldRatio; cold?: boolean }) {
  const { settings } = useData();
  const { dose, water } = held;
  if (!dose || !water) return null;
  const uses = aidenAmountsFor(dose, water, held.lock, settings.aidenWater, cold);
  const { exact, over, max, choose, fit } = uses, ratio = uses.g / uses.dose;
  if (exact && !uses.blocked) return null;
  const w1 = Math.round(water * 10) / 10, kept = held.lock === "dose";
  // Each button is an amount it can brew: at this ratio, or with the locked coffee.
  const at = (x: { g: number; label: string } | null | undefined) => x && { ...x, dose: kept && !over ? dose : coffeeFor(x.g, water / dose) };
  const most = over ? at(largestBatch(water / dose, settings.aidenWater, cold)) : null;
  // The same water with as much coffee as the basket takes, while that isn't weaker than the Aiden's own ratios go.
  const less = over && (cold || uses.g / max! <= AIDEN_LIMITS.ratio.max) ? { g: uses.g, label: uses.label, dose: max! } : null;
  const pick = over ? [most, less] : [at(fit?.below), at(fit?.above)];
  return (
    <div className="note stack" id="sd-aiden-amounts" role="status" data-testid="aiden-water-note">
      {choose ? <p>The water is locked at {w1} g, which the Aiden can't be set to. Pick an amount to brew it:</p>
        : !exact && <p>The Aiden can't be set to {w1} g of water. This brew will use {uses.label} with {uses.dose} g of coffee, {kept ? `the coffee you locked (1:${Math.round(ratio * 10) / 10})` : "at the same ratio"}.</p>}
      {over && <p data-testid="aiden-dose-note">That's {uses.dose} g of coffee. Fellow's limit for the batch basket is {max} g; more can overflow. Brew less, or use less coffee, to go on.</p>}
      {uses.overTank && <p>The Aiden's tank holds {AIDEN_TANK_ML} ml. Use less water to go on.</p>}
      <div className="row wrap">
        {pick.map((x) => x && <button key={`${x.g}-${x.dose}`} type="button" onClick={() => held.setBoth(x.dose, x.g, Math.abs(x.g / x.dose - water / dose) < 0.05 ? held.ratio : undefined)}>{x.label} · {x.dose} g coffee</button>)}
      </div>
    </div>
  );
}

/** The recipe editor: how the Aiden will brew this recipe, what in it the Aiden can't do, and one tap to the closest it can. */
export function AidenFitCard({ recipe, method, pending, savedProfile = null, onFit }: {
  recipe: { name: string; doseG: number | null; waterG: number | null; tempC: number | null; steps: Recipe["steps"] };
  method: string; /** A profile saved with the recipe on Save (the assistant's, a brew.link's). */ pending: AidenProfile | null;
  /** The recipe's own saved profile, when it was tuned: that's what the Aiden runs, so the recipe is checked against it. */ savedProfile?: AidenProfile | null; onFit: (r: AidenCheck["fitted"]) => void;
}) {
  const { settings } = useData();
  const temp = useTemp();
  if (aidenCold(method)) return (
    <div className="note" data-testid="aiden-fit">Cold brew uses the Aiden's own Cold Brew profile (in Guided Brew), so there's no profile to send. The batch basket takes up to {AIDEN_LIMITS.batchMaxColdDoseG} g of coffee for it.</div>
  );
  const check = checkAiden({ ...recipe, doseG: recipe.doseG ?? 0, waterG: recipe.waterG ?? 0, method }, settings.aidenWater, pending ?? savedProfile, (c) => temp.fmt(c));
  if (!check) return null;
  const { problems, fitted } = check;
  return (
    <div className={problems.length ? "note stack" : "hint"} role="status" data-testid="aiden-fit">
      {problems.length === 0 ? <p>Fits the Aiden: {BASKETS[check.basket].toLowerCase()} basket. {basketWords(check.profile, check.basket)}.</p> : <>
        <p>{!pending && savedProfile ? "This isn't quite what its saved Aiden profile brews:" : "The Aiden can't brew this exactly as written:"}</p>
        <ul>{problems.map((x, i) => <li key={i}>{x}</li>)}</ul>
        <div className="row wrap">
          <button type="button" data-testid="aiden-make-fit" onClick={() => onFit(fitted)}>Make it fit · {fitted.doseG} g / {fitted.waterG} g</button>
        </div>
      </>}
    </div>
  );
}

/** The program one brew runs on the Aiden: kept with the brew, so the machine's screen and the log say the same thing. */
export interface AidenRun { profile: AidenProfile; /** It's on the Aiden (as last sent), not to be entered by hand. */ ready: boolean; deviceName: string | null }

/** Brew setup for an Aiden, in place of the pours (the Aiden does those): how it will brew, and where the recipe's profile is. */
export function AidenSetupCard({ recipe, theirs, cold, water, program, onIt, asks, mismatch, blocked, connected, onOpen, onSend, onMatch, onSkip }: {
  recipe: Recipe | null; theirs: boolean; cold: boolean; /** The water it will be set to. */ water: number;
  /** What this brew runs (programFor). */ program: AidenProfile | null; /** That's the profile on the Aiden now. */ onIt: boolean;
  /** This brew runs another program than the recipe's usual one. */ asks: boolean;
  /** The recipe's temperature, when its profile brews at another. */ mismatch: number | null; /** The amounts can't be brewed: nothing goes on. */ blocked: boolean; connected: boolean;
  onOpen: () => void; onSend: () => void; onMatch: () => void; onSkip: () => void;
}) {
  const opt = useTempOption();
  const a = recipe?.aidenProfile, k = basketFor(water), on = onAiden(a), mine = !!recipe && !theirs && !cold;
  // A brew.link gives the recipe's usual profile, not one changed for this brew.
  const link = asks ? null : httpUrl(a?.link);
  const now = a && on ? basketTemp(a.profile, k) : null, wants = program ? basketTemp(program, k) : null;
  const device = a?.deviceName ?? "your Aiden";
  const where = cold ? "Cold brew uses the Aiden's own Cold Brew profile, so there's nothing to send."
    : !recipe ? "Save this as a recipe to send its profile to your Aiden."
    : theirs ? (link ? "Open this recipe's brew.link to add its profile to your Aiden." : asks ? "This brew changes the recipe's profile: the next screen has the settings to enter on your Aiden." : "The next screen has this recipe's settings to enter on your Aiden. Copy the recipe to your own to send them.")
    : onIt ? <>The profile “{a!.profile.title}” was sent to {device}.</>
    : on && a!.oneOff && !asks ? `The profile on ${device} is still the one you changed for an earlier brew. Update it to go back to the recipe's usual one.`
    : on ? `The profile on ${device} isn't set for this brew.`
    : a?.deviceProfileId ? "The profile has changed since it was sent to your Aiden."
    : "This recipe's profile isn't on your Aiden yet.";
  return (
    <section className="card stack" data-testid="aiden-setup">
      <h3 className="eyebrow">Fellow Aiden</h3>
      <p>{where}</p>
      {!cold && program && <p className="muted small" data-testid="aiden-setup-program">{BASKETS[k]} basket: {basketWords(program, k).replace(/^./, (c) => c.toLowerCase())}, at {[...new Set(basketTemps(program, k))].map(opt).join(", ")}.</p>}
      {mine && asks && !onIt && <p className="note" data-testid="aiden-temp-note">{now != null && wants != null && Math.abs(now - wants) > 0.25 ? `The profile brews at ${opt(now)}, this brew says ${opt(wants)}. ` : ""}{connected ? "Sending changes the profile on your Aiden. The recipe keeps its own settings, and the next time you brew it, Brew setup offers to put the usual profile back." : "Enter this brew's settings on the Aiden (the next screen lists them)."}</p>}
      {mine && !asks && mismatch != null && program && <p className="note" data-testid="aiden-temp-note">The profile brews at {opt(basketTemp(program, k))}, this brew says {opt(mismatch)}. {!blocked && <button type="button" className="link" onClick={onMatch}>Set the profile to {opt(mismatch)}</button>}</p>}
      {mine && profileBehind(recipe!, a) && <p className="note" data-testid="aiden-behind">The recipe has changed since its profile was made. <button type="button" className="link" onClick={onOpen}>Review the profile</button></p>}
      <div className="row wrap">
        {theirs && !cold && link && <a className="button" href={link} target="_blank" rel="noreferrer">Open brew.link</a>}
        {mine && !onIt && !connected && !blocked && <button type="button" data-testid="aiden-card-send" onClick={onSend}>Send to Aiden…</button>}
        {mine && a && <button type="button" className="link" onClick={onOpen}>Open the profile</button>}
        {mine && !onIt && connected && !blocked && <button type="button" className="link" data-testid="aiden-skip" onClick={onSkip}>{on ? "Brew with the profile that's on it" : "Continue without sending"}</button>}
      </div>
    </section>
  );
}

/** What to do at the machine, instead of the timer: the Aiden pours by itself. */
export function AidenBrewScreen({ run, cold, name, dose, water, grind, grinderName, onTimer, onResend }: {
  run: AidenRun | null; cold: boolean;
  name: string; dose: number; water: number; grind: string; grinderName: string | null; onTimer: () => void;
  /** Open the profile to send it again (removed on the Aiden since). */ onResend?: () => void;
}) {
  const { settings } = useData();
  const words = useProfileWords();
  const { label, max, blocked } = aidenAmountsFor(dose, water, null, settings.aidenWater, cold);
  const profile = cold ? null : run?.profile ?? null, ready = !!run?.ready;
  const suggests = profile ? coffeeFor(water, profile.ratio) : dose;
  const single = basketFor(water) === "ss";
  if (blocked) return (
    <div className="stack" data-testid="aiden-brew">
      <p className="note" role="alert">{water > AIDEN_TANK_ML ? `${water} ml is more than the Aiden's ${AIDEN_TANK_ML} ml tank holds.` : `${dose} g is more than the batch basket's ${max} g limit and can overflow.`} Go back and brew less.</p>
    </div>
  );
  return (
    <div className="stack" data-testid="aiden-brew">
      <MetricCards label="At the Aiden" tiles={[
        { key: "dose", label: "Coffee", value: String(dose), unit: "g" },
        { key: "water", label: "Water", value: String(water), unit: "g" },
      ]} />
      {!ready && profile && (
        <section className="card stack" data-testid="aiden-by-hand">
          <p>First, the profile. Unless your Aiden already has it, make it there or in Fellow's app with these settings:</p>
          <p className="pre-line small">{words(aidenProfileText(profile))}</p>
        </section>
      )}
      <section className="card">
        <ol className="aiden-do">
          <li>Grind <b>{dose} g</b>{grind ? <> at <b>{grind}</b></> : null}{grinderName ? ` on ${grinderName}` : ""}.</li>
          {single ? <li>Put a cone filter and the coffee in the green <b>single-serve</b> basket.</li>
            : <li>Put a flat-bottom filter and the coffee in the blue <b>batch</b> basket.</li>}
          <li>Turn the shower head to <b>{single ? "one green dot" : "three blue dots"}</b>.</li>
          <li>Fill the tank with at least {water} ml, and put {single ? `a mug that holds ${water} ml under the basket` : "the carafe in place with its lid on"}.</li>
          <li>On {run?.deviceName ?? "the Aiden"}, open <b>Guided Brew</b>. Set the quantity to <b>{label}</b> and {cold ? <>choose <b>Cold Brew</b></>
            : <>choose the profile <b>{profile?.title ?? name}</b></>}.</li>
          <li>Press the dial to start. The Aiden pours by itself and shows the time left.</li>
        </ol>
        {ready && onResend && <p className="small muted">The profile isn't there? <button type="button" className="link" data-testid="aiden-resend" onClick={onResend}>Send it again</button></p>}
      </section>
      {Math.abs(suggests - dose) >= 0.5 && <p className="note" data-testid="aiden-ratio-note">The profile's ratio is 1:{profile!.ratio}, so the Aiden will ask for {suggests} g of coffee. Use your {dose} g.</p>}
      <p className="hint">Tap <b>Log brew</b> when it's done. You can leave the app meanwhile: this screen is kept for three hours.</p>
      {!cold && <div><button type="button" className="link" onClick={onTimer}>Use the pour timer instead</button></div>}
    </div>
  );
}

/** After a trial that didn't help: the Aiden still has its settings; put the recipe's usual profile back. */
export function AidenPutBack({ recipe }: { recipe: Recipe | null }) {
  const [open, setOpen] = useState(false);
  const a = recipe?.aidenProfile;
  if (!recipe || recipe.owner || !a?.oneOff) return null;
  return (
    <>
      <p className="small" data-testid="aiden-put-back">Your Aiden still has the trial's settings. <button type="button" className="link" onClick={() => setOpen(true)}>Put the usual profile back</button> now, or Brew setup offers it next time.</p>
      {open && <AidenProfileSheet recipe={recipe} start={{ profile: a.oneOff, usual: a.oneOff, basket: basketFor(recipe.waterG) }} onClose={() => setOpen(false)} onSent={() => setOpen(false)} />}
    </>
  );
}

/** Settings: whether the Aiden's screen is in ml or cups, and the amounts its dial offers. */
function AidenWaterSettings() {
  const { settings, saveSettings, act } = useData();
  const w = settings.aidenWater, key = w.units, list = w[key] ?? (key === "ml" ? AIDEN_ML : AIDEN_CUPS);
  const [text, setText] = useState(rangesText(list));
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setText(rangesText(list)); setError(null); }, [JSON.stringify(list), key]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = (patch: Partial<typeof w>) => void act(() => saveSettings({ aidenWater: { ...w, ...patch } }));
  const commit = () => {
    if (text === rangesText(list)) return setError(null);
    const r = parseRanges(text);
    if (!r) return setError('Write each range like "150–450 by 10", separated by commas.');
    if (r.some((x) => x.to * (key === "cups" ? w.mlPerCup ?? AIDEN_ML_PER_CUP : 1) > AIDEN_TANK_ML)) return setError(`The Aiden's tank holds ${AIDEN_TANK_ML} ml, so no amount can be larger.`);
    setError(null); save({ [key]: r });
  };
  const own = w[key] != null || (key === "cups" && w.mlPerCup != null);
  return (
    <div className="stack" data-testid="aiden-water-settings">
      <div className="pref-row">
        <label htmlFor="aw-units">Units on the Aiden</label>
        <select id="aw-units" value={key} onChange={(e) => save({ units: e.target.value as typeof key })}>
          <option value="ml">Precise (ml)</option>
          <option value="cups">Cups</option>
        </select>
      </div>
      <Field label={key === "ml" ? "Water amounts (ml)" : "Water amounts (cups)"} htmlFor="aw-list" info="The amounts the Aiden's dial offers in these units. Brewlab fits a brew's water to them. Fellow doesn't publish the list, so these come from owners' reports: change them if your Aiden shows others.">
        <input id="aw-list" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); }} />
      </Field>
      {error && <p className="error" role="alert">{error}</p>}
      {key === "cups" && <div className="pref-row"><label htmlFor="aw-cup">One cup (ml)</label>
        <NumInput id="aw-cup" className="short" value={w.mlPerCup ?? AIDEN_ML_PER_CUP} min={50} max={500} decimals={1} onChange={(n) => { if (n != null && n >= 50 && n <= 500 && n !== (w.mlPerCup ?? AIDEN_ML_PER_CUP)) save({ mlPerCup: n }); }} /></div>}
      {own && <div><button type="button" className="link" onClick={() => save({ [key]: null, ...(key === "cups" ? { mlPerCup: null } : {}) })}>Use the default amounts</button></div>}
    </div>
  );
}

/** Settings → Brewing: your Fellow account (only when you have an Aiden). */
export function FellowAccountCard() {
  const brewers = useAidenBrewers();
  const { account, setAccount, demo } = useFellowAccount();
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
        <p>Turn a recipe into an Aiden brew profile: open the recipe's ⋯ menu and choose <b>Aiden profile…</b>. Brewlab saves it to your Aiden and gives you its brew.link to share or open in Fellow's app.</p>
        <p>Fellow only makes brew.links for profiles saved on an Aiden, so this needs your Fellow account. It uses Fellow's own (unofficial, undocumented) service, which Fellow can change at any time; if it stops working, <b>Copy settings</b> in the profile still works.</p>
      </>} sub="Brew profiles and brew.links from your recipes." />
      {demo ? <p className="muted">Not available in the demo.</p>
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

/** One basket's pulses (single-serve or batch). */
function PulseGroup({ k, title, p, set, idPrefix }: { k: "ss" | "batch"; title: string; p: AidenProfile; set: (patch: Partial<AidenProfile>) => void; idPrefix: string }) {
  const opt = useTempOption();
  const on = p[`${k}PulsesEnabled`], n = p[`${k}PulsesNumber`], temps = p[`${k}PulseTemperatures`];
  return (
    <>
      <h3 className="group-title">{title}</h3>
      <div className="group">
        <Field label="Pulses" htmlFor={`${idPrefix}-${k}-on`}>
          <div className="seg" role="group" aria-label={`${title} pulses`} id={`${idPrefix}-${k}-on`}>
            {[true, false].map((v) => <button key={String(v)} type="button" className={on === v ? "on" : ""} aria-pressed={on === v} onClick={() => set({ [`${k}PulsesEnabled`]: v } as Partial<AidenProfile>)}>{v ? "On" : "Off"}</button>)}
          </div>
        </Field>
        {!on && (
          // Pulses off: the basket still brews at one temperature (kept as the first pulse's).
          <Field label="Brew temperature" htmlFor={`${idPrefix}-${k}-temp`} hint="With pulses off the Aiden pours the water in one go, at this temperature.">
            <select id={`${idPrefix}-${k}-temp`} value={basketTemp(p, k)} onChange={(e) => set({ [`${k}PulseTemperatures`]: temps.map(() => Number(e.target.value)) } as Partial<AidenProfile>)}>
              {TEMPS.map((v) => <option key={v} value={v}>{opt(v)}</option>)}
            </select>
          </Field>
        )}
        {on && <>
          <div className="cols">
            <Field label="How many" htmlFor={`${idPrefix}-${k}-n`}>
              <select id={`${idPrefix}-${k}-n`} value={n} onChange={(e) => { const m = Number(e.target.value); set({ [`${k}PulsesNumber`]: m, [`${k}PulseTemperatures`]: resizeTemps(temps, m, p.bloomTemperature) } as Partial<AidenProfile>); }}>
                {steps(AIDEN_LIMITS.pulses).map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
            </Field>
            <Field label="Time apart" htmlFor={`${idPrefix}-${k}-int`}>
              <TimeInput id={`${idPrefix}-${k}-int`} value={p[`${k}PulsesInterval`]} min={AIDEN_LIMITS.interval.min} max={AIDEN_LIMITS.interval.max}
                onChange={(v) => set({ [`${k}PulsesInterval`]: clamp(v, AIDEN_LIMITS.interval, 25) } as Partial<AidenProfile>)} />
            </Field>
          </div>
          {temps.map((t, i) => (
            <Field key={i} label={`Pulse ${i + 1}`} htmlFor={`${idPrefix}-${k}-t${i}`}>
              <select id={`${idPrefix}-${k}-t${i}`} value={t} onChange={(e) => set({ [`${k}PulseTemperatures`]: temps.map((x, j) => (j === i ? Number(e.target.value) : x)) } as Partial<AidenProfile>)}>
                {TEMPS.map((v) => <option key={v} value={v}>{opt(v)}</option>)}
              </select>
            </Field>
          ))}
        </>}
      </div>
    </>
  );
}

/** The profile's fields as an inset grouped form. */
function ProfileForm({ p, set, idPrefix, waterG }: { p: AidenProfile; set: (patch: Partial<AidenProfile>) => void; idPrefix: string; /** The recipe's water: its basket comes first. */ waterG: number }) {
  const opt = useTempOption();
  const own = basketFor(waterG), other = own === "ss" ? "batch" as const : "ss" as const, max = AIDEN_LIMITS.singleServeMaxG;
  return (
    <>
      <div className="group">
        <Field label="Title" htmlFor={`${idPrefix}-title`} hint={`As it shows on the Aiden (up to ${AIDEN_LIMITS.titleMax} characters).`}>
          <input id={`${idPrefix}-title`} value={p.title} maxLength={AIDEN_LIMITS.titleMax} onChange={(e) => set({ title: e.target.value })} />
        </Field>
        <Field label="Ratio 1:" htmlFor={`${idPrefix}-ratio`} info="At the Aiden you choose how much water to brew. It divides that by this ratio to tell you how much coffee to add.">
          <select id={`${idPrefix}-ratio`} value={p.ratio} onChange={(e) => set({ ratio: Number(e.target.value) })}>
            {steps(AIDEN_LIMITS.ratio).map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
        </Field>
      </div>
      <h3 className="group-title">Bloom</h3>
      <div className="group">
        <Field label="Bloom" htmlFor={`${idPrefix}-bloom`}>
          <div className="seg" role="group" aria-label="Bloom" id={`${idPrefix}-bloom`}>
            {[true, false].map((v) => <button key={String(v)} type="button" className={p.bloomEnabled === v ? "on" : ""} aria-pressed={p.bloomEnabled === v} onClick={() => set({ bloomEnabled: v })}>{v ? "On" : "Off"}</button>)}
          </div>
        </Field>
        {p.bloomEnabled && <>
          <div className="cols">
            <Field label="Water × coffee" htmlFor={`${idPrefix}-bratio`}>
              <select id={`${idPrefix}-bratio`} value={p.bloomRatio} onChange={(e) => set({ bloomRatio: Number(e.target.value) })}>
                {steps(AIDEN_LIMITS.bloomRatio).map((v) => <option key={v} value={v}>{v}×</option>)}
              </select>
            </Field>
            <Field label="Bloom time" htmlFor={`${idPrefix}-bdur`}>
              <TimeInput id={`${idPrefix}-bdur`} value={p.bloomDuration} min={AIDEN_LIMITS.bloomDuration.min} max={AIDEN_LIMITS.bloomDuration.max}
                onChange={(v) => set({ bloomDuration: clamp(v, AIDEN_LIMITS.bloomDuration, 30) })} />
            </Field>
          </div>
          <Field label="Temperature" htmlFor={`${idPrefix}-btemp`}>
            <select id={`${idPrefix}-btemp`} value={p.bloomTemperature} onChange={(e) => set({ bloomTemperature: Number(e.target.value) })}>
              {TEMPS.map((v) => <option key={v} value={v}>{opt(v)}</option>)}
            </select>
          </Field>
        </>}
      </div>
      <PulseGroup k={own} title={`${BASKETS[own]} basket`} p={p} set={set} idPrefix={idPrefix} />
      <p className="hint">This recipe's {Math.round(waterG)} g of water uses this basket. The Aiden uses the next one's settings {other === "batch" ? `above ${max} ml` : `for ${max} ml or less`}.</p>
      <PulseGroup k={other} title={`${BASKETS[other]} basket`} p={p} set={set} idPrefix={idPrefix} />
    </>
  );
}

/** A brew.link with Copy, Share and Open. */
function LinkPanel({ a, recipeName }: { a: RecipeAiden; recipeName: string }) {
  const { toast } = useData();
  const link = httpUrl(a.link);
  if (!link) return null;
  const copy = async () => { if (await copyText(link)) toast("brew.link copied"); else toast("Couldn't copy. Press and hold the link to copy it.", "err"); };
  const share = () => navigator.share?.({ title: `${recipeName} (Aiden profile)`, url: link }).catch(() => {});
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
        {a.linkPending ? `The profile was saved on ${a.deviceName ?? "your Aiden"}, but its new link wasn't made. Make the brew.link to finish (it won't add a second profile).`
          : a.stale ? "You've changed the profile since this link was made. Update it to send the changes to your Aiden and get a new link."
          : a.deviceProfileId ? `Also saved on ${a.deviceName ? `your Aiden "${a.deviceName}"` : "your Aiden"} as "${a.profile.title}". Opening the link on a phone with Fellow's app adds it to any Aiden.`
          : "The link this recipe was imported from. Opening it on a phone with Fellow's app adds the profile to an Aiden."}
      </p>
    </section>
  );
}

/** A recipe's Aiden profile: filled from the recipe, adjustable, saved with it; Send to Aiden puts it on the Aiden and makes its brew.link. */
export function AidenProfileSheet({ recipe, onClose, onSent, start = null }: { recipe: Recipe; onClose: () => void;
  /** Brew setup: open with the program this brew runs, and the recipe's usual profile (kept, when they differ, to put back later). */ start?: { profile: AidenProfile; usual: AidenProfile; basket: AidenBasket } | null;
  /** Brew setup: go on once it is on the Aiden. */ onSent?: (r: Recipe) => void }) {
  const { reload, toast } = useData();
  const { account, setAccount, demo } = useFellowAccount();
  const temp = useTemp();
  const words = useProfileWords();
  const fill = () => aidenFromRecipe(recipe, (c) => temp.fmt(c));
  const [saved, setSaved] = useState<RecipeAiden | null>(recipe.aidenProfile ?? null);
  const [p, setP] = useState<AidenProfile>(() => start?.profile ?? recipe.aidenProfile?.profile ?? fill().profile);
  const [usual, setUsual] = useState<AidenProfile | null>(start?.usual ?? null);
  const oneOff = !!usual && !sameProfile(usual, p);
  // What filling it from the recipe changed or left out, shown until it's saved.
  const [fillNotes, setFillNotes] = useState<string[]>(() => (recipe.aidenProfile ? [] : fill().notes));
  // Several Aidens (or the one it was on is gone): which to send to.
  const [devices, setDevices] = useState<{ id: string; name: string }[] | null>(null);
  const [deviceId, setDeviceId] = useState<string>("");
  const [busy, setBusy] = useState<null | "save" | "send">(null);
  const [error, setError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [refilled, setRefilled] = useState(!recipe.aidenProfile);
  // The buttons are in the footer and the page is long: what a tap brings up is scrolled to (and its first field focused).
  const sheet = useRef<HTMLDivElement>(null);
  const [reveal, setReveal] = useState<{ what: "connect" | "device" | "link" | "error" | "pending" } | null>(null);
  useEffect(() => {
    const el = reveal && sheet.current?.querySelector<HTMLElement>(`[data-reveal="${reveal.what}"]`);
    if (!el) return;
    if (reveal.what === "connect" || reveal.what === "device") el.querySelector<HTMLElement>("input, select")?.focus({ preventScroll: true });
    el.scrollIntoView({ block: "center" });
  }, [reveal]);
  const openConnect = () => { setConnecting(true); setReveal({ what: "connect" }); };
  const set = (patch: Partial<AidenProfile>) => {
    setP((x) => ({ ...x, ...patch }));
    // For one brew: the temperatures and pulses are what's being tried; anything else edited here is the recipe's own.
    const own = Object.fromEntries(Object.entries(patch).filter(([k]) => !/Temperature|Pulses(Number|Enabled)/.test(k)));
    setUsual((x) => x && { ...x, ...own });
  };
  const dirty = JSON.stringify(p) !== JSON.stringify(saved?.profile ?? null);
  const problems = aidenProblems(p);
  const fp = recipeFingerprint(recipe);
  const recipeChanged = profileBehind(recipe, saved) && !refilled;
  const close = () => { if (confirmDiscard(dirty && !!saved, "Discard your changes to the profile?")) onClose(); };

  const save = async () => {
    const r = await api.put<Recipe>(`/api/recipes/${recipe.id}/aiden`, { profile: p, ...(oneOff ? { oneOff: usual } : {}), fromRecipe: saved?.fromRecipe && !refilled ? undefined : fp });
    setSaved(r.aidenProfile ?? null); setRefilled(false); setFillNotes([]);
    return r;
  };
  const onSave = async () => {
    setBusy("save"); setError(null);
    try { await save(); await reload(["recipes"]); toast("Profile saved"); }
    catch (e: any) { setError(e.message); setReveal({ what: "error" }); }
    finally { setBusy(null); }
  };
  const send = async (retryCreate = false) => {
    setBusy("send"); setError(null);
    try {
      if (dirty || !saved) await save();
      const out = await api.post<{ recipe: Recipe; deviceName: string }>(`/api/aiden/recipes/${recipe.id}/send`, { ...(deviceId ? { deviceId } : {}), ...(retryCreate ? { retryCreate } : {}) });
      setSaved(out.recipe.aidenProfile ?? null); setDevices(null);
      await reload(["recipes"]);
      toast(`Saved to ${out.deviceName}; brew.link ready`);
      if (onSent) onSent(out.recipe); else setReveal({ what: "link" });
    } catch (e: any) {
      setError(e.message); setReveal({ what: "error" });
      if (e instanceof ApiError && /Connect your Fellow account/.test(e.message)) { setAccount({ connected: false, email: null }); openConnect(); } // disconnected elsewhere
      // Choose an Aiden: nothing was sent yet.
      if (e instanceof ApiError && e.status === 409 && Array.isArray(e.body?.devices)) { setDevices(e.body.devices); setDeviceId(""); setReveal({ what: "device" }); }
      // Saved on the Aiden, but no link yet: show that (sending again only makes the link).
      if (e instanceof ApiError && e.body?.recipe) {
        setSaved(e.body.recipe.aidenProfile ?? null); reload(["recipes"]);
        // It may be there already: what to check, and the button to try again, are together at the top.
        if (e.body.recipe.aidenProfile?.createPending) { setError(null); setReveal({ what: "pending" }); }
      }
    } finally { setBusy(null); }
  };
  // If the browser won't copy, the text is shown selected so it can be copied by hand.
  const [settingsText, setSettingsText] = useState<string | null>(null);
  const copySettings = async () => {
    const text = words(aidenProfileText(p));
    if (await copyText(text)) { toast("Settings copied"); setSettingsText(null); } else setSettingsText(text);
  };
  const needsLink = !saved?.link || saved.stale || saved.linkPending || dirty || !saved.deviceProfileId;
  const sendLabel = busy === "send" ? "Sending to your Aiden…" : saved?.linkPending && !dirty ? "Make brew.link" : saved?.deviceProfileId ? "Update on Aiden" : "Send to Aiden";
  const choosing = !!devices && devices.length > 0;

  return (
    <FullScreen title="Aiden profile" onClose={close}
      footer={
        <div className="row">
          <button disabled={!!busy || !dirty || problems.length > 0} onClick={onSave}>{busy === "save" ? "Saving…" : "Save"}</button>
          {!demo && account?.connected && !needsLink && !busy && <button className="primary grow" data-testid="aiden-done" onClick={onClose}>Done</button>}
          {!demo && account?.connected && (needsLink || !!busy) && <button className="primary grow" data-testid="aiden-send" disabled={!!busy || problems.length > 0 || !!saved?.createPending || (choosing && !deviceId)} onClick={() => send()}>{sendLabel}</button>}
          {!demo && account && !account.connected && <button className="primary grow" onClick={openConnect}>Connect Fellow to send</button>}
        </div>
      }>
      <div className="stack form grouped" data-testid="aiden-sheet" ref={sheet}>
        {saved?.link && <div data-reveal="link"><LinkPanel a={saved} recipeName={recipe.name} /></div>}
        {saved?.createPending && (
          <div className="note stack" role="alert" data-reveal="pending" data-testid="aiden-create-pending">
            <p>Fellow may have saved “{saved.createPending.title}” on {saved.createPending.deviceName}. Check in Fellow’s app and remove any copy there before creating it again.</p>
            {!demo && account?.connected && <button type="button" disabled={!!busy || problems.length > 0 || (choosing && !deviceId)} onClick={() => send(true)}>I checked · try again</button>}
          </div>
        )}
        {!saved?.createPending && saved?.linkPending && !saved.link && (
          <p className="note" data-testid="aiden-link-pending">Saved on {saved.deviceName ?? "your Aiden"}, but its brew.link wasn't made. Make the brew.link to finish (it won't add a second profile).</p>
        )}
        {choosing && (
          <div className="group" data-reveal="device">
            <Field label="Send to" htmlFor="ap-device" hint="The Aiden the profile is saved on. Its brew.link works on any Aiden.">
              <select id="ap-device" data-testid="aiden-device" value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
                <option value="">Choose an Aiden…</option>
                {devices!.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </Field>
          </div>
        )}
        {connecting && account && !account.connected && (
          <div className="group" data-reveal="connect">
            <ConnectFellow idPrefix="ap" onConnected={(a) => { setAccount(a); setConnecting(false); toast(`Connected${a.devices[0] ? ` to ${a.devices[0].name}` : ""}. Now send the profile.`); }} />
          </div>
        )}
        {demo && <p className="note">The demo can't reach Fellow, so it can't make brew.links. Save and Copy settings work.</p>}
        {recipeChanged && (
          <p className="note" data-testid="aiden-recipe-changed">
            The recipe has changed since this profile was filled from it.{" "}
            <button type="button" className="link" onClick={() => { const f = fill(); setP({ ...f.profile, title: p.title }); setFillNotes(f.notes); setRefilled(true); }}>Refill from the recipe</button>
          </p>
        )}
        {oneOff && <p className="note" data-testid="aiden-one-off">Changed for this brew: {words(`${basketTemp(p, start!.basket)}°C`)}, {basketWords(p, start!.basket).replace(/^./, (c) => c.toLowerCase())}. This changes the profile on your Aiden. The recipe keeps its own settings, and Brew setup offers to put the usual profile back next time.</p>}
        {start && !oneOff && saved?.oneOff && <p className="note">This puts the recipe's usual profile back on your Aiden.</p>}
        {!start && saved?.oneOff && !sameProfile(saved.oneOff, p) && <p className="note" data-testid="aiden-one-off">This profile was changed for one brew. <button type="button" className="link" onClick={() => setP(saved.oneOff!)}>Use the recipe's usual one</button></p>}
        {!saved && <p className="hint">Filled in from the recipe: the Aiden knows a bloom and evenly spaced pulses, and splits the water itself. Adjust anything, then send it to your Aiden (that also makes a brew.link to share).</p>}
        {fillNotes.length > 0 && (
          <div className="note" data-testid="aiden-fill-notes">
            <p>To fit the Aiden:</p>
            <ul>{fillNotes.map((n, i) => <li key={i}>{n}</li>)}</ul>
          </div>
        )}
        <ProfileForm p={p} set={set} idPrefix="ap" waterG={recipe.waterG} />
        {problems.length > 0 && <p className="error" role="alert">{problems[0]}</p>}
        {error && <p className="error" role="alert" data-reveal="error" data-testid="aiden-error">{error}</p>}
        <div className="row wrap">
          {!demo && account?.connected && !needsLink && !busy && <button type="button" className="link" data-testid="aiden-send-again" onClick={() => send()}>Not on your Aiden any more? Send it again</button>}
          <button type="button" className="link" onClick={copySettings}>Copy settings as text</button>
        </div>
        {settingsText && (
          <div className="stack" data-testid="aiden-settings-text">
            <p className="hint">This browser won't copy here. Press and hold the text, then Select All and Copy.</p>
            <textarea readOnly rows={settingsText.split("\n").length} value={settingsText} aria-label="Profile settings" ref={(el) => el?.select()} />
          </div>
        )}
      </div>
    </FullScreen>
  );
}

/** Paste a brew.link → see the profile → make it a recipe (the Recipe editor, then the profile is kept with it). */
export function ImportBrewLink({ onClose }: { onClose: () => void }) {
  const brewers = useAidenBrewers();
  const words = useProfileWords();
  const [link, setLink] = useState("");
  // Which basket the recipe is for: its steps follow that basket's pulses.
  const [basket, setBasket] = useState<AidenBasket>("ss");
  const [found, setFound] = useState<{ profile: AidenProfile; link: string } | null>(null);
  const { settings } = useData();
  // The Aiden is set by water, so that's what's asked; the coffee follows from the profile's ratio.
  const [picked, setPicked] = useState<Record<AidenBasket, number | null>>({ ss: null, batch: null });
  const ratio = found?.profile.ratio ?? 16;
  const amounts = aidenAmounts(settings.aidenWater).filter((a) => basketFor(a.g) === basket && (maxDose(a.g) == null || coffeeFor(a.g, ratio) <= maxDose(a.g)!));
  const usual = basket === "ss" ? 300 : 900;
  const water = amounts.find((a) => a.g === picked[basket])?.g ?? amounts.reduce<number | null>((b, a) => (b == null || Math.abs(a.g - usual) < Math.abs(b - usual) ? a.g : b), null);
  const dose = water == null ? null : coffeeFor(water, ratio);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const look = async () => {
    setBusy(true); setError(null);
    try { setFound(await api.get(`/api/aiden/shared?link=${encodeURIComponent(link.trim())}`)); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };
  if (editing && found) {
    const r = recipeFromProfile(found.profile, dose ?? 20, basket, water ?? undefined);
    // The profile (and the link it came from) is saved with the recipe, in the same save.
    return (
      <RecipeEditor recipe={null} initial={{ ...r, brewerId: brewers[0]?.id ?? null, method: BASKET_METHOD[basket], notes: `Fellow Aiden profile from ${found.link} (${BASKETS[basket].toLowerCase()} basket)` }}
        sourceNote={`From a brew.link. The steps follow the profile's ${BASKETS[basket].toLowerCase()} basket (the Aiden times and splits the pulses itself). Check it, then save.`}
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
          <Field label="brew.link" htmlFor="ai-link">
            <input id="ai-link" inputMode="url" placeholder="https://brew.link/p/…" value={link} onChange={(e) => { setLink(e.target.value); setFound(null); }}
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
              <Field label="Basket" htmlFor="ai-basket" hint="The recipe's steps follow this basket's pulses.">
                <div className="seg" role="group" aria-label="Basket" id="ai-basket">
                  {(Object.keys(BASKETS) as AidenBasket[]).map((k) => <button key={k} type="button" className={basket === k ? "on" : ""} aria-pressed={basket === k} data-testid={`ai-basket-${k}`} onClick={() => setBasket(k)}>{BASKETS[k]}</button>)}
                </div>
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
