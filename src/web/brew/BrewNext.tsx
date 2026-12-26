// "What should I brew?" at the top of the Stash (rules in src/shared/brewnext.ts), and its Settings card.
import { methodOf } from "../grindui";
import { useBrewVocab } from "./Advice";
import { useEffect, useMemo, useState } from "react";
import type { Bag, Recipe } from "../api";
import { CardHead, NumInput, useData, useVocab } from "../ui";
import { effectiveWindow } from "../../shared/coffee";
import { freshnessAge, type RestState } from "../../shared/stash";
import { brewNext, stashLow } from "../../shared/brewnext";

export function BrewNextCard({ onBrew, onChoose }: { onBrew: (bag: Bag, recipe: Recipe) => void; onChoose: (bag: Bag) => void }) {
  const { bags, brews, recipes, settings, gear } = useData();
  const vocab = useVocab(), words = useBrewVocab();
  const [more, setMore] = useState(false);
  const { picks, low } = useMemo(() => {
    const now = new Date();
    const next = bags.map((b) => {
      const w = b.status === "finished" ? null : effectiveWindow(b, brews, vocab.roastLevels, settings.restWindows, settings.freshness);
      const age = freshnessAge(b.roastDate, b.frozenPeriods, now);
      const day = age.effective == null ? null : Math.floor(age.effective);
      const rest: RestState | null = !w || day == null || day < 0 ? null : day < w.rest ? "resting" : day <= w.peakEnd ? "peak" : "past";
      return { id: b.id, name: b.name, status: b.status, remainingG: b.remainingG, roastLevel: b.roastLevel, grindSize: b.preGround ? b.grindSize : null, rest, frozen: age.frozen,
        daysToPeakEnd: w && day != null ? w.peakEnd - day : null, daysToRest: w && day != null ? w.rest - day : null };
    });
    return { picks: brewNext(next, brews, recipes.map((r) => ({ ...r, method: methodOf(r, gear) })), 3, words), low: stashLow(bags, brews, settings.brewNext.lowDays, now) };
  }, [bags, brews, recipes, vocab, settings, gear, words]);
  if (!settings.brewNext.enabled || (!picks.length && !low)) return null;
  const shown = more ? picks : picks.slice(0, 1);
  return (
    <section className="card stack brew-next" data-testid="brew-next">
      <CardHead title="What should I brew?" info={<>Picked from the bags you can see: open bags before unopened ones, at their peak before past it, and the one closest to the end of its peak first. The recipe is your best rated with that coffee, else one linked to it, else your best with that roast, else the one you use most, as long as there's enough coffee for it. Turn this off, or change when coffee counts as low, in Settings → Brewing.</>} />
      {low && <p className="note small" data-testid="stash-low">Running low: {low.grams} g left in your stash, {low.days < 1 ? "less than a day" : `about ${low.days} ${low.days === 1 ? "day" : "days"}`} at your pace.</p>}
      {shown.length > 0 && <ul className="plain">
        {shown.map((p) => {
          const bag = bags.find((b) => b.id === p.bagId), recipe = recipes.find((r) => r.id === p.recipeId) ?? null;
          if (!bag) return null;
          return (
            <li key={p.bagId} className="brew-next-row" data-testid={`next-${p.bagId}`}>
              <div className="brew-next-words">
                <a href={`#/brew/stash/bag-${bag.id}`}><strong>{bag.name}</strong></a>
                <span className="small">{p.why}{p.cupsLeft != null ? ` · about ${p.cupsLeft} ${p.cupsLeft === 1 ? "cup" : "cups"} left` : ""}</span>
                {recipe && <span className="muted small">{recipe.name}{p.recipeWhy ? ` · ${p.recipeWhy}` : ""}</span>}
              </div>
              <div className="brew-next-go">
                <button type="button" className="small-btn" onClick={() => (recipe ? onBrew(bag, recipe) : onChoose(bag))} aria-label={`Brew ${bag.name}${recipe ? ` with ${recipe.name}` : ""}`}>Brew</button>
                {recipe && <button type="button" className="link small" onClick={() => onChoose(bag)} aria-label={`Another recipe for ${bag.name}`}>Other recipe</button>}
              </div>
            </li>
          );
        })}
      </ul>}
      {picks.length > 1 && <button type="button" className="link small brew-next-more" aria-expanded={more} onClick={() => setMore(!more)}>{more ? "Show one" : `Show ${picks.length - 1} more`}</button>}
    </section>
  );
}

export function BrewNextSettingsCard() {
  const { settings, saveSettings, act } = useData();
  const s = settings.brewNext;
  const [cups, setCups] = useState<number | null>(s.lowCups);
  const [days, setDays] = useState<number | null>(s.lowDays);
  useEffect(() => { setCups(s.lowCups); setDays(s.lowDays); }, [s.lowCups, s.lowDays]);
  const save = (patch: Partial<typeof s>) => void act(() => saveSettings({ brewNext: { ...settings.brewNext, ...patch } }));
  const ok = (n: number | null, max: number): n is number => n != null && Number.isInteger(n) && n >= 0 && n <= max;
  return (
    <section className="card stack" data-testid="brew-next-settings">
      <CardHead title="What should I brew?" info={<>A card at the top of the Stash that suggests a bag and one of your recipes for it, and says when your coffee is running low at the pace of your last four weeks.</>}>
        <div className="seg big" role="group" aria-label="What should I brew card">
          {[true, false].map((v) => <button key={String(v)} className={s.enabled === v ? "on" : ""} aria-pressed={s.enabled === v} onClick={() => save({ enabled: v })}>{v ? "On" : "Off"}</button>)}
        </div>
      </CardHead>
      <div className="pref-row"><label htmlFor="bn-cups">A bag is low from</label>
        <span className="row"><NumInput id="bn-cups" className="short" value={cups} min={0} max={100} decimals={0} onChange={(n) => { setCups(n); if (ok(n, 100) && n !== s.lowCups) save({ lowCups: n }); }} /><span className="muted">cups left</span></span></div>
      {s.enabled && <div className="pref-row"><label htmlFor="bn-days">The stash is low from (0 = never)</label>
        <span className="row"><NumInput id="bn-days" className="short" value={days} min={0} max={365} decimals={0} onChange={(n) => { setDays(n); if (ok(n, 365) && n !== s.lowDays) save({ lowDays: n }); }} /><span className="muted">days</span></span></div>}
    </section>
  );
}
