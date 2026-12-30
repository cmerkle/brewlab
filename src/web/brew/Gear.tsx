import { aidenBaskets, basketNoun, mergeBaskets, nouns, usualNoun } from "../../shared/basket";
import { useBasketFields, type BasketForm } from "./BasketSelect";
import { useBrewVocab } from "./Advice";
import { copyName } from "../../shared/copy";
import { BLADE_GRINDER, isBlade } from "../../shared/blade";
import { AiDraftNote, AI_EDIT_NOTE, useReportEdits, type DraftProps } from "./AiDraft";
import { AIDEN_PROFILES, PROFILE_FORMATS } from "../../shared/aiden";
import { exportItem } from "../ItemsTransfer";
import { CareFields, GearCareLines, careForm, careFromForm } from "./GearCare";
import { LibraryRecipes, brewerOffer, type BrewerOffer } from "../Setup";
import { useEffect, useRef, useState } from "react";
import { CATEGORY_LABELS, GearLibraryBrowser, type LibGear, type GearTab } from "../GearLibrary";
import { api, type Gear as GearT, type RangeInfo } from "../api";
import { AutoTextarea, Switch, useTabRow, ListFields, copyText, useData, ListTextInput, useUsedValues, asSuggestions, Field, FullScreen, ErrorBox, NumInput, fireAction, useAction, getPref, setPref, Info, Menu, useInfo, useDiscardGuard } from "../ui";
import { FiltersTab, FitFields, useFilterCatalog } from "./Filters";
import { GearCard } from "./GearCard";
import { GearPhotoField } from "./GearPhoto";
import { OwnedFields, ownedBody, ownedForm, UsedThenRetired } from "./GearOwned";
import { AccessoriesTab, AccessoryEditor } from "./Accessories";
import type { FilterFit } from "../../shared/coffeefilter";
import { settingCount, tooFewSettings, METHODS, METHOD_LABELS, CATEGORY_METHOD, AUTOMATIC_KINDS, validateRanges, type Method, type GrindRanges } from "../../shared/grind";
import { estimateRanges, estimateNoteFor, type EstimateRules } from "../../shared/estimate";
import { Fold } from "../parts";

const TYPES = [
  { id: "grinder", slug: "grinders", label: "Grinders" },
  { id: "brewer", slug: "brewers", label: "Brewers" },
  { id: "filter", slug: "filters", label: "Filters" },
  { id: "other", slug: "accessories", label: "Accessories" },
] as const;

/** The Gear page's tabs (`#/brew/gear/<tab>`), and the piece of gear being edited (`…/edit_<id>`; "_" is never in an id). */
type GearSection = (typeof TYPES)[number]["id"];
const GEAR_TAB_PREF = "gear.tab";
export const gearEditArg = (id: string) => `edit_${id}`;
export const filterEditArg = (id: number) => `filter_${id}`;
export const gearTabHref = (t: GearSection) => `#/brew/gear/${TYPES.find((x) => x.id === t)!.slug}`;
/** What the address says: a tab, or a piece of gear on its own tab (a link from before the tabs has its bare id); else the tab last used on this device. */
function gearRoute(arg: string, gear: GearT[]): { tab: GearSection; editId: string | null; filterId?: number } {
  if (/^filter_\d+$/.test(arg)) return { tab: "filter", editId: null, filterId: Number(arg.slice(7)) }; // one filter (Insights' spending)
  if (arg === "other") arg = "accessories"; // the tab's address before 0.27
  const named = TYPES.find((t) => t.slug === arg);
  // Filters are their own table (Filters.tsx), so `filter` is never a gear item's type.
  const item = named || !arg ? undefined : gear.find((g) => g.id === (arg.startsWith("edit_") ? arg.slice(5) : arg));
  const last = TYPES.find((t) => t.id === getPref<string>(GEAR_TAB_PREF, "grinder"));
  return { tab: named?.id ?? item?.type ?? last?.id ?? "grinder", editId: item?.id ?? null };
}

export function GearTabs({ active }: { active: string }) {
  const { gear, settings, care } = useData();
  const { tab } = gearRoute(active, gear);
  const nav = useTabRow(tab);
  const due = (t: GearSection) => settings.gearCare.enabled && care.items.some((i) => i.due && gear.some((g) => g.id === i.gearId && g.type === t));
  return (
    <nav className="tabs" aria-label="Gear sections" data-testid="gear-tabs" ref={nav}>
      {/* Views of one page, like Insights' tabs: switching replaces the history entry, so Back leaves Gear. */}
      {TYPES.map((t) => <a key={t.id} href={gearTabHref(t.id)} className={tab === t.id ? "on" : ""}
        aria-current={tab === t.id ? "page" : undefined} data-testid={`gear-tab-${t.slug}`}
        onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); location.replace(gearTabHref(t.id)); }}>
        {t.label}{due(t.id) && <><span className="tab-dot" aria-hidden="true" /><span className="sr-only"> (gear care due)</span></>}</a>)}
    </nav>
  );
}

/** The title bar's + on Gear: for what the tab holds. (A Brewlab JSON file has no filters.) */
export function GearAddMenu({ active, onImport }: { active: string; onImport: () => void }) {
  const { gear } = useData();
  const t = gearRoute(active, gear).tab, what = t === "other" ? "accessory" : t;
  return <Menu label="Add gear" icon="plus" primary items={[
    { label: `New ${what}…`, onClick: () => fireAction("add-custom-gear"), testId: "add-blank" }, ...(t === "other" ? [] : [{ label: `${what[0].toUpperCase()}${what.slice(1)} library…`, onClick: () => fireAction("add-gear"), testId: "add-new" }]),
    { label: "Import Brewlab JSON…", onClick: onImport, testId: "add-import" },
  ]} />;
}

export function Gear({ arg }: { arg: string }) {
  const { gear, filters, recipes, settings, refreshCare, loaded } = useData();
  const { tab, editId, filterId } = gearRoute(arg, gear);
  const shapes = useFilterCatalog();
  useEffect(() => { if (loaded) setPref(GEAR_TAB_PREF, tab); }, [tab, loaded]);
  const [land, setLand] = useState<GearSection | null>(null); // the tab to show once the open dialogs are closed
  // Someone else's brew, or a day gone by, may have made something due since the app opened.
  useEffect(() => { if (settings.gearCare.enabled) refreshCare().catch(() => {}); }, [settings.gearCare.enabled, refreshCare]);
  const [editing, setEditing] = useState<GearT | "new" | null>(null);
  const [copying, setCopying] = useState<GearT | null>(null);
  const [picking, setPicking] = useState(false);
  const kind: GearTab = tab === "brewer" ? "brewer" : "grinder";
  const [blank, setBlank] = useState<GearTab>(kind);
  useAction("add-gear", () => { if (tab === "other") setEditing("new"); else if (tab !== "filter") setPicking(true); }); // Filters.tsx has its own
  useAction("add-custom-gear", () => { if (tab === "filter") return; setBlank(kind); setEditing("new"); });
  // A brewer just added (library or custom): offer the library's recipes and filters for it.
  const [offer, setOffer] = useState<BrewerOffer | null>(null);
  const added = async (g: GearT) => {
    setLand(g.type); // the new piece is on its own tab
    if (g.type === "brewer") setOffer(await brewerOffer(g, filters));
  };
  // Changing the address while a dialog is open would rewrite the dialog's own history entry (Back then goes wrong), so wait for it to go.
  const busy = Boolean(picking || editing || copying || offer);
  useEffect(() => {
    if (!land || busy) return;
    let timer = 0;
    const go = () => {
      if (history.state?.brewlabDialogDepth) { timer = window.setTimeout(go, 20); return; }
      setLand(null);
      // Going to another page (a tapped notification) closes the dialog too: leave that address alone.
      if (location.hash.startsWith("#/brew/gear") && location.hash !== gearTabHref(land)) location.replace(gearTabHref(land));
    };
    go();
    return () => clearTimeout(timer);
  }, [land, busy]);
  useEffect(() => {
    if (editId) {
      const g = gear.find((x) => x.id === editId);
      if (g) setEditing(g);
    }
  }, [editId, gear]);
  const [convert, setConvert] = useState(false); // an old "Other" item opened as the grinder or brewer it is
  const close = () => {
    setEditing(null);
    setConvert(false);
    if (arg && !TYPES.some((t) => t.slug === arg)) setLand(tab); // opened by a link to this piece: on to its tab
  };
  return (
    <div className="stack">
      {tab === "filter" && <FiltersTab openId={filterId} onLeft={() => setLand("filter")} />}
      {tab === "other" && <AccessoriesTab onEdit={setEditing} onDuplicate={setCopying} onAdd={() => setEditing("new")} />}
      {TYPES.filter((t) => t.id === tab && t.id !== "filter" && t.id !== "other").map((t) => {
        const items = gear.filter((g) => g.type === t.id);
        return (
          <section key={t.id}>
            <h2 className="sr-only">{t.label}</h2>
            {loaded && items.length === 0 && <div className="card"><h2>No {t.label.toLowerCase()} yet</h2>
              <div className="row wrap"><button className="primary" onClick={() => setPicking(true)}>Add from the library</button></div></div>}
            <UsedThenRetired items={items}>{(list) => <div className="cards gear-cards">
              {list.map((g) => <GearCard key={g.id} gear={g} photos={items.some((x) => x.photo)} onEdit={() => setEditing(g)} onDuplicate={() => setCopying(g)} />)}
            </div>}</UsedThenRetired>
          </section>
        );
      })}
      {picking && <LibraryPicker kind={kind} onClose={() => setPicking(false)} onCustom={() => { setPicking(false); setBlank(kind); setEditing("new"); }} onAdded={(g) => void added(g)} />}
      {editing && !convert && (editing === "new" ? tab === "other" : editing.type === "other")
        ? <AccessoryEditor item={editing === "new" ? null : editing} onClose={close} onCreated={(g) => void added(g)} onConvert={() => setConvert(true)} />
        : editing && <GearEditor item={editing === "new" ? null : editing} startType={blank} onClose={close} onCreated={(g) => void added(g)} />}
      {copying && (copying.type === "other" ? <AccessoryEditor item={null} copyOf={copying} onClose={() => setCopying(null)} />
        : <GearEditor item={null} copyOf={copying} onClose={() => setCopying(null)} />)}
      {offer && <LibraryRecipes brewer={offer} onClose={() => setOffer(null)} onDone={() => { setOffer(null); setPicking(false); }} />}
    </div>
  );
}

type RangeForm = Partial<Record<Method, { low: number | null; high: number | null }>>;

export type AssistantGearDraft = { baskets?: { name: string; grams: number | null }[] | null; photo?: string | null; photoPages?: string[]; photoId?: string | null; kind?: string | null; url?: string | null; acquiredDate?: string | null; price?: number | null; retiredDate?: string | null; name: string | null; type: GearT["type"] | null; brand: string | null; details: string | null; units: string | null; burrs: string | null; variants?: string[] | null; defaultMethod: Method | null; automatic?: boolean | null; /** A blade grinder (no dial). */ blade?: boolean | null };
/**
 * `template`: a library entry (with `draft`: only its date, price and no longer used) (GET /api/catalog/gear/:id) to start from: its specs, cited ranges and their source are
 * filled in, and Save installs it from the library (linked, so library updates still apply), then saves any changes.
 */
export function GearEditor({ item, copyOf, startType = "grinder", template, onClose, draft, onSaved, onCreated, resume, onEdit, warnings, aiEdit, changes, onDiscard }: { item: GearT | null; /** A new one starting from this one. */ copyOf?: GearT; /** A blank one's type (the tab it was added from). */ startType?: "grinder" | "brewer"; template?: GearT; onClose: () => void; draft?: AssistantGearDraft; onSaved?: () => void; /** A new item, once saved. */ onCreated?: (g: GearT) => void } & DraftProps) {
  const rangeHelp = useInfo("grind ranges", item?.library?.hasRanges && !item.library.rangesDiffer && !item.library.unitsDiffer
    ? <p data-testid="library-same">Same as the gear library's entry.</p> : null);
  const { reload, toast, recipes, act, care, gear } = useData();
  const brewVocab = useBrewVocab();
  const [unitFactor, setUnitFactor] = useState<number | null>(null);
  // Editing pre-fills the saved ranges (copied from the library when the gear was added).
  const src = item ?? template ?? copyOf ?? null;
  // What the saved item already has, so only what differs is sent (a duplicate sends everything it starts with).
  const has = item ?? template ?? null;
  // A duplicate of library gear is installed from the library too, so it keeps following it.
  const libraryId = template?.id ?? (copyOf?.library ? copyOf.catalogId : null);
  const base: GrindRanges | null = src?.grindRanges ?? null;
  const used = useUsedValues();
  const [f, setF] = useState({
    name: copyOf ? copyName(copyOf.name, gear.map((g) => g.name)) : src?.name ?? draft?.name ?? "",
    type: (src?.type ?? (draft ? draft.type ?? "other" : startType)) as GearT["type"],
    brand: src?.brand ?? draft?.brand ?? "",
    details: src?.details ?? draft?.details ?? "",
    units: src ? src.units ?? "" : draft ? draft.units ?? "" : "clicks", // none = numbered settings; only a new grinder starts on clicks
    burrs: src?.burrs ?? draft?.burrs ?? "",
    variants: (src?.variants ?? draft?.variants ?? []) as string[],
    defaultMethod: (src?.defaultMethod ?? draft?.defaultMethod ?? null) as Method | null,
    profiles: (src?.profiles ?? null) as string | null,
    automatic: (src?.automatic ?? draft?.automatic) === true,
    category: (src?.category ?? (draft?.type === "grinder" && draft.blade ? BLADE_GRINDER : "")) as string,
    coffeejsonId: src?.coffeejsonId ?? "",
    filterFits: (src?.filterFits ?? []) as FilterFit[],
    baskets: (src?.baskets ?? mergeBaskets(null, draft?.baskets ?? [])) as BasketForm[],
    basketName: (src?.basketName ?? null) as string | null,
    step: base?.step ?? null as number | null,
    stepless: base?.stepless === true,
    min: base?.min ?? null as number | null,
    max: base?.max ?? null as number | null,
    safeMin: base?.safeMin ?? null as number | null,
    contactDial: base?.contactDial ?? null as number | null,
    safeMax: base?.safeMax ?? null as number | null,
    scale: base?.scale ?? "",
    dialDivisor: base?.dialDivisor ?? null as number | null,
    secondaryLabel: base?.secondaryLabel ?? "",
    secondaryEnabled: Boolean(base?.secondaryLabel),
    direction: base?.direction ?? "coarser-up" as "coarser-up" | "finer-up",
    care: careForm(src?.care),
    photo: src?.photo ?? draft?.photo ?? null as string | null,
    ...ownedForm(item ?? draft ?? (copyOf && { price: copyOf.price })),
    ...((resume?.f ?? {}) as {}),
    // Edits kept by a version before 0.26 have them as one text with commas.
    ...(typeof resume?.f?.variants === "string" ? { variants: resume.f.variants.split(",").map((s: string) => s.trim()).filter(Boolean) as string[] } : {}),
  });
  // Grinders and brewers are separate (owner, 2026-12-27): one never becomes the other (the server refuses it too). Asked only
  // for something that is neither: an old "Other", or an assistant draft that doesn't say.
  const [askType] = useState(f.type === "other" || src?.type === "other" || (!item && !template && draft != null && !draft.type));
  const [uploading, setUploading] = useState(false);
  const [spans, setSpans] = useState<Partial<Record<Method, number>>>(() => resume?.spans ?? ({ ...base?.adjustmentSpans }));
  // Brew methods this grinder can do (unticked = can't; its range is dropped on save).
  const [cannot, setCannot] = useState<Method[]>(() => resume?.cannot ?? [...(base?.unsupported ?? [])]);
  // Per-method notes (e.g. "can't do espresso", "the maker groups moka with AeroPress").
  const [notes, setNotes] = useState<Partial<Record<Method, string>>>(() => resume?.notes ?? ({ ...(base?.notes ?? {}) }));
  const [ranges, setRanges] = useState<RangeForm>(() => {
    if (resume?.ranges) return resume.ranges;
    const out: RangeForm = {};
    for (const m of METHODS) {
      const r = base?.methods?.[m];
      out[m] = { low: r?.low ?? null, high: r?.high ?? null };
    }
    return out;
  });
  // Where the ranges came from and which are estimates: kept with the rest when a draft's editor is reopened.
  const [info, setInfo] = useState<RangeInfo>(() => resume?.info ?? ({ ...(src?.rangeInfo ?? {}), estimated: src?.rangeInfo?.estimated ?? [] }));
  // The library entry as it first opened: Save installs it, and sends edits only when something differs from it. The
  // snapshot travels with the edits, so a reopened editor still compares with the library's own values.
  const [opened] = useState<string>(() => resume?.pristine ?? JSON.stringify({ f, spans, cannot, notes, ranges, info }));
  useReportEdits(onEdit, { f, spans, cannot, notes, ranges, info, pristine: opened });
  const close = useDiscardGuard({ f, spans, cannot, notes, ranges, info }, onClose, onEdit != null);
  const [saving, setSaving] = useState(false);
  // The copy Save installed: a retry (after a failed edit, or a second tap) saves to it instead of installing again.
  const installed = useRef<GearT | null>(null);
  const setRange = (m: Method, patch: { low?: number | null; high?: number | null }) => {
    setRanges((r) => ({ ...r, [m]: { low: r[m]?.low ?? null, high: r[m]?.high ?? null, ...patch } }));
    // A range you type yourself is no longer the library's estimate.
    setInfo((i) => (i.estimated?.includes(m) ? { ...i, estimated: i.estimated.filter((x) => x !== m) } : i));
  };
  const [error, setError] = useState<string | null>(null);
  const [suggesting, setSuggesting] = useState(false);

  // "Estimate the empty rows": the library's rules (catalog/estimate-rules.json) applied to this
  // grinder's other ranges. Fills ticked rows that have no range, marks them est., explains how.
  const [estimateMsg, setEstimateMsg] = useState<string | null>(null);
  const emptyRows = METHODS.filter((m) => !cannot.includes(m) && ranges[m]?.low == null && ranges[m]?.high == null);
  const filledRows = METHODS.filter((m) => !cannot.includes(m) && ranges[m]?.low != null && ranges[m]?.high != null);
  const estimate = async () => {
    setEstimateMsg(null);
    let rules: EstimateRules;
    try {
      rules = await api.get<EstimateRules>("/api/catalog/estimate-rules");
    } catch (e: any) {
      return setEstimateMsg(e.message);
    }
    const methods: GrindRanges["methods"] = {};
    for (const m of filledRows) methods[m] = { low: ranges[m]!.low!, high: ranges[m]!.high! };
    const r = estimateRanges({ methods, step: f.step, min: f.min, max: f.max, unsupported: cannot }, emptyRows, rules);
    const made = METHODS.filter((m) => r.methods[m]);
    setRanges((x) => {
      const next = { ...x };
      for (const m of made) next[m] = { low: r.methods[m]!.low, high: r.methods[m]!.high };
      return next;
    });
    if (made.length) {
      setInfo((i) => {
        const fresh = [...new Set(made.map((m) => r.notes[m]!))].filter((n) => !(i.estimateNote ?? "").includes(n));
        const old = i.estimateNote?.trim() ?? "";
        let note = old;
        if (!old) note = estimateNoteFor(fresh, rules);
        else if (fresh.length && old.endsWith(rules.noteSuffix)) note = `${old.slice(0, -rules.noteSuffix.length)}; ${fresh.join("; ")}${rules.noteSuffix}`;
        else if (fresh.length) note = `${old} ${estimateNoteFor(fresh, rules)}`;
        return { ...i, estimated: METHODS.filter((m) => made.includes(m) || i.estimated?.includes(m)), estimateNote: note };
      });
    }
    const needs = (alts: Method[][]) => alts.length
      ? `needs ${alts.map((a) => a.map((n) => METHOD_LABELS[n]).join(" and ")).join(", or ")}`
      : "no rule for it — type a range";
    const missing = METHODS.filter((m) => r.missing[m]).map((m) => `${METHOD_LABELS[m]} (${needs(r.missing[m]!)})`);
    setEstimateMsg(
      [made.length ? `Estimated ${made.map((m) => METHOD_LABELS[m]).join(", ")} — marked est.; check them and Save.` : "Nothing could be estimated.",
        missing.length ? `Couldn't estimate ${missing.join(", ")}.` : ""].filter(Boolean).join(" "),
    );
  };
  const noun = basketNoun(f, brewVocab), aiden = f.profiles === AIDEN_PROFILES;
  const usual = usualNoun(f, brewVocab), baskets = useBasketFields({ id: "ge-baskets", noun, called: f.basketName ?? usual, words: [...new Set([...(brewVocab?.basketWords ?? []), usual])], onCalled: (v) => set("basketName", v), values: f.baskets, own: f.filterFits, aiden, onChange: (v, own) => setF((x) => ({ ...x, baskets: v, ...(own ? { filterFits: own } : {}) })) });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  // A blade grinder has no dial, burrs or ranges: none of that is asked for, or saved.
  const blade = f.type === "grinder" && f.category === BLADE_GRINDER, dial = f.type === "grinder" && !blade;

  const save = async () => {
    if (saving) return;
    setError(null);
    if (f.type === "brewer" && !f.defaultMethod) return setError("Choose a grind category — it says which grind range this brewer uses.");
    let grindRanges: GrindRanges | null = null;
    if (dial) {
      if (f.secondaryEnabled && !f.secondaryLabel.trim()) return setError("Name the secondary adjustment, such as Micro setting.");
      if (tooFewSettings(f)) return setError(f.min != null && f.max != null && f.min >= f.max
        ? "The physical max must be higher than the physical min."
        : `A step of ${Math.round(f.step! * 1000) / 1000} leaves only ${settingCount(f)} setting${settingCount(f) === 1 ? "" : "s"} up to ${f.max}. Step is the size of one click or mark, usually 1.`);
      if (f.safeMin != null && f.safeMax != null && f.safeMin > f.safeMax) return setError("The safe operating minimum must not exceed the maximum.");
      if (f.contactDial != null && ((f.min != null && f.contactDial < f.min) || (f.max != null && f.contactDial > f.max))) return setError("The burr contact point must be on the dial (between the physical min and max).");
      if (f.safeMin != null && f.max != null && f.safeMin > f.max) return setError("The safe operating minimum must not exceed the physical maximum.");
      if (f.safeMax != null && f.min != null && f.safeMax < f.min) return setError("The safe operating maximum must not be below the physical minimum.");
      const err = validateRanges(ranges);
      if (err) return setError(err);
      const methods: GrindRanges["methods"] = {};
      for (const m of METHODS) {
        const r = ranges[m];
        if (r && r.low != null && r.high != null && !cannot.includes(m)) methods[m] = { low: r.low, high: r.high };
      }
      const cleanNotes: GrindRanges["notes"] = {};
      for (const m of METHODS) if (notes[m]?.trim()) cleanNotes[m] = notes[m]!.trim();
      const unsupported = METHODS.filter((m) => cannot.includes(m));
      grindRanges = Object.keys(methods).length || unsupported.length || f.secondaryEnabled || base?.secondaryLabel !== undefined
        || [f.min, f.max, f.step, f.safeMin, f.safeMax, f.contactDial, f.dialDivisor].some((v) => v != null)
        ? { methods, ...(unsupported.length ? { unsupported } : {}), step: f.step, stepless: f.stepless || (base?.stepless === undefined ? undefined : false), min: f.min, max: f.max, safeMin: f.safeMin, safeMax: f.safeMax, scale: f.scale || undefined,
            // Left unset (not null) while still unknown, so the library can fill it in later; null = cleared by you.
            contactDial: f.contactDial ?? (base?.contactDial === undefined ? undefined : null),
            dialDivisor: f.dialDivisor, secondaryLabel: f.secondaryEnabled ? f.secondaryLabel.trim() : (base?.secondaryLabel !== undefined ? "" : undefined),
            notes: Object.keys(cleanNotes).length ? cleanNotes : undefined,
            adjustmentSpans: Object.keys(spans).length ? spans : undefined, direction: f.direction === "finer-up" ? f.direction : undefined }
        : null;
    }
    // Its own care intervals: sent only when changed (always left alone while reminders are off, when the fields aren't shown).
    const ownCare = JSON.stringify(f.care) === JSON.stringify(careForm(has?.care)) ? null : careFromForm(f.care, f, care.tasks);
    if (ownCare && "error" in ownCare) return setError(ownCare.error);
    const nameless = f.type === "brewer" ? f.baskets.findIndex((x) => !x.name.trim()) : -1;
    if (nameless >= 0) { setError(`Give the new ${noun.toLowerCase()} a name.`); document.getElementById(`ge-baskets-${nameless}`)?.focus(); return; }
    const twice = f.type === "brewer" ? f.baskets.find((x, i) => x.name.trim() && f.baskets.some((y, j) => j < i && y.name.trim().toLowerCase() === x.name.trim().toLowerCase())) : undefined;
    if (twice) return setError(`Two ${nouns(noun).toLowerCase()} are called ${twice.name.trim()}. Give each its own name.`);
    const body = {
      ...(ownCare ? { care: ownCare.care } : {}),
      name: f.name, type: f.type, brand: f.brand || null, details: f.details || null,
      units: dial ? f.units || null : null, burrs: dial ? f.burrs || null : null,
      // A grinder's empty list stays unset, so the library can fill it in later, unless you cleared one ([] = none).
      variants: f.type === "brewer" || (f.type === "grinder" && (f.variants.some((v: string) => v.trim()) || src?.variants)) ? f.variants.map((s: string) => s.trim()).filter(Boolean) : null,
      defaultMethod: f.type === "brewer" ? f.defaultMethod : null, automatic: f.type === "brewer" ? f.automatic : null, profiles: f.type === "brewer" ? f.profiles : null, grindRanges,
      category: f.category || null,
      ...ownedBody(f, item),
      ...(f.photo !== (has?.photo ?? null) ? { photo: f.photo } : {}),
      // Unchanged: left as it is (library gear keeps following the library's id until you set one).
      ...(f.type === "brewer" && (copyOf?.library || JSON.stringify(f.baskets) !== JSON.stringify(has?.baskets ?? [])) ? { baskets: f.baskets.map((x) => ({ ...x, fits: x.fits?.filter(Boolean) ?? null })) } : {}),
      ...(f.type === "brewer" ? { basketName: f.basketName?.trim() && f.basketName.trim().toLowerCase() !== usual.toLowerCase() ? f.basketName.trim() : null } : {}),
      ...(f.type === "brewer" && (copyOf?.library || JSON.stringify(f.filterFits) !== JSON.stringify(has?.filterFits ?? [])) ? { filterFits: f.filterFits.filter((x: FilterFit) => x.fit) } : {}),
      ...(f.coffeejsonId.trim() !== ((copyOf?.library ? copyOf : has)?.coffeejsonId ?? "") ? { coffeejsonId: f.coffeejsonId.trim().toLowerCase() } : {}),
      ...(dial
        ? { rangeInfo: {
            confidence: info.confidence ?? null,
            source: info.source?.trim() || null, note: info.note?.trim() || null,
            estimated: (info.estimated ?? []).filter((m) => !cannot.includes(m)), estimateNote: info.estimateNote ?? null,
          } }
        : {}),
    };
    setSaving(true);
    try {
      let created: GearT | undefined;
      if (item) await api.put(`/api/gear/${item.id}`, body);
      else if (libraryId) {
        const copy = installed.current ??= await api.post<GearT>("/api/gear/from-catalog", { catalogId: libraryId });
        created = copy;
        // A draft's price and dates aren't the library's, so they're sent even when nothing was edited here.
        if (draft || copyOf || JSON.stringify({ f, spans, cannot, notes, ranges, info }) !== opened)
          await api.put(`/api/gear/${copy.id}`, { ...body, name: f.name === template?.name ? copy.name : f.name });
      }
      else created = await api.post<GearT>("/api/gear", body);
      await reload(item?.type === "brewer" ? ["gear", "recipes", "brews"] : ["gear", "recipes"]);
      toast(`${f.name} saved`);
      onSaved?.();
      if (created) onCreated?.(created);
      onClose();
    } catch (e: any) {
      setError(e.message);
    } finally { setSaving(false); }
  };
  const remove = async () => {
    if (!item) return;
    const n = recipes.filter((r) => r.brewerId === item.id || r.grinderId === item.id).length;
    if (!confirm(`Delete ${item.name}?${n ? ` ${n} recipe(s) keep working with the recorded name "${item.name}".` : ""}`)) return;
    const ok = await act(async () => {
      await api.del(`/api/gear/${item.id}`);
      await reload(["gear", "recipes", "brews"]);
    }, `${item.name} deleted`);
    if (ok) onClose();
  };

  return (
    <FullScreen title={item ? `Edit ${item.name}` : template ? `Add ${template.name}` : draft && askType ? "Add gear" : `Add a ${f.type}`} onClose={close}
      footer={<div className="row">{item && <button className="danger" onClick={remove}>Delete</button>}<button onClick={close}>Cancel</button><button className="primary grow" disabled={saving || uploading} onClick={save}>{uploading ? "Adding photo…" : "Save"}</button></div>}>
      <div className="stack form grouped">
        {/* A library entry opened from an assistant draft (it has the draft's props) says so too; its specs and ranges are
            the library's, not the model's. */}
        {(draft || aiEdit || (template && onEdit)) && <AiDraftNote onDiscard={onDiscard} warnings={warnings} changes={aiEdit ? changes : undefined}
          text={aiEdit ? AI_EDIT_NOTE : draft && !template ? "AI-generated draft. Check the details before saving; grinder ranges are left for you to enter." : "Suggested by the assistant and filled in from the Brewlab library, with its cited ranges. Check the details before saving."} />}
        <div className="group">
          <Field label="Name" htmlFor="ge-name"><AutoTextarea singleLine id="ge-name" value={f.name} onChange={(e) => set("name", e.target.value)} /></Field>
          {askType && <Field label="Type" htmlFor="ge-type">
            <select id="ge-type" value={f.type} onChange={(e) => set("type", e.target.value as GearT["type"])}>
              <option value="grinder">Grinder</option><option value="brewer">Brewer</option>{f.type === "other" && <option value="other">Other</option>}
            </select>
          </Field>}
        <Field label="Kind" htmlFor="ge-cat" info={f.type === "grinder" ? undefined : "Lets Brewlab suggest recipes that fit it."}>
          <select id="ge-cat" value={f.category} onChange={(e) => {
            const c = e.target.value;
            // The kind suggests the grind category, unless one was chosen by hand.
            setF((x) => ({ ...x, category: c, automatic: x.automatic === AUTOMATIC_KINDS.includes(x.category) ? AUTOMATIC_KINDS.includes(c) : x.automatic, defaultMethod: !x.defaultMethod || x.defaultMethod === CATEGORY_METHOD[x.category] ? CATEGORY_METHOD[c] ?? x.defaultMethod : x.defaultMethod }));
          }}>
            <option value="">Not set</option>
            {Object.entries(CATEGORY_LABELS)
              .filter(([c]) => (f.type === "grinder") === c.endsWith("grinder") || c === "other")
              .map(([c, l]) => <option key={c} value={c}>{l}</option>)}
          </select>
        </Field>
        {blade && <p className="hint" data-testid="ge-blade">It has no dial, so your recipes and brews get a grind size and, if you time it, a grind time.</p>}
        <Field label="Brand" htmlFor="ge-brand"><ListTextInput single id="ge-brand" value={f.brand} suggestions={asSuggestions(used?.brands)} onChange={(v) => set("brand", v)} /></Field>
        </div>
        <GearPhotoField id="ge-photo" name={f.name || "this gear"} photo={f.photo} onChange={(p) => set("photo", p)} disabled={saving || uploading} onProcessing={setUploading} />
        {dial && (
          <>
            <div className="group">
            <ListFields id="ge-var" label="Version" item="version" values={f.variants} onChange={(v) => set("variants", v)} placeholder="e.g. Gen 2"
              info="Only if the model comes in versions with different dials or burrs, as the maker names them, like Gen 2 (add more than one when they share a dial). A CoffeeJSON recipe for another version then isn't used on this grinder." />
            <Field label="Adjustment units" htmlFor="ge-units">
              <select id="ge-units" value={f.units} onChange={(e) => set("units", e.target.value)}>
                <option value="clicks">clicks</option><option value="rotations">rotations</option><option value="">numbered settings</option>
              </select>
            </Field>
            <Field label="Scale description" htmlFor="ge-scale"><input id="ge-scale" value={f.scale} onChange={(e) => set("scale", e.target.value)} /></Field>
            <Field label="Dial shows setting ÷" htmlFor="ge-divisor" hint="Note only, e.g. 10 for a dial that reads 7.2 at 72 clicks.">
                <NumInput id="ge-divisor" value={f.dialDivisor} onChange={(n) => set("dialDivisor", n)} decimals={2} />
              </Field>
            <Field label="Burrs" htmlFor="ge-burrs"><ListTextInput single id="ge-burrs" value={f.burrs} suggestions={asSuggestions(used?.burrs)} onChange={(v) => set("burrs", v)} /></Field>
            <Field label="Secondary adjustment" htmlFor="ge-secondary" info="The grinder has a second, separate setting, like a micro dial or an inner ring."><Switch id="ge-secondary" checked={f.secondaryEnabled} onChange={(v) => set("secondaryEnabled", v)} /></Field>
            {f.secondaryEnabled && <Field label="Secondary adjustment name" htmlFor="ge-secondary-label" info="For example, Micro setting or Inner ring. This position is recorded separately and is not used in conversion."><input id="ge-secondary-label" maxLength={100} value={f.secondaryLabel} onChange={(e) => set("secondaryLabel", e.target.value)} /></Field>}
            </div>
            <div className="group"><div className="cols cols-3">
              <Field label="Step" htmlFor="ge-step" info="The size of one click or mark on the dial, usually 1; not how many there are. The − and + by a grind setting move by it, and what you type goes to the nearest one. Thirds and sixths can be typed as 0.33 and 0.17."><NumInput id="ge-step" value={f.step} onChange={(n) => set("step", n)} decimals={3} fractions /></Field>
              <Field label="Physical min" htmlFor="ge-min"><NumInput id="ge-min" value={f.min} onChange={(n) => set("min", n)} decimals={2} /></Field>
              <Field label="Physical max" htmlFor="ge-max"><NumInput id="ge-max" value={f.max} onChange={(n) => set("max", n)} decimals={2} /></Field>
            </div>
            {settingCount(f) != null && !(f.min != null && f.min >= f.max!) && <p className={tooFewSettings(f) ? "note small" : "hint"} data-testid="ge-count" aria-live="polite">{settingCount(f)} setting{settingCount(f) === 1 ? "" : "s"}, from {f.min ?? 0} to {f.max}</p>}
            <Field label="Stepless" htmlFor="ge-stepless" info="The dial also stops between the steps, so a setting you type is kept as it is. The step is then how far − and + move, and what suggestions round to.">
              <Switch id="ge-stepless" checked={f.stepless} onChange={(v) => set("stepless", v)} aria-label="Stepless" />
            </Field>
            <Field label="Burrs touch at" htmlFor="ge-contact" info={<>The setting where the burrs just touch (often 0 when the dial counts from closed burrs). Brew setup and suggestions size grind moves as a percentage of the distance from here. Empty = not known: 0 is assumed.</>}>
              <NumInput id="ge-contact" value={f.contactDial} onChange={(n) => set("contactDial", n)} decimals={2} placeholder="not known" />
            </Field>
            </div>
            <div className="group-title inline-info">
              <h3>Grind ranges</h3>
              {rangeHelp.button}
              {rangeHelp.panel}
            </div>
            <div className="panel stack-sm">
            {item?.library?.hasRanges && (item.library.rangesDiffer || item.library.unitsDiffer) && (
              <div className="note small" data-testid="library-ranges">
                {item.library.unitsDiffer ? <div className="stack">
                  <p>The library uses clicks. Your existing units and settings were kept because Brewlab couldn't safely determine their scale.</p>
                  <Field label={`Clicks per existing ${item.units || "numbered setting"}`} htmlFor="ge-unit-factor" info="Check how your saved values were measured. A dial number and a complete rotation can contain different numbers of clicks; the label alone may not tell you which was recorded. Check the grinder's manual and take a backup first.">
                    <NumInput id="ge-unit-factor" value={unitFactor} onChange={setUnitFactor} min={0} max={1000} decimals={3} />
                  </Field>
                  <button type="button" disabled={!unitFactor || unitFactor <= 0} onClick={() => {
                    if (!unitFactor || !confirm(`Convert this grinder and all its linked grind settings using ${unitFactor} clicks per ${item.units || "numbered setting"}? Unsaved edits in this form will be discarded. Reload open Brewlab tabs afterward.`)) return;
                    act(async () => {
                      await api.post(`/api/gear/${encodeURIComponent(item.id)}/convert-to-clicks`, { from: item.units ?? "", factor: unitFactor });
                      await reload(["gear", "recipes", "brews"]); onClose();
                    }, "Grind settings converted to clicks");
                  }}>Convert saved settings to clicks…</button>
                </div> : item.library.rangesDiffer && (
                  <div><button className="link" onClick={() => act(async () => {
                    await api.post(`/api/gear/${item.id}/reset-ranges`);
                    await reload(["gear"]);
                    onClose();
                  }, "Ranges reset to the library's")}>Your ranges differ from the library — reset to library ranges</button></div>
                )}
              </div>
            )}
            <div className="inline-info"><span>What it can grind for, low to high.</span><Info about="grind ranges">Tick the brew methods this grinder can do, with a starting low/high in its own units (leave both empty if you don't know yet). The converter maps settings by position inside these ranges.</Info></div>
            <div className="ranges" data-testid="range-table">
              {METHODS.map((m) => (
                <div key={m} className="range-row" data-method={m}>
                  <label className="rl">
                    <input type="checkbox" aria-label={`Can do ${METHOD_LABELS[m]}`} checked={!cannot.includes(m)}
                      onChange={(e) => setCannot((c) => (e.target.checked ? c.filter((x) => x !== m) : [...c, m]))} />
                    <span>
                      {METHOD_LABELS[m]}
                      {" "}{info.estimated?.includes(m) && !cannot.includes(m) && <span className="est-badge" title="Estimated — extrapolated, not from the source">est.</span>}
                    </span>
                  </label>
                  {cannot.includes(m) ? (
                    <span className="muted small cant">Can't do</span>
                  ) : (
                    <>
                      <NumInput aria-label={`${METHOD_LABELS[m]} low`} placeholder="low" value={ranges[m]?.low ?? null} decimals={3}
                        onChange={(n) => setRange(m, { low: n })} />
                      <NumInput aria-label={`${METHOD_LABELS[m]} high`} placeholder="high" value={ranges[m]?.high ?? null} decimals={3}
                        onChange={(n) => setRange(m, { high: n })} />
                    </>
                  )}
                  <textarea className="range-note" aria-label={`${METHOD_LABELS[m]} note`} placeholder="+ note" value={notes[m] ?? ""}
                    rows={Math.max(1, Math.ceil((notes[m]?.length ?? 0) / 42))}
                    onChange={(e) => setNotes((x) => ({ ...x, [m]: e.target.value }))} />
                </div>
              ))}
            </div>
            <div className="stack-sm" data-testid="estimate">
              <button type="button" onClick={estimate} disabled={!emptyRows.length || !filledRows.length}>Estimate the empty rows</button>
              <p className="hint">
                {emptyRows.length && filledRows.length
                  ? `Fills ${emptyRows.map((m) => METHOD_LABELS[m]).join(", ")} from this grinder's other ranges, using the gear library's rules (e.g. cold brew = the French press range moved half its width coarser). Marked est.`
                  : !filledRows.length ? "Enter at least one range to estimate the others from." : "Every ticked row has a range."}
              </p>
              {estimateMsg && <p className="note small" role="status" data-testid="estimate-result">{estimateMsg}</p>}
            </div>
            </div>
            <div className="panel stack-sm">
            <fieldset className="checks" data-testid="estimated-rows">
              <legend>Estimated rows</legend><p className="hint">Worked out from the others, not from the source. Shown as “est.”</p>
              {METHODS.filter((m) => !cannot.includes(m) && ranges[m]?.low != null && ranges[m]?.high != null).map((m) => (
                <label key={m} className="check">
                  <input type="checkbox" aria-label={`${METHOD_LABELS[m]} is estimated`} checked={Boolean(info.estimated?.includes(m))}
                    onChange={(e) => setInfo((i) => ({ ...i, estimated: e.target.checked ? METHODS.filter((x) => x === m || i.estimated?.includes(x)) : (i.estimated ?? []).filter((x) => x !== m) }))} />
                  {METHOD_LABELS[m]}
                </label>
              ))}
            </fieldset>
            {(info.estimated?.length ?? 0) > 0 && (
              <Field label="How the estimates were worked out" htmlFor="ge-estimate-note">
                <textarea id="ge-estimate-note" rows={2} value={info.estimateNote ?? ""} onChange={(e) => setInfo((i) => ({ ...i, estimateNote: e.target.value }))} />
              </Field>
            )}
            </div>
            <div className="group">
            <Field label="Ranges come from" htmlFor="ge-confidence">
              <select id="ge-confidence" value={info.confidence ?? ""} onChange={(e) => setInfo((i) => ({ ...i, confidence: (e.target.value || null) as RangeInfo["confidence"] }))}>
                <option value="">My own (measured or dialled in)</option>
                <option value="manufacturer">The maker's chart or manual</option>
                <option value="community">A community chart</option>
              </select>
            </Field>
            <Field label="Source link" htmlFor="ge-source" hint="The maker's manual or chart, or the community chart.">
              <input id="ge-source" type="url" inputMode="url" placeholder="https://…" value={info.source ?? ""} onChange={(e) => setInfo((i) => ({ ...i, source: e.target.value }))} />
            </Field>
            <Field label="Notes about these ranges" htmlFor="ge-source-note">
              <textarea id="ge-source-note" rows={2} value={info.note ?? ""} onChange={(e) => setInfo((i) => ({ ...i, note: e.target.value }))} />
            </Field>
            </div>
            <Fold title="Advanced grind adjustments">
              <Field label="Adjustment direction" htmlFor="ge-direction"><select id="ge-direction" value={f.direction} onChange={(e) => set("direction", e.target.value as "coarser-up" | "finer-up")}><option value="coarser-up">Higher numbers are coarser</option><option value="finer-up">Higher numbers are finer</option></select></Field>
              <Field label="Safe operating minimum" htmlFor="ge-safe-min"><NumInput id="ge-safe-min" value={f.safeMin} onChange={(n) => set("safeMin", n)} decimals={2} /></Field>
              <Field label="Safe operating maximum" htmlFor="ge-safe-max"><NumInput id="ge-safe-max" value={f.safeMax} onChange={(n) => set("safeMax", n)} decimals={2} /></Field>
              <p className="hint">Optional safe operating limits constrain automatic recommendations; physical limits above still describe the dial.</p>
              {METHODS.map((m) => <Field key={m} label={`${METHOD_LABELS[m]} reference span`} htmlFor={`ge-span-${m}`}><NumInput id={`ge-span-${m}`} value={spans[m] ?? null} min={0.001} decimals={3} onChange={(n) => setSpans((s) => { const next = { ...s }; if (n == null) delete next[m]; else if (n > 0) next[m] = n; return next; })} /></Field>)}
              <p className="hint">Optional reference span in the grinder's native units for each category. Empty uses that category's low–high range.</p>
            </Fold>
          </>
        )}
        {f.type === "brewer" && (
          <div className="group">
            <ListFields id="ge-var" label="Sizes" item="size" values={f.variants} onChange={(v) => set("variants", v)} placeholder={f.defaultMethod === "espresso" ? "e.g. 54 mm portafilter" : "e.g. 02"} />
            <Field label="Grind category" htmlFor="ge-dm" info="Which grind range on your grinders this brewer uses. Recipes can still pick another (e.g. a Switch as pour-over).">
              <select id="ge-dm" value={f.defaultMethod ?? ""} onChange={(e) => set("defaultMethod", (e.target.value || null) as Method | null)}>
                <option value="" disabled>Choose…</option>
                {METHODS.map((m) => <option key={m} value={m}>{METHOD_LABELS[m]}</option>)}
              </select>
            </Field>
            {f.profiles ? <div className="field static-row" data-testid="ge-automatic-fixed"><span className="label">Brews by itself</span><span className="muted">Yes</span></div> : <Field label="Brews by itself" htmlFor="ge-automatic" info="For a drip coffee maker: you fill it, press start and it does the rest. Brewing on it shows what to do at the machine instead of the pour timer.">
              <Switch id="ge-automatic" checked={f.automatic} onChange={(v) => set("automatic", v)} aria-label="Brews by itself" />
            </Field>}
            {!f.baskets.length && <FitFields id="ge-fits" label="Filters it takes" values={f.filterFits} onChange={(v) => set("filterFits", v)} info="The shapes of filter that go in it." />}
            {!f.baskets.length && baskets.first}
            <Field label="Brew profiles" htmlFor="ge-profiles" info="For a brewer you can program. Its own settings then replace the standard ones in its recipes, and a recipe can be sent straight to it. For a Fellow Aiden, connect your Fellow account in Settings → Brewing. Leave it at None for any other brewer.">
              <select id="ge-profiles" value={f.profiles ?? ""} onChange={(e) => {
                const profiles = e.target.value || null, on = profiles === AIDEN_PROFILES;
                // An Aiden comes with its two baskets, and each of its baskets says how it's run.
                setF((x) => ({ ...x, profiles, baskets: !on ? x.baskets.map(({ mode: _m, ...b }) => b) : x.baskets.length ? x.baskets.map((b) => ({ ...b, mode: b.mode ?? (/batch/i.test(b.name) ? "batch" : "ss") })) : aidenBaskets(x.filterFits) }));
              }}>
                <option value="">None</option>
                {Object.entries(PROFILE_FORMATS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </Field>
          </div>
        )}
        {baskets.groups}
        <div className="group">
        <Field label="Details" htmlFor="ge-details" info={dial ? "Free text — e.g. microns per click (a note only; the converter doesn't use it)." : undefined}>
          <textarea id="ge-details" rows={2} value={f.details} onChange={(e) => set("details", e.target.value)} />
        </Field>
        <Field label="CoffeeJSON id" htmlFor="ge-coffeejson"
          info={<>This model's id in CoffeeJSON's gear list (coffeejson.org), like hario-v60, so CoffeeJSON recipes that name it link to it, and recipes you share name it.
            {f.type === "grinder" ? " For a grinder, only the same grinder with the same dial: a recipe's setting on it is used as it is, unless it names another version." : " For a brewer, its family is fine (the size goes as CoffeeJSON's variant)."} Leave empty for none.</>}>
          <input id="ge-coffeejson" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="none" value={f.coffeejsonId} onChange={(e) => set("coffeejsonId", e.target.value)} />
        </Field>
        </div>
        <OwnedFields value={f} onChange={(p) => setF((x) => ({ ...x, ...p }))} />
        <CareFields type={f.type} category={f.category} value={f.care} onChange={(v) => set("care", v)} />
        <ErrorBox error={error} />
        {item && (
          <div className="suggest-row">
            <button className="link" onClick={() => setSuggesting(true)} data-testid="suggest-open">
              {item.catalogId ? "Suggest a change to the gear library…" : "Suggest this gear to the library…"}
            </button>
          </div>
        )}
      </div>
      {suggesting && item && <SuggestToLibrary item={item} onClose={() => setSuggesting(false)} />}
    </FullScreen>
  );
}

/* ------------------------------ Suggest to the library ------------------------------ */

interface LibraryEntry { kind: "new" | "update"; id: string; file: string; json: string; issues: string[]; githubUrl: string; repo: string }

/** Builds a ready-to-submit library entry from this gear (saved values). Nothing is sent anywhere. */
function SuggestToLibrary({ item, onClose }: { item: GearT; onClose: () => void }) {
  const { toast } = useData();
  const [confidence, setConfidence] = useState<string>(item.rangeInfo?.confidence ?? "manufacturer");
  const [source, setSource] = useState(item.rangeInfo?.source ?? "");
  const [note, setNote] = useState(item.rangeInfo?.note ?? "");
  const [basketsSource, setBasketsSource] = useState("");
  const [entry, setEntry] = useState<LibraryEntry | null>(null);
  const hasRanges = item.type === "grinder" && Boolean(item.grindRanges && Object.keys(item.grindRanges.methods ?? {}).length);
  useEffect(() => {
    const t = setTimeout(() => {
      api.post<LibraryEntry>(`/api/gear/${encodeURIComponent(item.id)}/library-entry`, { confidence, source, note, basketsSource }).then(setEntry).catch(() => {});
    }, 250);
    return () => clearTimeout(t);
  }, [item.id, confidence, source, note, basketsSource]);
  const copy = async () => {
    if (await copyText(entry!.json)) toast("Copied");
    else toast("Couldn't copy — select the text instead", "err");
  };
  const download = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([entry!.json], { type: "application/json" }));
    a.download = `${entry!.id}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const ready = entry && entry.issues.length === 0;
  return (
    <FullScreen title="Suggest to the gear library" onClose={onClose}>
      <div className="stack form" data-testid="suggest">
        <p className="small">
          {entry?.kind === "update"
            ? <>Proposes your grind ranges for <strong>{entry.id}</strong> in the shared gear library, so everyone adding it gets them.</>
            : <>Turns <strong>{item.name}</strong> into a library entry, so anyone can add it from the library.</>}{" "}
          It uses this gear's <em>saved</em> values. Nothing is sent from Brewlab — you submit it on GitHub.
        </p>
        {hasRanges && (
          <>
            <p className="muted small">Grind ranges need a source anyone can check — the manufacturer's manual or chart, or a published community chart. Only per-method settings the source actually states.</p>
            <Field label="Ranges come from" htmlFor="sg-conf">
              <select id="sg-conf" value={confidence} onChange={(e) => setConfidence(e.target.value)}>
                <option value="manufacturer">The manufacturer (manual, chart, website)</option>
                <option value="community">A published community chart</option>
              </select>
            </Field>
            <Field label="Source link" htmlFor="sg-source">
              <input id="sg-source" type="url" inputMode="url" placeholder="https://…" value={source} onChange={(e) => setSource(e.target.value)} autoCapitalize="off" spellCheck={false} />
            </Field>
            <Field label="What the source says (optional)" htmlFor="sg-note">
              <textarea id="sg-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Pour-over 22–28 clicks, espresso 7–12." />
            </Field>
          </>
        )}
        {entry?.kind === "new" && !!item.baskets?.length && <>
          <Field label="Baskets link (optional)" htmlFor="sg-baskets"><input id="sg-baskets" type="url" inputMode="url" placeholder="https://…" value={basketsSource} onChange={(e) => setBasketsSource(e.target.value)} autoCapitalize="off" spellCheck={false} /></Field>
          <p className="muted small">The maker's page or manual that shows the baskets. Without it, they're left out.</p>
        </>}
        {!entry && <p className="muted">Preparing…</p>}
        {entry && (
          <>
            {ready ? (
              <p className="ok-note small" data-testid="suggest-ready">✓ Ready — this passes the library's checks.</p>
            ) : (
              <div className="error small" data-testid="suggest-issues">
                <strong>Before it can be submitted:</strong>
                <ul className="plain">{entry.issues.map((i) => <li key={i}>{i}</li>)}</ul>
              </div>
            )}
            <div className="small muted"><code>{entry.file}</code></div>
            <pre className="prompt" data-testid="suggest-json">{entry.json}</pre>
            <div className="row-actions">
              <button onClick={copy}>Copy</button>
              <button onClick={download}>Download</button>
              <a className={`button primary ${ready ? "" : "disabled"}`} href={ready ? entry.githubUrl : undefined} aria-disabled={!ready}
                target="_blank" rel="noreferrer noopener" data-testid="suggest-github">
                {entry.kind === "new" ? "Open on GitHub" : "Edit on GitHub"}
              </a>
            </div>
            <p className="muted small">
              {entry.kind === "new"
                ? <>GitHub opens a new file in <code>{entry.repo}</code> with this content filled in — then “Propose new file” makes a pull request (GitHub forks the repo for you).</>
                : <>GitHub opens <code>{entry.file}</code> for editing — paste this over it, then “Propose changes”.</>}{" "}
              Needs a free GitHub account. See CONTRIBUTING.md in the repo.
            </p>
          </>
        )}
      </div>
    </FullScreen>
  );
}

/* ------------------------------ Gear library picker ------------------------------ */


/** Add grinders or brewers (the Gear tab's kind) from the built-in library (an editable copy), or start a custom one. */
function LibraryPicker({ kind, onClose, onCustom, onAdded }: { kind: GearTab; onClose: () => void; /** Nothing fits: a blank one. */ onCustom: () => void; onAdded?: (g: GearT) => void }) {
  const { reload, act } = useData();
  const [items, setItems] = useState<LibGear[] | null>(null);
  const load = () => api.get<{ gear: LibGear[] }>("/api/catalog").then((c) => setItems(c.gear));
  useEffect(() => {
    load().catch(() => setItems([]));
  }, []);
  const add = (g: LibGear) =>
    act(async () => {
      const copy = await api.post<GearT>("/api/gear/from-catalog", { catalogId: g.id });
      await reload(["gear"]);
      await load();
      onAdded?.(copy);
    }, `Added ${g.name}`);
  return (
    <FullScreen title={`Add ${kind}s`} onClose={onClose}
      footer={<button className="block" onClick={onCustom}>Add custom {kind}</button>}>
      <div className="stack" data-testid="gear-library">
        <GearLibraryBrowser items={items} kind={kind} emptyHint={`Nothing in the library matches. Add it as a custom ${kind}.`}
          row={(g) => (
            <>
              <div className="lib-main">
                <strong>{g.name}</strong>
                <span className="muted small">
                  {g.type === "grinder"
                    ? g.hasRanges ? `Grind ranges for ${g.methods.length} method${g.methods.length === 1 ? "" : "s"}${g.confidence ? ` · ${g.confidence}` : ""}` : isBlade(g) ? "No dial: grind by size and time" : "No grind ranges yet — you can add your own"
                    : g.brand ?? ""}
                </span>
              </div>
              {g.owned ? (
                <button className="small-btn" onClick={() => add(g)} aria-label={`Add another ${g.name}`}>✓ Added</button>
              ) : (
                <button className="small-btn" onClick={() => add(g)} aria-label={`Add ${g.name}`}>Add</button>
              )}
            </>
          )} />
      </div>
    </FullScreen>
  );
}
