// More → Insights: your coffee habits and preferences at a glance, in five tabs (#/brew/insights/<tab>): Overview,
// Coffee, Setup, Taste, Brewing. Everything below the filter row follows the same period and whose brews (both kept
// across tabs); Taste and Brewing share their own filters and weighting (Taste.tsx).
import { accessoryNames } from "../../shared/accessories";
import { basketLabels, basketWords } from "../../shared/basket";
import { prepToolNames } from "../../shared/puckprep";
import { filterField, filterNames } from "../../shared/coffeefilter";
import { groundWith } from "../../shared/grindsize";
import { useEffect, useMemo, useState } from "react";
import { useData, useBandedBags, usePref, useMoney, useTabRow } from "../ui";
import { api, type Brew, type Gear } from "../api";
import { useBrewDialogs } from "../brew/BrewLog";
import { useBasketLabels } from "../brew/BasketSelect";
import { useBrewVocab } from "../brew/Advice";
import { methodOf } from "../grindui";
import { accessoryGroups } from "../../shared/gear";
import { asksDrink, drinkKind, hasMilk } from "../../shared/drinks";
import { filterEditArg } from "../brew/Gear";
import { DrillSheet, drillLeft, type Drill, type Owned } from "./Drill";
import { groupText, textKey } from "../../shared/filters";
import { useMe } from "../Auth";
import { METHOD_LABELS, type Method } from "../../shared/grind";
import {
  PERIODS, periodRange, previousRange, inRange, autoUnit, timeline, rankBy, bestRated, weekHours, WEEKDAYS, HOURS,
  ratingCounts, ratioCounts, gramsOf, brewsMade, cupsDrank, coffeeBrews, eventTimeline, RATIO_BINS, cumulative, gramsEvents, spendEvents, gearSpendEvents, filterSpendEvents, gearCost, streak, kpis, costPerCup, costTimeline, COFFEE_FIELDS, brewBag, brewDate, byValue, coffeeValues,
  pct, usesInRange, dailyCaffeine, householdCaffeine, dayKey, calendarDateForZone, type InsightUse, type Period, type Unit, type InsightBag, type CoffeeField, type Ranked, type CoffeeUse, type InsightEvent,
} from "../../shared/insights";
import { StashTable } from "./StashTable";
import { ChartCard, ColumnChart, RankChart, Heatmap, LineChart, DriverList, rateColor } from "./charts";
import { MetricCards } from "../cards";
import { TasteSection, CoffeeSettings } from "./Taste";
import { CaffeineDrinkDialog } from "./CaffeineDrink";
import { caffeineShareMg, drinkCups, type CaffeineDrink } from "../../shared/caffeine";
import { type CaffeineCup, CaffeineChart, caffeineTodayWords, useCaffeineLimit } from "./Caffeine";
import { CaffeineInfo } from "../CaffeineInfo";
import { Seg } from "../parts";

export const INSIGHT_TABS = [
  { id: "overview", label: "Overview" }, { id: "coffee", label: "Coffee" }, { id: "setup", label: "Setup" }, { id: "taste", label: "Taste" }, { id: "brewing", label: "Brewing" },
] as const;
export type InsightTab = (typeof INSIGHT_TABS)[number]["id"];
// "gear" = the Setup tab's old name (links and bookmarks from before 2026-12-21).
export const insightTab = (arg: string): InsightTab => (arg === "gear" ? "setup" : INSIGHT_TABS.some((t) => t.id === arg) ? (arg as InsightTab) : "overview");

/** The Insights tabs, under the title bar like Settings' (the row scrolls on a narrow screen). */
export function InsightsTabs({ active }: { active: string }) {
  const on = insightTab(active);
  const nav = useTabRow(on);
  return (
    <nav className="tabs" aria-label="Insights sections" data-testid="insights-tabs" ref={nav}>
      {/* Tabs are views of one page: switching replaces the history entry, so Back (‹ More) leaves Insights rather than stepping through tabs. */}
      {INSIGHT_TABS.map((t) => <a key={t.id} href={`#/brew/insights/${t.id}`} className={on === t.id ? "on" : ""} aria-current={on === t.id ? "page" : undefined}
        onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); location.replace(`#/brew/insights/${t.id}`); }}>{t.label}</a>)}
    </nav>
  );
}

type Scope = "brewed" | "grams" | "stash" | "all";
/** What the "Your coffee" charts count. Only those charts; brews and grams follow the period, bags don't. */
const SCOPES: Record<Scope, { label: string; hint: string }> = {
  brewed: { label: "Cups in this period", hint: "Cups drunk in the period, grouped by their Stash bags." },
  grams: { label: "Coffee used in this period", hint: "Coffee from cups drunk in the period, guests' included, and Use coffee taps, grouped by Stash bag." },
  stash: { label: "Bags in your stash now", hint: "Open and unopened bags today (the period doesn't apply)." },
  all: { label: "Every bag you've had", hint: "All bags, finished ones included (the period doesn't apply)." },
};

/** Whole grams; less than one keeps a decimal, so a little coffee never reads as none. */
const wholeGrams = (g: number) => (g > 0 && g < 1 ? Math.max(0.1, Math.round(g * 10) / 10) : Math.round(g));

/** The charts showing every row ("Show all"), kept until the app reloads: opening a brew and coming back finds them as they were. */
let shownInFull: string[] = [];
/** Rows in "What you rate highest" before "Show all". */
const BEST_ROWS = 12;

/** Bars or Donut for a section's ranked charts. */
function ChartKind({ value, onChange, label }: { value: "bars" | "donut"; onChange: (v: "bars" | "donut") => void; label: string }) {
  return <Seg big label={label} value={value} onChange={onChange} options={[["donut", "Donut"], ["bars", "Bars"]]} />;
}

/** Under the cost chart: what Cost per cup averages, and what wasn't counted for want of a price. */
function CostFoot({ priced, unpricedCups, unpricedG, household, guests }: { priced: number; unpricedCups: number; unpricedG: number; household: boolean; guests: boolean }) {
  const parts = [
    priced ? `The average uses ${priced} ${household ? (priced === 1 ? "brew" : "brews") : (priced === 1 ? "cup" : "cups")}. ${household ? "Each brew uses its full dose." : "Shared brews use the selected drinker’s share."} ${guests ? "Guests' coffee and Use coffee count" : "Use coffee counts"} only in the chart.` : null,
    unpricedG > 0 ? `${Math.round(unpricedG)} g from bags without a price or size isn't counted${unpricedCups && !guests ? ` (${unpricedCups} cup${unpricedCups === 1 ? "" : "s"})` : ""}.` : null,
  ].filter(Boolean);
  return parts.length ? <p className="muted small insight-foot" data-testid="cost-foot">{parts.join(" ")}</p> : null;
}
const gramsParts = (g: number) => g >= 1000
  ? { value: (g / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 }), unit: "kg" }
  : { value: String(g), unit: "g" };
const grams = (g: number) => {
  const { value, unit } = gramsParts(g);
  return `${value} ${unit}`;
};

/** "+3 vs the previous 30 days" (neutral: more brewing isn't good or bad). */
function delta(now: number | null, prev: number | null, period: Period, f: (n: number) => string = String, step = 0.1): string | null {
  if (now == null || prev == null || !PERIODS[period].days) return null;
  // Rounded to the step's decimals: a plain round × step leaves float dust (3 × 0.1 = 0.30000000000000004).
  const d = Number((Math.round((now - prev) / step) * step).toFixed(Math.max(0, Math.ceil(-Math.log10(step)))));
  const when = `the previous ${PERIODS[period].label}`;
  return d === 0 ? `Same as ${when}` : `${d > 0 ? "▲ +" : "▼ −"}${f(Math.abs(d))} vs ${when}`;
}

type BestBy = CoffeeField | "coffee" | "recipe" | "brewer" | "grinder" | "water" | "basket" | "filter";
const BEST_BY: { field: BestBy; label: string }[] = [
  { field: "coffee", label: "Coffees" }, ...COFFEE_FIELDS, // Varieties is one of them (after Species)
  { field: "recipe", label: "Recipes" }, { field: "brewer", label: "Brewers" }, { field: "grinder", label: "Grinders" }, { field: "water", label: "Waters" }, { field: "basket", label: "Baskets" }, { field: "filter", label: "Filters" },
];

type Bought = { bag: InsightBag; gear?: never } | { gear: Owned; bag?: never };

/** Running totals use a day's contributions. Columns use the whole day, week or month. */
function EventChart<T>({ title, testId, events, range, unit, format, tickFormat, sub, onDay, children, pick }: {
  /** Another choice before how it's shown. */ pick?: React.ReactNode;
  title: string; testId: string; events: InsightEvent<T>[]; range: { from: Date; to: Date }; unit: Unit;
  format: (n: number) => string; tickFormat?: (n: number) => string; sub?: string; onDay: (title: string, label: string, items: T[]) => void; children?: React.ReactNode;
}) {
  const [running, setRunning] = useState(true);
  const points = useMemo(() => cumulative(events, range), [events, range]);
  const columns = useMemo(() => eventTimeline(events, range, unit), [events, range, unit]);
  const total = format(points.at(-1)?.total ?? 0);
  const label = running ? title : `${title} per ${unit}`;
  const open = (b: { label: string; items: T[] }) => b.items.length ? () => onDay(label, b.label, b.items) : undefined;
  return <ChartCard title={label} testId={testId} sub={`${running ? "Running total · " : ""}${total}${sub ? ` · ${sub}` : ""}`}
    controls={<>{pick}<Seg label={`${title} display`} value={running} onChange={setRunning} options={[[true, "Running total"], [false, `Per ${unit}`]]} /></>}
    table={running ? { head: ["Day", "That day", "Total"], rows: points.filter((b) => b.items.length).map((b) => [b.label, format(b.day), format(b.total)]) }
      : { head: [unit, label], rows: columns.filter((b) => b.items.length).map((b) => [b.label, format(b.value)]) }}>
    {running ? <LineChart data={points.map((b) => ({ label: b.label, day: b.day, value: b.total, open: open(b) }))} format={format} tickFormat={tickFormat} ariaLabel={`${title}, running total`} />
      : <ColumnChart data={columns.map((b) => ({ label: b.label, value: b.value, open: open(b) }))} format={format} tickFormat={tickFormat} unit={["", ""]} ariaLabel={label} />}
    {children}
  </ChartCard>;
}

export function Insights({ tab: tabArg = "" }: { tab?: string }) {
  const tab = insightTab(tabArg);
  // An old #/brew/insights/gear link shows the Setup tab under its own address.
  useEffect(() => { if (tabArg === "gear") history.replaceState(history.state, "", "#/brew/insights/setup"); }, [tabArg]);
  const { brews: myBrews, loaded, settings, setup, gear, filters } = useData();
  const bags = useBandedBags(); // elevation bands in the person's unit (Your coffee, What you rate highest)
  const { fmt: money, tick } = useMoney();
  const { me } = useMe();
  // Whose brews: yours, or (when the household shares Insights) everyone's or one person's.
  const others = me.signin && settings.sharing.insights ? (me.household ?? []).filter((u) => u.id !== me.user?.id) : [];
  const [whoPick, setWho] = usePref<string>("insights.who", "me");
  const who = (whoPick === "household" && others.length > 0) || others.some((u) => String(u.id) === whoPick) ? whoPick : "me";
  const [theirs, setTheirs] = useState<{ who: string; brews: Brew[] } | null>(null);
  useEffect(() => {
    if (who === "me") return;
    let live = true;
    api.get<Brew[]>(`/api/brews?who=${who}`).then((b) => live && setTheirs({ who, brews: b }), () => live && setWho("me"));
    return () => { live = false; };
  }, [who, myBrews]); // eslint-disable-line react-hooks/exhaustive-deps
  const brews = who === "me" ? myBrews : theirs?.who === who ? theirs.brews : [];
  const person = others.find((u) => String(u.id) === who);
  const subject = who === "household" ? "household" : person?.id ?? me.user?.id ?? 1;
  const dialogs = useBrewDialogs(who === "me" ? undefined : { whose: person?.name ?? null, selfId: person?.id });
  const [drill, setDrill] = useState<Drill | null>(drillLeft);
  const [inFull, setInFull] = useState(shownInFull);
  /** A chart's "Show all" (undefined when nothing is left out). */
  const showAllOf = (id: string, total: number, from: number, hidden: boolean) => hidden ? { from,
    open: inFull.includes(id), total,
    onToggle: () => setInFull((x) => (shownInFull = x.includes(id) ? x.filter((y) => y !== id) : [...x, id])),
  } : undefined;
  // "Use coffee" taps (grams without a brew), for the same person or people; reloaded when bags change (a tap changes one).
  const [usesFor, setUsesFor] = useState<{ who: string; uses: InsightUse[] } | null>(null);
  useEffect(() => {
    let live = true;
    api.get<InsightUse[]>(`/api/coffee-uses${who === "me" ? "" : `?who=${who}`}`).then((u) => live && setUsesFor({ who, uses: u }), () => live && setUsesFor({ who, uses: [] }));
    return () => { live = false; };
  }, [who, bags]);
  const uses = usesFor?.who === who ? usesFor.uses : [];
  // Caffeine from drinks nobody brewed here, for the same person or people.
  const [othersFor, setOthersFor] = useState<{ who: string; list: CaffeineDrink[] } | null>(null), [othersTurn, setOthersTurn] = useState(0);
  useEffect(() => {
    let live = true;
    api.get<CaffeineDrink[]>(`/api/caffeine-drinks${who === "me" ? "" : `?who=${who}`}`).then((l) => live && setOthersFor({ who, list: l }), () => live && setOthersFor({ who, list: [] }));
    return () => { live = false; };
  }, [who, othersTurn, bags]);
  const notBrewed = useMemo(() => (othersFor?.who === who ? othersFor.list : []), [othersFor, who]);
  const [editDrink, setEditDrink] = useState<CaffeineDrink | null>(null);
  const [period, setPeriod] = usePref<Period>("insights.period", "30d");
  const [scopePick, setScope] = usePref<Scope>("insights.scope", "brewed");
  const scope = scopePick in SCOPES ? scopePick : "brewed";
  const [unitPick, setUnitPick] = useState<Unit | null>(null);
  const [bestBy, setBestBy] = useState<BestBy>("origin");
  const [bestRecipe, setBestRecipe] = useState(""); // "" = every recipe
  /** What you brew with (Setup tab) ranked by number of brews, or by grams of coffee. */
  const [measure, setMeasure] = usePref<"brews" | "grams">("insights.measure", "brews");
  // Bars or donuts, per section, remembered on this device.
  const [coffeeChart, setCoffeeChart] = usePref<"bars" | "donut">("insights.coffeeChart", "bars");
  // The Setup tab's (stored under its old name, so the choice is kept).
  const [setupChart, setSetupChart] = usePref<"bars" | "donut">("insights.gearChart", "bars");
  const brewVocab = useBrewVocab(), allBaskets = useBasketLabels();
  const p: Period = period in PERIODS ? period : "30d";
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    const update = () => setClock(new Date());
    const interval = window.setInterval(update, 60_000);
    window.addEventListener("focus", update);
    return () => { window.clearInterval(interval); window.removeEventListener("focus", update); };
  }, []);
  const day = dayKey(clock);
  const now = brewDate(day);
  const caffeineDate = useMemo(() => calendarDateForZone(setup?.timeZone), [setup?.timeZone]);
  const caffeineDay = dayKey(caffeineDate(clock.toISOString()));

  const fromBrews = scope === "brewed" || scope === "grams";
  const d = useMemo(() => {
    const dates = [...brews.map((b) => brewDate(b.brewedAt)), ...uses.map((u) => new Date(u.usedAt))]; // "all time" starts at the first brew or use
    const first = dates.length ? dates.reduce((a, b) => (a < b ? a : b)) : null;
    const range = periodRange(p, now, first);
    const prev = previousRange(p, range);
    const made = brewsMade(brews, subject);
    const drank = cupsDrank(brews, subject);
    const usedFrom = coffeeBrews(brews, subject); // what your guests had counts as coffee you used
    const madeInP = inRange(made, range);
    const drankInP = inRange(drank, range);
    const usedInP = inRange(usedFrom, range);
    const taps = usesInRange(uses, range);
    const bagMap = new Map<number, InsightBag>(bags.map((b) => [b.id, b]));
    const k = kpis(made, bags, range, uses, drank, usedFrom);
    const kPrev = prev ? kpis(made, bags, prev, uses, drank, usedFrom) : null;
    const coffeeItems: { bag: InsightBag | null; rating: number | null; doseG: number; brew?: Brew; use?: InsightUse }[] =
      fromBrews ? [
        ...(scope === "grams" ? usedInP : drankInP).map((brew) => ({ bag: brewBag(brew, bagMap), rating: brew.rating, doseG: gramsOf(brew), brew })),
        ...(scope === "grams" ? taps.map((use) => ({ bag: use.inventoryId != null ? bagMap.get(use.inventoryId) ?? null : null, rating: null, doseG: use.grams, use })) : []),
      ]
        : bags.filter((b) => scope === "all" || b.status !== "finished").map((b) => ({ bag: b, rating: b.rating ?? null, doseG: 0 }));
    const ratedWithBag = drankInP.filter((b) => b.rating != null).map((b) => ({
      bag: brewBag(b, bagMap), rating: b.rating, recipe: b.recipeName, coffee: b.coffee, water: b.waterName ?? null, basket: basketWords(b.basket), filters: filterNames(b.filters) ?? [],
      brewer: b.brewerName, grinder: groundWith(b), brew: b,
    }));
    const cost = costPerCup(drankInP, bagMap, who === "household");
    const costPrev = prev ? costPerCup(inRange(drank, prev), bagMap, who === "household") : null;
    return { range, made, madeInP, drank, drankInP, usedInP, taps, k, kPrev, coffeeItems, ratedWithBag, bagMap, cost, costPrev };
  }, [brews, subject, bags, p, scope, uses, day]); // eslint-disable-line react-hooks/exhaustive-deps

  const unit = unitPick ?? autoUnit(d.range);
  const tl = useMemo(() => timeline(d.madeInP, d.range, unit, (b) => b.doseG ?? 0), [d, unit]);
  const ratingTl = useMemo(() => timeline(d.drankInP, d.range, unit), [d, unit]);
  const hours = useMemo(() => weekHours(d.madeInP), [d]);
  const ratings = useMemo(() => ratingCounts(d.drankInP), [d]);
  const ratios = useMemo(() => ratioCounts(d.madeInP), [d]);
  const used = useMemo(() => gramsEvents(d.usedInP, d.taps), [d]);
  const spend = useMemo(() => spendEvents(bags), [bags]);
  // Spending on coffee, gear or both: offered once some gear has a price (one without a date says so).
  const gearSpend = useMemo(() => gearSpendEvents(gear), [gear]);
  const filterSpend = useMemo(() => filterSpendEvents(filters), [filters]);
  const [spendPick, setSpendOf] = usePref<"coffee" | "filters" | "gear" | "both">("insights.spend", "coffee"); // "both" = everything
  const gearPriced = gear.some((g) => g.price != null), filtersPriced = filters.some((f) => f.price != null || f.packs?.length);
  const spendOf = spendPick === "filters" ? (filtersPriced ? "filters" : "coffee") : spendPick === "gear" ? (gearPriced ? "gear" : "coffee") : gearPriced || filtersPriced ? spendPick : "coffee";
  const has = (x: "coffee" | "filters" | "gear") => spendOf === x || (spendOf === "both" && (x === "coffee" || (x === "gear" ? gearPriced : filtersPriced)));
  const spent: InsightEvent<Bought>[] = useMemo(() => [
    ...(has("coffee") ? spend.events.map((e) => ({ ...e, item: { bag: e.item } })) : []),
    ...(has("filters") ? filterSpend.events.map((e) => ({ ...e, item: { gear: { id: filterEditArg(e.item.id), type: "filter" as const, name: e.item.name, kind: null, price: e.value, acquiredDate: dayKey(e.date), retiredDate: null } } })) : []),
    ...(has("gear") ? gearSpend.events.map((e) => ({ ...e, item: { gear: e.item } })) : []),
  ], [spend, gearSpend, filterSpend, spendOf, gearPriced, filtersPriced]);
  // All time starts at the first brew, but gear is often older than that.
  const spendRange = useMemo(() => p !== "all" || spendOf === "coffee" ? d.range : { ...d.range, from: spent.reduce((a, e) => (e.date < a ? e.date : a), d.range.from) }, [p, spendOf, spent, d]);
  const andWords = (l: (string | null)[]) => { const w = l.filter(Boolean) as string[]; return w.length > 1 ? `${w.slice(0, -1).join(", ")} and ${w.at(-1)}` : w[0] ?? ""; };
  const spendSkipped = andWords([has("coffee") && spend.skipped ? `${spend.skipped} bag${spend.skipped === 1 ? "" : "s"}` : null, has("filters") && filterSpend.skipped ? `${filterSpend.skipped} filter${filterSpend.skipped === 1 ? "" : "s"}` : null, has("gear") && gearSpend.skipped ? `${gearSpend.skipped} of your gear` : null]);
  const accessories = brewVocab?.accessories;
  const cost = useMemo(() => gearCost(gear, (g) => g.type === "grinder" ? "Grinders" : g.type === "brewer" ? "Brewers" : accessoryGroups([g], accessories ?? [])[0].title), [gear, accessories]);
  const usedTl = useMemo(() => eventTimeline(used, d.range, unit), [used, d, unit]);
  const caffeineCups = useMemo((): CaffeineCup[] => [...d.drank, ...drinkCups(notBrewed)], [d.drank, notBrewed]);
  const caffeineRange = useMemo(() => {
    const today = brewDate(caffeineDay);
    const first = p === "all" ? caffeineCups.reduce((earliest, brew) => {
      const date = caffeineDate(brew.brewedAt);
      return date < earliest ? date : earliest;
    }, today) : null;
    return periodRange(p, today, first);
  }, [caffeineCups, p, caffeineDate, caffeineDay]);
  const caffeine = useMemo(() => (who === "household" || tab !== "overview" ? null : dailyCaffeine(caffeineCups, caffeineRange, unit, caffeineDate)),
    [caffeineCups, who, tab, caffeineRange, unit, caffeineDate]);
  // The household: an average person's, with no limit (each has their own).
  const shared = useMemo(() => (who !== "household" || tab !== "overview" ? null : householdCaffeine(caffeineCups, caffeineRange, unit, caffeineDate)),
    [caffeineCups, who, tab, caffeineRange, unit, caffeineDate]);
  // The same limit the caffeine chart shows (another person's is fetched; none for the household).
  const caffeineLimit = useCaffeineLimit(person?.id, settings.dailyCaffeineLimitMg);
  const costTl = useMemo(() => costTimeline(d.usedInP, d.taps, d.bagMap, d.range, unit), [d, unit]);
  const nBrews = d.madeInP.length;
  const brewStreak = streak(d.made, now);
  const madeWords = who === "me" ? "brews you made" : person ? `brews ${person.name} made` : "household brews";
  const drankWords = who === "me" ? "cups you drank" : person ? `cups ${person.name} drank` : "household brews";
  // Guests' coffee counts as the brewer's in Coffee used and the cost chart (never in cost per cup): say so when there is some.
  const guestsIn = who !== "household" && d.usedInP.some((b) => (b.usedShare ?? 0) > (b.share ?? 1));
  const cupNoun = who === "household" ? "brew" : "cup";
  const cupWord: [string, string] = [cupNoun, `${cupNoun}s`];
  const coffeeWord: [string, string] = fromBrews ? cupWord : ["bag", "bags"];
  const periodLabel = PERIODS[p].label;
  const openDrill = (title: string, value: string, details: Omit<Drill, "title">) =>
    setDrill({ title: `${title}: ${value}`, testId: "insights-drill", period: periodLabel, ...details });
  const brewMark = (title: string, value: string, cups: Brew[], noun: "brew" | "cup" = "brew") =>
    cups.length ? () => openDrill(title, value, { cups, noun }) : undefined;
  /** A filter's brews, in parts by what it was used together with (when it sometimes was). */
  const filterMark = (value: string, cups: Brew[]) => {
    const used = cups.map((brew) => ({ brew, others: (filterNames(brew.filters) ?? []).filter((n) => textKey(n) !== textKey(value)).sort((a, b) => a.localeCompare(b)).join(" and ") }));
    const together = groupText(used.filter((x) => x.others), (x) => x.others).sort((a, b) => b.items.length - a.items.length || a.label.localeCompare(b.label));
    const alone = used.filter((x) => !x.others).map((x) => x.brew);
    const groups = [...together.map((g) => ({ label: `With ${g.label}`, cups: g.items.map((x) => x.brew) })), ...(alone.length ? [{ label: "Only this filter", cups: alone }] : [])];
    return () => setDrill({ title: value, testId: "insights-drill", period: periodLabel, cups, noun: "brew", groups: together.length ? groups : undefined });
  };
  const openCoffee = (title: string, value: string, items: CoffeeUse<Brew>[]) => openDrill(title, value, {
    cups: items.flatMap((x) => x.brew ? [x.brew] : []), uses: items.flatMap((x) => x.use ? [x.use] : []), noun: "brew", coffeeGrams: true,
  });

  const rankRows = (r: { rows: Ranked[] }, word: [string, string]) =>
    r.rows.map((x) => ({ other: !!x.other, label: x.other ? `Other (${x.other})` : x.label, value: x.count, figure: `${x.count} ${x.count === 1 ? word[0] : word[1]}`, sub: [pct(x.share), x.avgRating != null ? `${x.avgRating}★` : null].filter(Boolean).join(" · ") }));
  const rankTable = (r: { rows: Ranked[] }, what: string, count: string, share = "Share") =>
    ({ head: [what, count, share, "Avg rating"], rows: r.rows.map((x) => [x.other ? `Other (${x.other})` : x.label, x.count, pct(x.share), x.avgRating ?? "—"]) });
  // Setup by grams: the figure is the coffee, the brew count moves to the secondary text.
  const gramRows = (r: { rows: Ranked[] }, words: [string, string] = ["brew", "brews"]) =>
    r.rows.map((x) => ({ other: !!x.other, label: x.other ? `Other (${x.other})` : x.label, value: x.value, figure: grams(wholeGrams(x.value)),
      sub: [pct(x.share), `${x.count} ${words[x.count === 1 ? 0 : 1]}`, x.avgRating != null ? `${x.avgRating}★` : null].filter(Boolean).join(" · ") }));
  const gramTable = (r: { rows: Ranked[] }, what: string, share = "Share", count = "Brews") =>
    ({ head: [what, "Coffee (g)", share, count, "Avg rating"], rows: r.rows.map((x) => [x.other ? `Other (${x.other})` : x.label, wholeGrams(x.value), pct(x.share), x.count, x.avgRating ?? "—"]) });


  if (!loaded) return <p className="muted">Loading…</p>;
  const viewingLoading = (who !== "me" && theirs?.who !== who) || usesFor?.who !== who;
  const sharedStash = me.signin && settings.sharing.stash;
  const stashSpend = sharedStash ? "Household spend" : "Spent on bags";
  const stashSubject = sharedStash ? "the shared stash" : "your stash";

  // Drinks: what each brew was (its drink, else what its method makes: filter coffee, cold brew), shown once there are two kinds.
  // Milks: among the milk drinks, shown once some brew records one. A recorded drink
  // counts as it is (the server keeps one only for those methods, or when none is known), so a brew on someone's private brewer
  // isn't guessed to be a pour-over (owner's choice 2026-12-21).
  const drinkBrew = (b: Brew) => Boolean(b.drink || b.milkG != null || b.milkType) || Boolean(brewVocab && asksDrink(methodOf(b, gear), brewVocab));
  const kindOf = (b: Brew) => (brewVocab ? drinkKind(b, methodOf(b, gear), brewVocab) : b.drink ?? null);
  // "Baskets", "Caps" or both: what the brewers behind these brews call theirs.
  const inBasket = new Set(d.madeInP.filter((b) => b.basket).map((b) => b.brewerId)), basketTitle = basketLabels(gear.filter((g) => inBasket.has(g.id)), brewVocab).many;
  const setupCards: { title: string; key?: (b: Brew) => string | null; many?: (b: Brew) => string[]; only?: (b: Brew) => boolean; /** Under the title: which brews it counts, and how one with several counts. */ of?: string; several?: string }[] = [
    { title: "Brewers", key: (b) => b.brewerName },
    { title: "Grinders", key: groundWith },
    { title: "Recipes", key: (b) => b.recipeName },
    { title: "Grind categories", key: (b) => (b.method ? METHOD_LABELS[b.method as Method] ?? b.method : null) },
    { title: "Waters", key: (b) => b.waterName ?? null },
    { title: basketTitle, key: (b) => basketWords(b.basket), only: (b) => b.basket != null },
    { title: "Drinks", key: kindOf, only: (b) => drinkBrew(b) || kindOf(b) != null },
    // Two filters in one brew count under each, like the Coffee filter filter. Methods brewed without one are left out.
    { title: "Filters", many: (b) => filterNames(b.filters) ?? [], only: (b) => b.filters != null || filterField(methodOf(b, gear), null, brewVocab) !== "hidden", of: " with a filter choice", several: "stacked filters count separately" },
    // Every tool a brew was prepared with counts it.
    { title: "Puck prep tools", many: (b) => prepToolNames(b.puckPrep), only: (b) => b.puckPrep != null, of: " with puck prep", several: "each tool counts separately" },
    { title: "Accessories", many: (b) => accessoryNames(b.accessories), only: (b) => b.accessories != null, of: " with accessories", several: "each one counts separately" },
    { title: "Milks", key: (b) => b.milkType ?? null, only: (b) => drinkBrew(b) && Boolean(brewVocab && hasMilk(b, brewVocab)) },
  ];
  // Waters, prep tools, accessories and filters only when some brew recorded one; an odd card out spans the row.
  const setupShown = (tab === "setup" ? setupCards : [])
    .map((g) => {
      const pool = g.only ? d.madeInP.filter(g.only) : d.madeInP, grams = (b: Brew) => b.doseG ?? 0;
      const items = pool.flatMap((brew) => { const vs = g.many ? g.many(brew) : [g.key!(brew)]; return (vs.length ? vs : [null]).map((value) => ({ value, brew })); });
      const ranked = rankBy(items, (x) => x.value, (x) => x.brew.rating, 8, measure === "grams" ? (x) => grams(x.brew) : undefined, undefined, (x) => x.brew);
      const inRows = (rows: typeof ranked.rows) => rows.map((x) => ({ ...x, items: x.items.map((i) => i.brew) }));
      const r = { ...ranked, rows: inRows(ranked.rows), all: inRows(ranked.all) };
      // A brew with two filters or tools: shares are of the brews (or their coffee), so they can add up to more than 100%.
      const once = pool.filter((b) => g.many?.(b).length), split = once.some((b) => g.many!(b).length > 1);
      const total = !split ? r.total : measure === "grams" ? once.reduce((a, b) => a + grams(b), 0) : once.length;
      const shares = (rows: typeof r.rows) => split && total > 0 ? rows.map((x) => ({ ...x, share: (measure === "grams" ? x.value : x.count) / total })) : rows;
      return { g, split, total, r: { ...r, rows: shares(r.rows) }, full: { ...r, rows: shares(r.all) } };
    })
    .filter(({ g, r }) => g.title === "Drinks" || g.title === basketTitle ? r.rows.length > 1 : !["Waters", "Puck prep tools", "Accessories", "Filters", "Milks"].includes(g.title) || r.rows.length > 0);
  // Filters and puck prep tools sit side by side: when Filters would start on the right, the card before them goes after.
  const filtersAt = setupShown.findIndex((x) => x.g.title === "Filters");
  if (filtersAt % 2 === 1 && setupShown[filtersAt + 1]?.g.title === "Puck prep tools") setupShown.splice(filtersAt + 1, 0, ...setupShown.splice(filtersAt - 1, 1));
  // What you rate highest: a bag field, the coffee itself (the bag's name, else what was typed), a variety (a bag with
  // several counts toward each), the recipe, brewer, grinder or water; optionally for one recipe (which coffee / water
  // suits it best). Each value against the average of the same brews; values with one or two cups are drawn paler.
  const bestRecipes = groupText(d.ratedWithBag, (x) => x.recipe).map((g) => g.label).sort((a, b) => a.localeCompare(b));
  const recipePick = bestRecipes.find((r) => textKey(r) === textKey(bestRecipe)) ?? "";
  const bestPool = d.ratedWithBag.filter((x) => bestBy === "recipe" || !recipePick || (x.recipe && textKey(x.recipe) === textKey(recipePick)));
  // A blend counts toward each of its components' values.
  const bestItems: ((typeof bestPool)[number] & { value: string | null })[] = COFFEE_FIELDS.some((f) => f.field === bestBy) ? byValue(bestPool, bestBy as CoffeeField)
    : bestBy === "filter" ? bestPool.flatMap((x) => x.filters.map((value) => ({ ...x, value })))
    : bestPool.map((x) => ({ ...x, value: null }));
  const bestOverall = bestPool.length ? bestPool.reduce((a, x) => a + x.rating!, 0) / bestPool.length : null;
  const bestAll = bestRated(bestItems,
    (x) => (bestBy === "coffee" ? x.bag?.name ?? x.coffee : bestBy === "water" ? x.water
      : bestBy === "recipe" ? x.recipe : bestBy === "brewer" ? x.brewer : bestBy === "grinder" ? x.grinder : x.value),
    (x) => x.rating, 1, Infinity);
  const bestShow = showAllOf("best", bestAll.length, BEST_ROWS, bestAll.length > BEST_ROWS);
  const best = bestShow?.open ? bestAll : bestAll.slice(0, BEST_ROWS);
  const bestBys = BEST_BY.map((f) => (f.field === "basket" ? { ...f, label: allBaskets.many } : f)), bestLabel = bestBys.find((f) => f.field === bestBy)!.label;
  const bestTitle = who === "me" ? "What you rate highest" : person ? `What ${person.name} rates highest` : "What the household rates highest";

  // Nothing brewed or used yet: one place to start instead of a page of empty cards. The Coffee tab still has your bags.
  if (!others.length && loaded && usesFor?.who === who && othersFor?.who === who && !brews.length && !uses.length && !(tab === "overview" && notBrewed.length) && !(tab === "coffee" && bags.length)
    && !(tab === "overview" && (gearPriced || filtersPriced)) && !(tab === "setup" && cost.total > 0)) return (
    <div className="stack insights" data-testid="insights">
      <section className="card stack" data-testid="insights-empty">
        <h2>Nothing to show yet</h2>
        <p className="muted small">Your charts fill in as you log brews.</p>
        <div className="row wrap"><a className="button primary" href="#/brew/recipes">Brew a recipe</a></div>
      </section>
    </div>
  );

  return (
    <div className="stack insights" data-testid="insights">
      <div className="insight-filters" role="group" aria-label="What to show">
        {others.length > 0 && (
          <Seg big label="Whose brews" testId="insights-who" value={who} onChange={setWho} options={[["me", "Me"], ["household", "Household"], ...others.map((u) => [String(u.id), u.name] as const)]} />
        )}
        <Seg big label="Period" value={p} onChange={(k) => { setPeriod(k); setUnitPick(null); }}
          options={(Object.keys(PERIODS) as Period[]).map((k) => [k, PERIODS[k].short, { title: PERIODS[k].label }] as const)} />
        {/* Every "per day / week / month" chart on Overview follows this, so it sits with the period, not on one card. */}
        {tab === "overview" && (
          <Seg big label="Group by" testId="insights-unit" value={unit} onChange={setUnitPick} options={[["day", "Day"], ["week", "Week"], ["month", "Month"]]} />
        )}
      </div>

      {viewingLoading ? <p className="muted" role="status">Loading Insights…</p> : tab === "overview" && <>
      <div className="insight-kpis" data-testid="insight-kpis">
      <MetricCards label="Headline numbers" className="insight-hero" max={2} tiles={[
        { key: "cup", label: `Brews made · ${periodLabel.toLowerCase()}`, value: nBrews.toLocaleString(), valueTestId: "hero-brews", featured: true,
          spark: tl.map((b) => b.brews),
          sub: delta(d.k.brews, d.kPrev?.brews ?? null, p) ?? `Since ${d.range.from.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}` },
        { key: "dose", label: "Coffee used", ...gramsParts(d.k.grams), testId: "kpi-grams", featured: true,
          spark: usedTl.map((b) => b.value),
          sub: delta(d.k.grams, d.kPrev?.grams ?? null, p, grams) },
        { key: "rating", label: "Average rating", value: d.k.avgRating != null ? `${d.k.avgRating}★` : "—", featured: true,
          spark: ratingTl.map((b) => (b.rated ? b.ratingSum / b.rated : null)),
          sub: delta(d.k.avgRating, d.kPrev?.avgRating ?? null, p, (x) => `${x}★`) },
        ...(caffeine ? [{ key: "caffeine" as const, label: "Avg daily caffeine", value: Math.round(caffeine.average).toLocaleString(),
          unit: "mg", featured: true, testId: "kpi-caffeine", action: <CaffeineInfo />, spark: caffeine.buckets.map((b) => b.value),
          sub: caffeineTodayWords(caffeine.today, caffeineLimit) }] : []),
        ...(shared ? [{ key: "caffeine" as const, label: "Avg daily caffeine", value: Math.round(shared.average).toLocaleString(),
          unit: "mg", featured: true, testId: "kpi-caffeine", action: <CaffeineInfo />, spark: shared.spark,
          sub: `Per person · ${shared.people} ${shared.people === 1 ? "person" : "people"}` }] : []),
      ]} />
      <MetricCards label="Overview totals" max={3} tiles={[
        { key: "ratio", label: "Average ratio", value: d.k.avgRatio != null ? `1:${d.k.avgRatio}` : "—" },
        { key: "dose", label: "Coffees", value: String(d.k.coffees), testId: "kpi-coffees" },
        { key: "bag", label: "Bags finished", value: String(d.k.bagsFinished) },
        { key: "cost", label: stashSpend, value: d.k.spent != null ? money(d.k.spent) : "—" },
        { key: "cost", label: who === "household" ? "Cost per brew" : "Cost per cup", value: d.cost.avg != null ? money(d.cost.avg) : "—", testId: "kpi-cup-cost", sub: delta(d.cost.avg, d.costPrev?.avg ?? null, p, money, 0.01) },
        ...(cost.total > 0 ? [{ key: "cost" as const, label: "Gear cost", value: money(cost.total), sub: "gear you still use, any period", testId: "kpi-gear-cost" }] : []),
        { key: "time", label: "Brewing streak", value: String(brewStreak), unit: brewStreak === 1 ? "day" : "days" },
      ]} />
      </div>

      {caffeine && <CaffeineChart key={who} intake={caffeine} unit={unit} limit={caffeineLimit}
        onBucket={(label, items) => setDrill({ title: "Caffeine", testId: "insights-drill", oneDay: unit === "day", cups: items.filter((x): x is Brew => !("notBrewed" in x)), drinks: items.flatMap((x) => ("notBrewed" in x ? [x.notBrewed] : [])), noun: "cup", caffeine: true,
          period: `${label} · ${Math.round(items.reduce((n, x) => n + caffeineShareMg(x), 0)).toLocaleString()} mg` })} />}

      {/* Eight half-width cards in pairs: activity, running totals, the per-day/week/month money and rating, then the two spreads. */}
      <div className="insights-grid">
        <ChartCard testId="chart-timeline" title={`Brews per ${unit}`} sub={`${nBrews} · ${madeWords}`}
          table={{ head: [unit, "Brews", "Coffee (g)"], rows: tl.map((b) => [b.label, b.brews, Math.round(b.grams)]) }}>
          <ColumnChart data={tl.map((b) => ({ label: b.label, value: b.brews, detail: b.grams ? `${Math.round(b.grams)} g` : undefined,
            open: brewMark(`Brews per ${unit}`, b.label, b.items) }))} unit={["brew", "brews"]} ariaLabel={`Brews per ${unit}`} height={220} />
        </ChartCard>

        <ChartCard testId="chart-when" title="When you brew" sub={`By weekday and hour · ${madeWords}`}
          table={{ head: ["Day", ...HOURS], rows: hours.map((r, i) => [WEEKDAYS[i], ...r.map((cell) => cell.length)]) }}>
          {nBrews ? <Heatmap rows={WEEKDAYS} cols={HOURS} labelEvery={3} grid={hours.map((r) => r.map((cell) => cell.length))}
            open={(i, j) => brewMark("When you brew", `${WEEKDAYS[i]} ${HOURS[j]}`, hours[i][j])} unit={["brew", "brews"]} /> : <p className="muted small">No brews in this period.</p>}
        </ChartCard>

        <EventChart testId="chart-cum-grams" title="Coffee used" events={used} range={d.range} unit={unit}
          format={(g) => grams(wholeGrams(g))} sub={who === "household" ? "Full household brew doses" : person ? `${person.name}’s share of brew doses${guestsIn ? " and their guests’" : ""}` : guestsIn ? "Your share of brew doses and your guests’" : me.signin ? "Your share of brew doses" : undefined} onDay={openCoffee}>
          {d.taps.length > 0 && <p className="muted small insight-foot" data-testid="cum-grams-uses">Includes {grams(wholeGrams(d.taps.reduce((sum, u) => sum + u.grams, 0)))} taken with Use coffee.</p>}
        </EventChart>

        <EventChart testId="chart-cum-spend" title={spendOf !== "coffee" ? `Spent on ${andWords([has("coffee") ? "coffee" : null, has("filters") ? "filters" : null, has("gear") ? "gear" : null])}` : sharedStash ? "Household spend on bags" : "Spent on bags"} events={spent}
          pick={(gearPriced || filtersPriced) && <select className="pill-select" aria-label="Spending on" data-testid="spend-of" value={spendOf} onChange={(e) => setSpendOf(e.target.value as typeof spendOf)}>
            <option value="coffee">Coffee</option>{filtersPriced && <option value="filters">Filters</option>}{gearPriced && <option value="gear">Gear</option>}<option value="both">All</option></select>}
          range={spendRange} unit={unit} format={money} tickFormat={tick} sub={me.signin && spendOf === "coffee" ? `Purchases in ${stashSubject}` : "By purchase date"}
          onDay={(title, value, items) => openDrill(title, value, { bags: items.flatMap((x) => x.bag ? [x.bag] : []), gear: items.flatMap((x) => x.gear ? [x.gear] : []) })}>
          {(spendOf === "gear" || spendOf === "filters") && !spent.length ? <p className="muted small insight-foot" data-testid="spend-undated">Add a date acquired to your {spendOf} to see {spendOf === "gear" ? "it" : "them"} here.</p>
            : spendSkipped && <p className="muted small insight-foot">Not included: {spendSkipped} without a price or date.</p>}
        </EventChart>

        <ChartCard testId="chart-cost" title={who === "me" ? `Cost of your coffee per ${unit}` : `Coffee cost per ${unit}`}
          sub={`${money(costTl.total)} · priced coffee from ${drankWords}${guestsIn ? ", guests' cups," : ""} and Use coffee taps`}
          table={{ head: [unit, "Cost", "Coffee (g)", "No price (g)"], rows: costTl.buckets.filter((b) => b.grams || b.unpricedG).map((b) => [b.label, money(b.cost), b.grams, b.unpricedG || "—"]) }}>
          <ColumnChart data={costTl.buckets.map((b) => ({ label: b.label, value: b.cost, detail: b.grams ? `${b.grams} g${b.unpricedG ? `, ${b.unpricedG} g without a price` : ""}` : b.unpricedG ? `${b.unpricedG} g without a price` : undefined,
            open: b.items.length ? () => openCoffee(`Cost of your coffee per ${unit}`, b.label, b.items) : undefined }))}
            unit={["", ""]} format={money} tickFormat={tick} ariaLabel={`Cost of your coffee per ${unit}`} height={190} />
          <CostFoot priced={d.cost.priced} unpricedCups={d.cost.unpriced} unpricedG={costTl.unpricedG} household={who === "household"} guests={guestsIn} />
        </ChartCard>

        <ChartCard testId="chart-rating-trend" title={`Average rating per ${unit}`} sub={`Ratings for ${drankWords} · 1★ red to 5★ green`}
          table={{ head: [unit, "Average rating", "Rated cups"], rows: ratingTl.filter((b) => b.rated).map((b) => [b.label, `${(b.ratingSum / b.rated).toFixed(1)}★`, b.rated]) }}>
          <ColumnChart top={5} height={190} ariaLabel={`Average rating per ${unit}`} unit={["★", "★"]} format={(n) => n.toFixed(1)}
            data={ratingTl.map((b) => {
              const avg = b.rated ? b.ratingSum / b.rated : 0;
              return { label: b.label, value: avg, color: b.rated ? rateColor(avg) : undefined, none: b.rated ? undefined : "No rated cups",
                detail: b.rated ? `${b.rated} rated cup${b.rated === 1 ? "" : "s"}` : undefined,
                open: brewMark(`Average rating per ${unit}`, b.label, b.ratedItems, "cup") };
            })} />
        </ChartCard>

        <ChartCard testId="chart-ratings" title="Brew ratings" sub={`${ratings.reduce((sum, r) => sum + r.count, 0)} ratings · ${drankWords}${who === "household" ? " · Drinkers’ ratings averaged per brew" : ""}`}
          table={{ head: ["Rating", who === "household" ? "Brews" : "Cups"], rows: ratings.map((c) => [c.label, c.count]) }}>
          <ColumnChart data={ratings.map((c) => ({ label: c.label, value: c.count, color: rateColor(c.stars),
            open: brewMark("Brew ratings", c.label, c.items, cupNoun) }))} unit={cupWord} ariaLabel="Brews by rating" height={170} labelGap={24} />
        </ChartCard>

        <ChartCard testId="chart-ratios" title="Brew ratios" sub={`Water to coffee · ${madeWords}`}
          table={{ head: ["Ratio", "Brews"], rows: ratios.map((c, i) => [RATIO_BINS[i], c.length]) }}>
          <ColumnChart data={ratios.map((c, i) => ({ label: RATIO_BINS[i], value: c.length, open: brewMark("Brew ratios", RATIO_BINS[i], c) }))}
            unit={["brew", "brews"]} height={170} ariaLabel="Brews by ratio" labelGap={34} />
        </ChartCard>

      </div>
      </>}

      {!viewingLoading && tab === "setup" && <>
      <div className="insight-section-head">
        <div>
          <h2 className="insight-section">What you brew with</h2>
          <div className="muted small">{measure === "grams" ? `Full doses from ${madeWords}.` : `Counts ${madeWords}.`}</div>
        </div>
        <div className="row wrap section-picks">
          <ChartKind value={setupChart} onChange={setSetupChart} label="What you brew with as" />
          <Seg big label="What you brew with by" value={measure} onChange={setMeasure} options={[["brews", "Brews"], ["grams", "Coffee brewed"]]} />
        </div>
      </div>
      <div className="insights-grid">
        {setupShown.map(({ g, r, full, split, total }, i) => {
          const byGrams = measure === "grams";
          const what = g.title.replace(/s$/, "");
          const rowsOf = (x: typeof r) => (byGrams ? gramRows(x) : rankRows(x, ["brew", "brews"])).map((row, j) =>
            ({ ...row, open: g.title === "Filters" && !row.other ? filterMark(row.label, x.rows[j].items) : g.many && !row.other ? () => setDrill({ title: row.label, testId: "insights-drill", period: periodLabel, cups: x.rows[j].items, noun: "brew" }) : brewMark(g.title, row.label, x.rows[j].items) }));
          const show = showAllOf(g.title, full.rows.length, r.rows.length - 1, full.rows.length > r.rows.length);
          const shown = show?.open ? full : r;
          return (
            <ChartCard key={g.title} wide={setupShown.length % 2 === 1 && i === setupShown.length - 1} testId={`chart-${g.title.toLowerCase().replace(/\s+/g, "-")}`} title={g.title}
              sub={(byGrams ? `${grams(wholeGrams(total))} of coffee` : `${total} brew${total === 1 ? "" : "s"}`) + (g.of ?? "") + (split ? ` · ${g.several}` : "")}
              showAll={show} table={byGrams ? gramTable(shown, what) : rankTable(shown, what, "Brews")}>
              {/* Filters, prep tools and accessories are always bars: two used together were both in all of those brews, not half each (owner, 2026-12-27). */}
              <RankChart whole={total} kind={g.many ? "bars" : setupChart} rows={rowsOf(r)} all={show?.open ? rowsOf(full) : undefined} total={byGrams ? grams(wholeGrams(total)) : String(total)} ariaLabel={`${g.title}: share of ${byGrams ? "coffee brewed" : "brews"}`}
                empty={total ? `No ${what[0].toLowerCase()}${what.slice(1)} recorded in this period.` : "No brews in this period."} note={r.missing ? `${r.missing} brew${r.missing === 1 ? "" : "s"} without one recorded.` : undefined} />
            </ChartCard>
          );
        })}
      </div>
      {cost.total > 0 && <>
        <h2 className="insight-section">Your gear</h2>
        <div className="insights-grid">
          <ChartCard wide testId="chart-gear-cost" title="What your gear cost" sub={`${money(cost.total)} · gear you still use, any period`}
            table={{ head: ["Type", "Cost", "Share", "Pieces"], rows: cost.rows.map((x) => [x.label, money(x.value), pct(x.share), x.count]) }}>
            <RankChart whole={cost.total} kind={setupChart} total={money(cost.total)} ariaLabel="What your gear cost, by type"
              rows={cost.rows.map((x) => ({ other: false, label: x.label, value: x.value, figure: money(x.value), sub: `${pct(x.share)} · ${x.count} ${x.count === 1 ? "piece" : "pieces"}`,
                open: () => setDrill({ title: x.label, testId: "insights-drill", sub: money(x.value), gear: [...x.items].sort((a, b) => b.price! - a.price!) }) }))}
              note={[cost.unpriced ? `${cost.unpriced} without a price` : null, cost.retired ? `${cost.retired} no longer used` : null].some(Boolean) ? `Not included: ${[cost.unpriced ? `${cost.unpriced} without a price` : null, cost.retired ? `${cost.retired} no longer used` : null].filter(Boolean).join(", ")}.` : undefined} />
          </ChartCard>
        </div>
      </>}
      </>}

      {!viewingLoading && tab === "coffee" && <>
      <div className="insight-section-head">
        <div>
          <h2 className="insight-section">{fromBrews ? (person ? (scope === "grams" ? `${person.name}’s coffee` : `Coffee ${person.name} drank`) : who === "household" ? "Household coffee" : "Your coffee") : sharedStash ? "Shared stash" : "Your stash"}</h2>
          <div className="muted small" data-testid="coffee-scope-hint">{fromBrews && who === "household"
            ? scope === "grams" ? "Full brew doses and Use coffee taps, grouped by Stash bag." : "One entry per household brew, grouped by Stash bag."
            : SCOPES[scope].hint}{fromBrews && who !== "me" && !sharedStash && " Only bags visible to you are used for coffee attributes."}</div>
        </div>
        <div className="row wrap section-picks">
          <ChartKind value={coffeeChart} onChange={setCoffeeChart} label="Your coffee as" />
          <select className="pill-select" aria-label="Your coffee charts count" value={scope} onChange={(e) => setScope(e.target.value as Scope)}>
            {(Object.keys(SCOPES) as Scope[]).map((s) => <option key={s} value={s}>{s === "brewed" && who === "household" ? "Brews in this period" : SCOPES[s].label}</option>)}
          </select>
        </div>
      </div>
      {/* Nothing to chart: say so once, not on every card. */}
      {!d.coffeeItems.some((x) => x.bag) && <section className="card" data-testid="coffee-empty"><p className="muted">
        {!fromBrews ? "No bags in the Stash yet." : <>{d.coffeeItems.length ? `The ${d.coffeeItems.length === 1 ? "brew" : `${d.coffeeItems.length} brews`} in this period ${d.coffeeItems.length === 1 ? "wasn't" : "weren't"} from a Stash bag.` : "No coffee in this period."} Choose a longer one, or count the bags in {sharedStash ? "the" : "your"} stash instead.</>}</p></section>}
      <div className="insights-grid">
        {d.coffeeItems.some((x) => x.bag) && COFFEE_FIELDS.map((f, i) => {
          const byGrams = scope === "grams";
          // A blend counts under each of its components' origins, processes and species, so the subtitle counts each brew or bag once.
          const items = byValue(d.coffeeItems, f.field);
          const ranked = rankBy(items, (x) => x.value, (x) => x.rating, 8, byGrams ? (x) => x.doseG : undefined, (x) => (x.use ? 0 : 1), (x) => x.src);
          const once = d.coffeeItems.filter((x) => coffeeValues(x.bag, f.field).length);
          const onceTotal = byGrams ? once.reduce((a, x) => a + (x.doseG || 0), 0) : once.length;
          const split = once.some((x) => coffeeValues(x.bag, f.field).length > 1);
          // With a blend counted under each value, a share is of the brews (or bags, or grams), not of the memberships: 1 of
          // 2 brews had Ethiopia in it = 50%, and the shares add up to more than 100% (the card's subtitle says why).
          const shares = (r0: typeof ranked) => split && onceTotal > 0 ? { ...r0, rows: r0.rows.map((x) => ({ ...x, share: (byGrams ? x.value : x.count) / onceTotal })) } : r0;
          const r = shares(ranked), full = shares({ ...ranked, rows: ranked.all });
          const show = showAllOf(`coffee-${f.field}`, full.rows.length, r.rows.length - 1, full.rows.length > r.rows.length);
          const shown = show?.open ? full : r;
          const shareUnit = byGrams ? "coffee used" : coffeeWord[1];
          const rowsOf = (x: typeof r) => (byGrams ? gramRows(x) : rankRows(x, coffeeWord)).map((row, i) => {
            const group = x.rows[i];
            const coverage = split ? `${pct(group.share)} of ${shareUnit}` : undefined;
            return { ...row, sliceValue: group.foldedValue, coverage,
              open: () => openDrill(f.label, row.label, fromBrews ? {
                coverage, noun: byGrams ? "brew" : cupNoun, coffeeGrams: byGrams, cups: group.items.flatMap((x) => x.brew ? [{ ...x.brew, bag: x.bag }] : []),
                uses: group.items.flatMap((x) => x.use ? [x.use] : []),
              } : {
                coverage, bags: group.items.flatMap((x) => x.bag ? [x.bag] : []),
                period: scope === "stash" ? "In your stash now" : "Every bag",
              }),
            };
          });
          const sliceBasis = split ? (byGrams ? "grams counted in each group" : "category counts") : undefined;
          const shareHeading = split ? `Share of ${shareUnit}` : "Share";
          const noBag = fromBrews ? d.coffeeItems.filter((x) => !x.bag && !x.use).length : 0;
          const what = f.label.replace(/s$/, "");
          const countLabel = fromBrews ? who === "household" || byGrams ? "Brews" : "Cups" : "Bags";
          return (
            // An odd card out takes the full width, like the Setup tab's, so the grid has no gap.
            <ChartCard key={f.field} wide={COFFEE_FIELDS.length % 2 === 1 && i === COFFEE_FIELDS.length - 1} testId={`chart-coffee-${f.field}`} title={f.label}
              sub={(byGrams ? `${grams(wholeGrams(onceTotal))} of coffee` : `${onceTotal} ${onceTotal === 1 ? coffeeWord[0] : coffeeWord[1]}`) + (split ? " · each coffee can count in several groups" : "")}
              showAll={show} table={byGrams ? gramTable(shown, what, shareHeading, countLabel) : rankTable(shown, what, countLabel, shareHeading)}>
              <RankChart whole={onceTotal} kind={coffeeChart} rows={rowsOf(r)} all={show?.open ? rowsOf(full) : undefined} sliceBasis={sliceBasis} total={byGrams ? grams(wholeGrams(onceTotal)) : String(onceTotal)} ariaLabel={`${f.label}: share of ${coffeeChart === "donut" ? sliceBasis ?? shareUnit : shareUnit}`} empty={fromBrews ? "No brews from Stash bags in this period." : "No bags yet."}
                note={noBag ? `${noBag} brew${noBag === 1 ? " wasn't" : "s weren't"} from a Stash bag.` : r.missing ? `${r.missing} without one recorded.` : undefined} />
            </ChartCard>
          );
        })}

        {d.drankInP.length > 0 && <ChartCard wide testId="chart-best" showAll={bestShow} title={bestTitle} sub={`Each group's rating against the overall average${recipePick && bestBy !== "recipe" ? ` for ${recipePick}` : ""}${bestOverall != null ? `, ${bestOverall.toFixed(1)}★ across ${bestPool.length} rated brews` : ""}. Paler: fewer than 3 cups.`}
          controls={
            <div className="row wrap chart-picks">
              <select className="pill-select small-select" aria-label="Rate by" value={bestBy} onChange={(e) => setBestBy(e.target.value as BestBy)}>
                {bestBys.map((f) => <option key={f.field} value={f.field}>{f.label}</option>)}
              </select>
              {bestRecipes.length > 1 && bestBy !== "recipe" && (
                <select className="pill-select small-select" aria-label="For recipe" value={recipePick} onChange={(e) => setBestRecipe(e.target.value)} data-testid="best-recipe">
                  <option value="">All recipes</option>
                  {bestRecipes.map((r) => <option key={r} value={r}>{r}</option>)}
                </select>
              )}
            </div>
          }
          table={{ head: [bestLabel.replace(/ies$/, "y").replace(/s$/, ""), "Avg rating", "Against overall average", "Rated brews"], rows: best.map((b) => [b.label, `${b.avgRating}★`, bestOverall != null ? `${b.avgRating! >= bestOverall ? "+" : "−"}${Math.abs(b.avgRating! - bestOverall).toFixed(1)}★` : "—", b.rated]) }}>
          {best.length > 0 && bestOverall != null
            ? <DriverList rows={best.map((b) => ({ label: b.label, avg: b.avgRating!, diff: b.avgRating! - bestOverall, n: b.rated,
                open: brewMark(bestTitle, b.label, b.items.map((x) => ({ ...x.brew, bag: x.bag })), cupNoun) }))} overall={bestOverall} few={3} />
            : <p className="muted small">{bestBy === "water" ? "Rate a few brews made with a water recipe and this fills in." : bestBy === "basket" ? "Rate a few brews with a basket recorded and this fills in." : bestBy === "filter" ? "Rate a few brews with a filter recorded and this fills in." : bestBy === "coffee" || bestBy === "recipe" || bestBy === "brewer" || bestBy === "grinder" ? "Rate a few brews and this fills in." : "Rate a few brews from Stash bags and this fills in."}</p>}
        </ChartCard>}

        {d.drankInP.length > 0 && <CoffeeSettings brews={d.drankInP} onDrill={(x) => setDrill({ ...x, period: periodLabel })} onOpen={dialogs.open} />}
        <StashTable bags={bags} brews={myBrews} shared={sharedStash} />
      </div>
      </>}

      {!viewingLoading && (tab === "taste" || tab === "brewing") && <TasteSection view={tab} brews={d.drankInP} person={person?.name} household={who === "household"} onDrill={(d) => setDrill({ ...d, period: periodLabel })} onOpen={dialogs.open} />}
      {drill && <DrillSheet d={drill} onClose={() => setDrill(null)} onOpen={dialogs.open} onDrink={who === "me" ? setEditDrink : undefined} />}
      {editDrink && <CaffeineDrinkDialog drink={editDrink} past={notBrewed} onClose={() => setEditDrink(null)} onSaved={() => setOthersTurn((n) => n + 1)} />}
      {dialogs.dialogs}
    </div>
  );
}
