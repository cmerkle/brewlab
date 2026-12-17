// More → Insights: your coffee habits and preferences at a glance, in five tabs (#/brew/insights/<tab>): Overview,
// Coffee, Gear, Taste, Brewing. Everything below the filter row follows the same period and whose brews (both kept
// across tabs); Taste and Brewing share their own filters and weighting (Taste.tsx).
import { useEffect, useMemo, useRef, useState } from "react";
import { useData, useBandedBags, usePref } from "../ui";
import { api, type Brew } from "../api";
import { useMe } from "../Auth";
import { METHOD_LABELS, type Method } from "../../shared/grind";
import {
  PERIODS, periodRange, previousRange, inRange, autoUnit, timeline, rankBy, bestRated, weekHours, WEEKDAYS, HOURS,
  ratingCounts, ratioCounts, gramsOf, RATIO_BINS, cumulative, gramsEvents, spendEvents, streak, kpis, costPerCup, costTimeline, COFFEE_FIELDS, brewBag, brewDate, byValue, coffeeValues,
  usesInRange, type InsightUse, type Period, type Unit, type InsightBag, type CoffeeField, type Ranked,
} from "../../shared/insights";
import { StashTable } from "./StashTable";
import { ChartCard, ColumnChart, RankChart, Heatmap, StatTile, LineChart, DriverList, rateColor } from "./charts";
import { TasteSection } from "./Taste";

export const INSIGHT_TABS = [
  { id: "overview", label: "Overview" }, { id: "coffee", label: "Coffee" }, { id: "gear", label: "Gear" }, { id: "taste", label: "Taste" }, { id: "brewing", label: "Brewing" },
] as const;
export type InsightTab = (typeof INSIGHT_TABS)[number]["id"];
export const insightTab = (arg: string): InsightTab => (INSIGHT_TABS.some((t) => t.id === arg) ? (arg as InsightTab) : "overview");

/** The Insights tabs, under the title bar like Settings' (the row scrolls on a narrow screen). */
export function InsightsTabs({ active }: { active: string }) {
  const on = insightTab(active);
  const nav = useRef<HTMLElement>(null);
  useEffect(() => { nav.current?.querySelector<HTMLElement>("a.on")?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [on]);
  return (
    <nav className="tabs" aria-label="Insights sections" data-testid="insights-tabs" ref={nav}>
      {/* Tabs are views of one page: switching replaces the history entry, so Back (‹ More) leaves Insights rather than stepping through tabs. */}
      {INSIGHT_TABS.map((t) => <a key={t.id} href={`#/brew/insights/${t.id}`} className={on === t.id ? "on" : ""} aria-current={on === t.id ? "page" : undefined}
        onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); location.replace(`#/brew/insights/${t.id}`); }}>{t.label}</a>)}
    </nav>
  );
}
import { bagVarieties } from "../../shared/composition";

type Scope = "brewed" | "grams" | "stash" | "all";
/** What the "Your coffee" charts count. Only those four charts; brews and grams follow the period, bags don't. */
const SCOPES: Record<Scope, { label: string; hint: string }> = {
  brewed: { label: "Brews in this period", hint: "Each brew in the period, by the Stash bag it was brewed from." },
  grams: { label: "Coffee used in this period", hint: "Grams of coffee brewed or taken with Use coffee in the period, by the Stash bag it came from." },
  stash: { label: "Bags in your stash now", hint: "Open and unopened bags today (the period doesn't apply)." },
  all: { label: "Every bag you've had", hint: "All bags, finished ones included (the period doesn't apply)." },
};

const pct = (x: number) => `${Math.round(x * 100)}%`;
const money = (n: number) => `$${n.toLocaleString(undefined, { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
/** Always two decimals: a cup's cost ($1.40, not $1.4). */
const cents = (n: number) => `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Bars or Donut for a section's ranked charts. */
function ChartKind({ value, onChange, label }: { value: "bars" | "donut"; onChange: (v: "bars" | "donut") => void; label: string }) {
  return (
    <div className="seg big" role="group" aria-label={label}>
      {([["bars", "Bars"], ["donut", "Donut"]] as const).map(([k, l]) => (
        <button key={k} className={value === k ? "on" : ""} aria-pressed={value === k} onClick={() => onChange(k)}>{l}</button>
      ))}
    </div>
  );
}

/** Under the cost chart: what Cost per cup averages, and what wasn't counted for want of a price. */
function CostFoot({ priced, unpricedCups, unpricedG }: { priced: number; unpricedCups: number; unpricedG: number }) {
  const parts = [
    priced ? `Cost per cup averages ${priced} cup${priced === 1 ? "" : "s"}: your share of shared brews; Use coffee counts in the chart but isn't a cup.` : null,
    unpricedG > 0 ? `${Math.round(unpricedG)} g from bags without a price or size isn't counted${unpricedCups ? ` (${unpricedCups} cup${unpricedCups === 1 ? "" : "s"})` : ""}.` : null,
  ].filter(Boolean);
  return parts.length ? <p className="muted small insight-foot" data-testid="cost-foot">{parts.join(" ")}</p> : null;
}
const grams = (g: number) => (g >= 1000 ? `${(g / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })} kg` : `${g} g`);

/** "+3 vs the previous 30 days" (neutral: more brewing isn't good or bad). */
function delta(now: number | null, prev: number | null, period: Period, f: (n: number) => string = String, step = 0.1): string | null {
  if (now == null || prev == null || !PERIODS[period].days) return null;
  const d = Math.round((now - prev) / step) * step;
  const when = `the previous ${PERIODS[period].label}`;
  return d === 0 ? `Same as ${when}` : `${d > 0 ? "▲ +" : "▼ −"}${f(Math.abs(d))} vs ${when}`;
}

type BestBy = CoffeeField | "coffee" | "recipe" | "brewer" | "grinder" | "water";
const BEST_BY: { field: BestBy; label: string }[] = [
  { field: "coffee", label: "Coffees" }, ...COFFEE_FIELDS, // Varieties is one of them (after Species)
  { field: "recipe", label: "Recipes" }, { field: "brewer", label: "Brewers" }, { field: "grinder", label: "Grinders" }, { field: "water", label: "Waters" },
];

export function Insights({ tab: tabArg = "" }: { tab?: string }) {
  const tab = insightTab(tabArg);
  const { brews: myBrews, loaded, settings } = useData();
  const bags = useBandedBags(); // elevation bands in the person's unit (Your coffee, What you rate highest)
  const { me } = useMe();
  // Whose brews: yours, or (when the household shares Insights) everyone's or one person's.
  const others = me.signin && settings.sharing.insights ? (me.household ?? []).filter((u) => u.id !== me.user?.id) : [];
  const [whoPick, setWho] = usePref<string>("insights.who", "me");
  const who = whoPick === "household" || others.some((u) => String(u.id) === whoPick) ? whoPick : "me";
  const [theirs, setTheirs] = useState<{ who: string; brews: Brew[] } | null>(null);
  useEffect(() => {
    if (who === "me") return;
    let live = true;
    api.get<Brew[]>(`/api/brews?who=${who}`).then((b) => live && setTheirs({ who, brews: b }), () => live && setWho("me"));
    return () => { live = false; };
  }, [who, myBrews]); // eslint-disable-line react-hooks/exhaustive-deps
  const brews = who === "me" ? myBrews : theirs?.who === who ? theirs.brews : [];
  // "Use coffee" taps (grams without a brew), for the same person or people; reloaded when bags change (a tap changes one).
  const [usesFor, setUsesFor] = useState<{ who: string; uses: InsightUse[] } | null>(null);
  useEffect(() => {
    let live = true;
    api.get<InsightUse[]>(`/api/coffee-uses${who === "me" ? "" : `?who=${who}`}`).then((u) => live && setUsesFor({ who, uses: u }), () => live && setUsesFor({ who, uses: [] }));
    return () => { live = false; };
  }, [who, bags]);
  const uses = usesFor?.who === who ? usesFor.uses : [];
  const [period, setPeriod] = usePref<Period>("insights.period", "30d");
  const [scope, setScope] = usePref<Scope>("insights.scope", "brewed");
  const [unitPick, setUnitPick] = useState<Unit | null>(null);
  const [bestBy, setBestBy] = useState<BestBy>("origin");
  const [bestRecipe, setBestRecipe] = useState(""); // "" = every recipe
  /** Gear and recipes ranked by number of brews, or by grams of coffee. */
  const [measure, setMeasure] = usePref<"brews" | "grams">("insights.measure", "brews");
  // Bars or donuts, per section, remembered on this device.
  const [coffeeChart, setCoffeeChart] = usePref<"bars" | "donut">("insights.coffeeChart", "bars");
  const [gearChart, setGearChart] = usePref<"bars" | "donut">("insights.gearChart", "bars");
  const p: Period = period in PERIODS ? period : "30d";
  const now = new Date();

  const fromBrews = scope === "brewed" || scope === "grams";
  const d = useMemo(() => {
    const dates = [...brews.map((b) => brewDate(b.brewedAt)), ...uses.map((u) => new Date(u.usedAt))]; // "all time" starts at the first brew or use
    const first = dates.length ? dates.reduce((a, b) => (a < b ? a : b)) : null;
    const range = periodRange(p, now, first);
    const prev = previousRange(p, range);
    const inP = inRange(brews, range);
    const bagMap = new Map<number, InsightBag>(bags.map((b) => [b.id, b as InsightBag]));
    const k = kpis(brews, bags as InsightBag[], range, uses);
    const kPrev = prev ? kpis(brews, bags as InsightBag[], prev, uses) : null;
    // Coffee charts: brews (each from its Stash bag) or bags, by the scope. By grams, Use coffee taps count too (not as brews).
    const coffeeItems: { bag: InsightBag | null; rating: number | null; doseG: number; use?: true }[] =
      fromBrews ? [
        ...inP.map((b) => ({ bag: brewBag(b, bagMap), rating: b.rating, doseG: gramsOf(b) })),
        ...(scope === "grams" ? usesInRange(uses, range).map((u) => ({ bag: u.inventoryId != null ? bagMap.get(u.inventoryId) ?? null : null, rating: null, doseG: u.grams, use: true as const })) : []),
      ]
        : (bags as InsightBag[]).filter((b) => scope === "all" || b.status !== "finished").map((b) => ({ bag: b, rating: (b as any).rating ?? null, doseG: 0 }));
    const ratedWithBag = inP.filter((b) => b.rating != null).map((b) => ({ bag: brewBag(b, bagMap), rating: b.rating, recipe: b.recipeName, coffee: b.coffee, water: b.waterName ?? null, brewer: b.brewerName, grinder: b.grinderName }));
    // What a cup cost: your share of each brew's coffee, priced by its bag (taps aren't cups).
    const cost = costPerCup(inP, bagMap);
    const costPrev = prev ? costPerCup(inRange(brews, prev), bagMap) : null;
    return { range, prev, inP, k, kPrev, coffeeItems, ratedWithBag, bagMap, cost, costPrev };
  }, [brews, bags, p, scope, uses]); // eslint-disable-line react-hooks/exhaustive-deps

  const unit = unitPick ?? autoUnit(d.range);
  const tl = useMemo(() => timeline(d.inP, d.range, unit), [d, unit]);
  // Running totals across the period: grams from brews, money from bags bought (by purchase date).
  const cumGrams = useMemo(() => cumulative(gramsEvents(d.inP, uses), d.range), [d, uses]);
  const spend = useMemo(() => spendEvents(bags as InsightBag[]), [bags]);
  const cumSpend = useMemo(() => cumulative(spend.events, d.range), [spend, d]);
  // What the coffee you used cost per day / week / month (brews and Use coffee taps, priced by their bags).
  const costTl = useMemo(() => costTimeline(d.inP, uses, d.bagMap, d.range, unit), [d, uses, unit]);
  const nBrews = d.inP.length;
  const coffeeWord = fromBrews ? ["brew", "brews"] : ["bag", "bags"];

  const rankRows = (r: { rows: Ranked[] }, word: [string, string]) =>
    r.rows.map((x) => ({ other: !!x.other, label: x.other ? `Other (${x.other})` : x.label, value: x.count, figure: `${x.count} ${x.count === 1 ? word[0] : word[1]}`, sub: [pct(x.share), x.avgRating != null ? `${x.avgRating}★` : null].filter(Boolean).join(" · ") }));
  const rankTable = (r: { rows: Ranked[] }, what: string, count: string, share = "Share") =>
    ({ head: [what, count, share, "Avg rating"], rows: r.rows.map((x) => [x.other ? `Other (${x.other})` : x.label, x.count, pct(x.share), x.avgRating ?? "—"]) });
  // Gear by grams: the figure is the coffee, the brew count moves to the secondary text.
  const gramRows = (r: { rows: Ranked[] }) =>
    r.rows.map((x) => ({ other: !!x.other, label: x.other ? `Other (${x.other})` : x.label, value: x.value, figure: grams(Math.round(x.value)),
      sub: [pct(x.share), `${x.count} brew${x.count === 1 ? "" : "s"}`, x.avgRating != null ? `${x.avgRating}★` : null].filter(Boolean).join(" · ") }));
  const gramTable = (r: { rows: Ranked[] }, what: string, share = "Share") =>
    ({ head: [what, "Coffee (g)", share, "Brews", "Avg rating"], rows: r.rows.map((x) => [x.other ? `Other (${x.other})` : x.label, Math.round(x.value), pct(x.share), x.count, x.avgRating ?? "—"]) });


  if (!loaded) return <p className="muted">Loading…</p>;

  const gearCards: { title: string; key: (b: (typeof d.inP)[number]) => string | null }[] = [
    { title: "Brewers", key: (b) => b.brewerName },
    { title: "Grinders", key: (b) => b.grinderName },
    { title: "Recipes", key: (b) => b.recipeName },
    { title: "Grind categories", key: (b) => (b.method ? METHOD_LABELS[b.method as Method] ?? b.method : null) },
    { title: "Waters", key: (b) => b.waterName ?? null },
  ];
  // Waters only when some brew recorded one; an odd card out spans the row.
  const gearShown = gearCards
    .map((g) => ({ g, r: rankBy(d.inP, g.key, (b) => b.rating, 8, measure === "grams" ? gramsOf : undefined) }))
    .filter(({ g, r }) => g.title !== "Waters" || r.rows.length > 0);
  // What you rate highest: a bag field, the coffee itself (the bag's name, else what was typed), a variety (a bag with
  // several counts toward each), the recipe, brewer, grinder or water; optionally for one recipe (which coffee / water
  // suits it best). Each value against the average of the same brews; values with one or two cups are drawn paler.
  const bestRecipes = [...new Set(d.ratedWithBag.map((x) => x.recipe).filter((r): r is string => !!r))].sort((a, b) => a.localeCompare(b));
  const recipePick = bestRecipes.includes(bestRecipe) ? bestRecipe : "";
  const bestPool = d.ratedWithBag.filter((x) => bestBy === "recipe" || !recipePick || x.recipe === recipePick);
  // Varieties, origins, processes and species: a blend counts toward each of its components' values.
  const bestItems = bestBy === "variety" ? bestPool.flatMap((x) => bagVarieties(x.bag).map((v) => ({ ...x, variety: v })))
    : COFFEE_FIELDS.some((f) => f.field === bestBy) ? byValue(bestPool, bestBy as CoffeeField).map((x) => ({ ...x, variety: x.value }))
    : bestPool.map((x) => ({ ...x, variety: null as string | null }));
  const bestOverall = bestPool.length ? bestPool.reduce((a, x) => a + x.rating!, 0) / bestPool.length : null;
  const best = bestRated(bestItems,
    (x) => (bestBy === "coffee" ? x.bag?.name ?? x.coffee : bestBy === "water" ? x.water
      : bestBy === "recipe" ? x.recipe : bestBy === "brewer" ? x.brewer : bestBy === "grinder" ? x.grinder : x.variety),
    (x) => x.rating, 1, 12);
  const bestLabel = BEST_BY.find((f) => f.field === bestBy)!.label;

  return (
    <div className="stack insights" data-testid="insights">
      <div className="insight-filters" role="group" aria-label="What to show">
        {others.length > 0 && (
          <div className="seg big" role="group" aria-label="Whose brews" data-testid="insights-who">
            {[["me", "Me"], ["household", "Household"], ...others.map((u) => [String(u.id), u.name])].map(([id, label]) => (
              <button key={id} className={who === id ? "on" : ""} aria-pressed={who === id} onClick={() => setWho(id)}>{label}</button>
            ))}
          </div>
        )}
        <div className="seg big" role="group" aria-label="Period">
          {(Object.keys(PERIODS) as Period[]).map((k) => (
            <button key={k} className={p === k ? "on" : ""} aria-pressed={p === k} aria-label={PERIODS[k].label} title={PERIODS[k].label} onClick={() => { setPeriod(k); setUnitPick(null); }}>{PERIODS[k].short}</button>
          ))}
        </div>
        {/* Every "per day / week / month" chart on Overview follows this, so it sits with the period, not on one card. */}
        {tab === "overview" && (
          <div className="seg big" role="group" aria-label="Group by" data-testid="insights-unit">
            {(["day", "week", "month"] as Unit[]).map((u) => <button key={u} className={unit === u ? "on" : ""} aria-pressed={unit === u} onClick={() => setUnitPick(u)}>{u[0].toUpperCase() + u.slice(1)}</button>)}
          </div>
        )}
      </div>

      {tab === "overview" && <>
      <section className="card insight-hero" data-testid="insight-kpis">
        <div className="hero">
          <div className="stat-label">Brews · {PERIODS[p].label.toLowerCase()}</div>
          <div className="hero-value" data-testid="hero-brews">{nBrews.toLocaleString()}</div>
          <div className="stat-delta muted small">{delta(d.k.brews, d.kPrev?.brews ?? null, p) ?? `Since ${d.range.from.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`}</div>
        </div>
        <div className="stat-row">
          <StatTile label="Coffee used" value={grams(d.k.grams)} delta={delta(d.k.grams, d.kPrev?.grams ?? null, p, (g) => grams(g))} testId="kpi-grams" />
          <StatTile label="Average rating" value={d.k.avgRating != null ? `${d.k.avgRating}★` : "—"} delta={delta(d.k.avgRating, d.kPrev?.avgRating ?? null, p, (x) => `${x}★`)} />
          <StatTile label="Average ratio" value={d.k.avgRatio != null ? `1:${d.k.avgRatio}` : "—"} />
          <StatTile label="Coffees" value={String(d.k.coffees)} testId="kpi-coffees" />
          <StatTile label="Bags finished" value={String(d.k.bagsFinished)} />
          <StatTile label={me.signin ? "Household spend" : "Spent on bags"} value={d.k.spent != null ? money(d.k.spent) : "—"} />
          <StatTile label="Cost per cup" value={d.cost.avg != null ? cents(d.cost.avg) : "—"} testId="kpi-cup-cost"
            delta={delta(d.cost.avg, d.costPrev?.avg ?? null, p, cents, 0.01)} />
          <StatTile label="Brewing streak" value={`${streak(brews, now)} day${streak(brews, now) === 1 ? "" : "s"}`} />
        </div>
      </section>

      {/* Eight half-width cards in pairs: activity, running totals, the per-day/week/month money and rating, then the two spreads. */}
      <div className="insights-grid">
        <ChartCard testId="chart-timeline" title={`Brews per ${unit}`} sub={`${nBrews} brew${nBrews === 1 ? "" : "s"} · ${grams(d.k.brewGrams)}`}
          table={{ head: [unit[0].toUpperCase() + unit.slice(1), "Brews", "Coffee (g)"], rows: tl.map((b) => [b.label, b.brews, Math.round(b.grams)]) }}>
          <ColumnChart data={tl.map((b) => ({ label: b.label, value: b.brews, detail: b.grams ? `${Math.round(b.grams)} g` : undefined }))} unit={["brew", "brews"]} ariaLabel={`Brews per ${unit}`} height={220} />
        </ChartCard>

        <ChartCard testId="chart-when" title="When you brew" sub="By weekday and hour"
          table={{ head: ["Day", ...HOURS], rows: weekHours(d.inP).map((r, i) => [WEEKDAYS[i], ...r]) }}>
          {nBrews ? <Heatmap rows={WEEKDAYS} cols={HOURS} labelEvery={3} grid={weekHours(d.inP)} unit={["brew", "brews"]} /> : <p className="muted small">No brews in this period.</p>}
        </ChartCard>

        <ChartCard testId="chart-cum-grams" title="Coffee used" sub={`Running total · ${grams(Math.round(cumGrams.at(-1)?.total ?? 0))} in ${PERIODS[p].label.toLowerCase()}`}
          table={{ head: ["Day", "That day (g)", "Total (g)"], rows: cumGrams.filter((x) => x.day).map((x) => [x.label, x.day, x.total]) }}>
          <LineChart data={cumGrams.map((x) => ({ label: x.label, value: x.total, day: x.day }))} format={(g) => grams(Math.round(g))} ariaLabel="Coffee used, running total" />
          {(() => { const g = Math.round(usesInRange(uses, d.range).reduce((t, u) => t + u.grams, 0)); return g > 0 ? <p className="muted small insight-foot" data-testid="cum-grams-uses">Includes {grams(g)} taken with Use coffee (no brew logged).</p> : null; })()}
        </ChartCard>

        <ChartCard testId="chart-cum-spend" title={me.signin ? "The household's spend on beans" : "Spent on beans"} sub={`Running total by purchase date · ${money(cumSpend.at(-1)?.total ?? 0)}`}
          table={{ head: ["Day", "Bought", "Total"], rows: cumSpend.filter((x) => x.day).map((x) => [x.label, money(x.day), money(x.total)]) }}>
          <LineChart data={cumSpend.map((x) => ({ label: x.label, value: x.total, day: x.day }))} format={(n) => money(n)} ariaLabel="Spent on beans, running total" dayWord="bought that day" />
          {spend.skipped > 0 && <p className="muted small insight-foot">{spend.skipped} bag{spend.skipped === 1 ? " has" : "s have"} no price or purchase date, so {spend.skipped === 1 ? "isn't" : "aren't"} counted.</p>}
        </ChartCard>

        <ChartCard testId="chart-cost" title={`Cost of your coffee per ${unit}`}
          sub={`The coffee you used, priced by its bag · ${cents(costTl.total)} in ${PERIODS[p].label.toLowerCase()}`}
          table={{ head: [unit[0].toUpperCase() + unit.slice(1), "Cost", "Coffee (g)", "No price (g)"], rows: costTl.buckets.filter((b) => b.grams || b.unpricedG).map((b) => [b.label, cents(b.cost), b.grams, b.unpricedG || "—"]) }}>
          <ColumnChart data={costTl.buckets.map((b) => ({ label: b.label, value: b.cost, detail: b.grams ? `${b.grams} g${b.unpricedG ? `, ${b.unpricedG} g without a price` : ""}` : b.unpricedG ? `${b.unpricedG} g without a price` : undefined }))}
            unit={["", ""]} format={cents} tickFormat={(n) => money(n)} ariaLabel={`Cost of your coffee per ${unit}`} height={190} />
          <CostFoot priced={d.cost.priced} unpricedCups={d.cost.unpriced} unpricedG={costTl.unpricedG} />
        </ChartCard>

        <ChartCard testId="chart-rating-trend" title={`Average rating per ${unit}`} sub={`Rated brews only · 1★ red to 5★ green`}
          table={{ head: [unit[0].toUpperCase() + unit.slice(1), "Average rating", "Rated brews"], rows: tl.filter((b) => b.rated).map((b) => [b.label, `${(b.ratingSum / b.rated).toFixed(1)}★`, b.rated]) }}>
          <ColumnChart top={5} height={190} ariaLabel={`Average rating per ${unit}`} unit={["★", "★"]} format={(n) => n.toFixed(1)}
            data={tl.map((b) => {
              const avg = b.rated ? b.ratingSum / b.rated : 0;
              return { label: b.label, value: avg, color: b.rated ? rateColor(avg) : undefined, none: b.rated ? undefined : "No rated brews",
                detail: b.rated ? `${b.rated} rated brew${b.rated === 1 ? "" : "s"}` : undefined };
            })} />
        </ChartCard>

        <ChartCard testId="chart-ratings" title="Brew ratings" sub={`${d.inP.filter((b) => b.rating != null).length} rated`}
          table={{ head: ["Rating", "Brews"], rows: ratingCounts(d.inP).map((c) => [c.label, c.count]) }}>
          <ColumnChart data={ratingCounts(d.inP).map((c) => ({ label: c.label, value: c.count, color: rateColor(c.stars) }))} unit={["brew", "brews"]} ariaLabel="Brews by rating" height={170} labelGap={24} />
        </ChartCard>

        <ChartCard testId="chart-ratios" title="Brew ratios" sub="Water to coffee"
          table={{ head: ["Ratio", "Brews"], rows: ratioCounts(d.inP).map((c, i) => [RATIO_BINS[i], c]) }}>
          <ColumnChart data={ratioCounts(d.inP).map((c, i) => ({ label: RATIO_BINS[i], value: c }))} unit={["brew", "brews"]} height={170} ariaLabel="Brews by ratio" labelGap={34} />
        </ChartCard>


      </div>
      </>}

      {tab === "gear" && <>
      <div className="insight-section-head">
        <div>
          <h2 className="insight-section">Gear and recipes</h2>
          <div className="muted small">{measure === "grams" ? "Coffee used with each, this period." : "Brews with each, this period."}</div>
        </div>
        <div className="row wrap section-picks">
          <ChartKind value={gearChart} onChange={setGearChart} label="Gear and recipes as" />
          <div className="seg big" role="group" aria-label="Gear and recipes by">
            {([["brews", "Brews"], ["grams", "Coffee used"]] as const).map(([k, l]) => (
              <button key={k} className={measure === k ? "on" : ""} aria-pressed={measure === k} onClick={() => setMeasure(k)}>{l}</button>
            ))}
          </div>
        </div>
      </div>
      <div className="insights-grid">
        {gearShown.map(({ g, r }, i) => {
          const byGrams = measure === "grams";
          const what = g.title.replace(/s$/, "");
          return (
            <ChartCard key={g.title} wide={gearShown.length % 2 === 1 && i === gearShown.length - 1} testId={`chart-${g.title.toLowerCase().replace(/\s+/g, "-")}`} title={g.title}
              sub={byGrams ? `${grams(Math.round(r.total))} of coffee` : `${r.total} brew${r.total === 1 ? "" : "s"}`}
              table={byGrams ? gramTable(r, what) : rankTable(r, what, "Brews")}>
              <RankChart kind={gearChart} rows={byGrams ? gramRows(r) : rankRows(r, ["brew", "brews"])} total={byGrams ? grams(Math.round(r.total)) : String(r.total)} ariaLabel={`${g.title}: share of ${byGrams ? "coffee used" : "brews"}`}
                empty="No brews in this period." note={r.missing ? `${r.missing} brew${r.missing === 1 ? "" : "s"} without one recorded.` : undefined} />
            </ChartCard>
          );
        })}
      </div>
      </>}

      {tab === "coffee" && <>
      <div className="insight-section-head">
        <div>
          <h2 className="insight-section">Your coffee</h2>
          <div className="muted small" data-testid="coffee-scope-hint">{SCOPES[scope].hint}</div>
        </div>
        <div className="row wrap section-picks">
          <ChartKind value={coffeeChart} onChange={setCoffeeChart} label="Your coffee as" />
          <select className="pill-select" aria-label="Your coffee charts count" value={scope in SCOPES ? scope : "brewed"} onChange={(e) => setScope(e.target.value as Scope)}>
            {(Object.keys(SCOPES) as Scope[]).map((s) => <option key={s} value={s}>{SCOPES[s].label}</option>)}
          </select>
        </div>
      </div>
      <div className="insights-grid">
        {COFFEE_FIELDS.map((f, i) => {
          const byGrams = scope === "grams";
          // A blend counts under each of its components' origins, processes and species, so the subtitle counts each brew or bag once.
          const items = byValue(d.coffeeItems, f.field);
          const r0 = rankBy(items, (x) => x.value, (x) => x.rating, 8, byGrams ? (x) => x.doseG : undefined, (x) => (x.use ? 0 : 1), (x) => x.src);
          const once = d.coffeeItems.filter((x) => coffeeValues(x.bag, f.field).length);
          const onceTotal = byGrams ? once.reduce((a, x) => a + (x.doseG || 0), 0) : once.filter((x) => !x.use).length + (fromBrews ? 0 : once.filter((x) => x.use).length);
          const split = once.some((x) => coffeeValues(x.bag, f.field).length > 1);
          // With a blend counted under each value, a share is of the brews (or bags, or grams), not of the memberships: 1 of
          // 2 brews had Ethiopia in it = 50%, and the shares add up to more than 100% (the card's subtitle says why).
          const r = split && onceTotal > 0 ? { ...r0, rows: r0.rows.map((x) => ({ ...x, share: (byGrams ? x.value : x.count) / onceTotal })) } : r0;
          const shareUnit = byGrams ? "coffee used" : coffeeWord[1];
          const chartRows = byGrams ? gramRows(r) : rankRows(r, coffeeWord as [string, string]);
          const rows = split ? chartRows.map((row, i) => ({
            ...row, sliceValue: r.rows[i].foldedValue, coverage: `${pct(r.rows[i].share)} of ${shareUnit}`,
          })) : chartRows;
          const sliceBasis = split ? (byGrams ? "grams counted in each group" : "category counts") : undefined;
          const shareHeading = split ? `Share of ${shareUnit}` : "Share";
          const noBag = fromBrews ? d.coffeeItems.filter((x) => !x.bag && !x.use).length : 0;
          const what = f.label.replace(/s$/, "");
          return (
            // An odd card out takes the full width, like the Gear tab's, so the grid has no gap.
            <ChartCard key={f.field} wide={COFFEE_FIELDS.length % 2 === 1 && i === COFFEE_FIELDS.length - 1} testId={`chart-coffee-${f.field}`} title={f.label}
              sub={(byGrams ? `${grams(Math.round(onceTotal))} of coffee` : `${onceTotal} ${onceTotal === 1 ? coffeeWord[0] : coffeeWord[1]}`) + (split ? " · each coffee can count in several groups" : "")}
              table={byGrams ? gramTable(r, what, shareHeading) : rankTable(r, what, fromBrews ? "Brews" : "Bags", shareHeading)}>
              <RankChart kind={coffeeChart} rows={rows} sliceBasis={sliceBasis} total={byGrams ? grams(Math.round(onceTotal)) : String(onceTotal)} ariaLabel={`${f.label}: share of ${coffeeChart === "donut" ? sliceBasis ?? shareUnit : shareUnit}`} empty={fromBrews ? "No brews from Stash bags in this period." : "No bags yet."}
                note={noBag ? `${noBag} brew${noBag === 1 ? " wasn't" : "s weren't"} from a Stash bag.` : r.missing ? `${r.missing} without one recorded.` : undefined} />
            </ChartCard>
          );
        })}

        <ChartCard wide testId="chart-best" title="What you rate highest" sub={`Each one's average rating against yours${recipePick && bestBy !== "recipe" ? ` for ${recipePick}` : ""}${bestOverall != null ? `, ${bestOverall.toFixed(1)}★ across ${bestPool.length} rated brews` : ""}. Paler: fewer than 3 cups.`}
          action={
            <div className="row wrap chart-picks">
              <select className="pill-select small-select" aria-label="Rate by" value={bestBy} onChange={(e) => setBestBy(e.target.value as BestBy)}>
                {BEST_BY.map((f) => <option key={f.field} value={f.field}>{f.label}</option>)}
              </select>
              {bestRecipes.length > 1 && bestBy !== "recipe" && (
                <select className="pill-select small-select" aria-label="For recipe" value={recipePick} onChange={(e) => setBestRecipe(e.target.value)} data-testid="best-recipe">
                  <option value="">All recipes</option>
                  {bestRecipes.map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
              )}
            </div>
          }
          table={{ head: [bestLabel.replace(/ies$/, "y").replace(/s$/, ""), "Avg rating", "Against your average", "Rated brews"], rows: best.map((b) => [b.label, `${b.avgRating}★`, bestOverall != null ? `${b.avgRating! >= bestOverall ? "+" : "−"}${Math.abs(b.avgRating! - bestOverall).toFixed(1)}★` : "—", b.rated]) }}>
          {best.length > 0 && bestOverall != null
            ? <DriverList rows={best.map((b) => ({ label: b.label, avg: b.avgRating!, diff: b.avgRating! - bestOverall, n: b.rated }))} overall={bestOverall} few={3} />
            : <p className="muted small">{bestBy === "water" ? "Rate a few brews made with a water recipe and this fills in." : bestBy === "coffee" || bestBy === "recipe" || bestBy === "brewer" || bestBy === "grinder" ? "Rate a few brews and this fills in." : "Rate a few brews from Stash bags and this fills in."}</p>}
        </ChartCard>

        <StashTable bags={bags} brews={brews} uses={uses} />
      </div>
      </>}

      {(tab === "taste" || tab === "brewing") && <TasteSection view={tab} brews={d.inP} viewing={who === "me" ? undefined : { whose: others.find((u) => String(u.id) === who)?.name ?? null, selfId: Number(who) || 0 }} />}
    </div>
  );
}
