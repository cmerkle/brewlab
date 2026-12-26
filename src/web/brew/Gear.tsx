import { BLADE_GRINDER, isBlade } from "../../shared/blade";
import { AiDraftNote, AI_EDIT_NOTE, useReportEdits, type DraftProps } from "./AiDraft";
import { PROFILE_FORMATS } from "../../shared/aiden";
import { exportItem } from "../ItemsTransfer";
import { CareFields, GearCareLines, careForm, careFromForm } from "./GearCare";
import { LibraryRecipes, hasLibraryRecipes } from "../Setup";
import { useEffect, useRef, useState } from "react";
import { CATEGORY_LABELS, GearLibraryBrowser, type LibGear, type GearTab } from "../GearLibrary";
import { api, type Gear as GearT, type RangeInfo } from "../api";
import { ListFields, copyText, useData, ListTextInput, useUsedValues, asSuggestions, Field, FullScreen, ErrorBox, NumInput, fireAction, useAction, getPref, setPref, Info, Menu, useInfo, useDiscardGuard } from "../ui";
import { FiltersTab, FitFields, useFilterCatalog } from "./Filters";
import type { FilterFit } from "../../shared/coffeefilter";
import { METHODS, METHOD_LABELS, CATEGORY_METHOD, AUTOMATIC_KINDS, validateRanges, type Method, type GrindRanges } from "../../shared/grind";
import { estimateRanges, estimateNoteFor, type EstimateRules } from "../../shared/estimate";

const TYPES = [
  { id: "grinder", slug: "grinders", label: "Grinders" },
  { id: "brewer", slug: "brewers", label: "Brewers" },
  { id: "filter", slug: "filters", label: "Filters" },
  // Retired type: older installs may still hold some; shown only then, so they can be removed.
  { id: "other", slug: "other", label: "Other" },
] as const;

/** The Gear page's tabs (`#/brew/gear/<tab>`), and the piece of gear being edited (`…/edit_<id>`; "_" is never in an id). */
type GearSection = (typeof TYPES)[number]["id"];
const GEAR_TAB_PREF = "gear.tab";
export const gearEditArg = (id: string) => `edit_${id}`;
export const gearTabHref = (t: GearSection) => `#/brew/gear/${TYPES.find((x) => x.id === t)!.slug}`;
/** What the address says: a tab, or a piece of gear on its own tab (a link from before the tabs has its bare id); else the tab last used on this device. */
function gearRoute(arg: string, gear: GearT[]): { tab: GearSection; editId: string | null } {
  const shown = (t: GearSection | undefined) => (t && (t !== "other" || gear.some((g) => g.type === "other")) ? t : null);
  const named = TYPES.find((t) => t.slug === arg);
  // Filters are their own table (Filters.tsx), so `filter` is never a gear item's type.
  const item = named || !arg ? undefined : gear.find((g) => g.id === (arg.startsWith("edit_") ? arg.slice(5) : arg));
  const last = TYPES.find((t) => t.id === getPref<string>(GEAR_TAB_PREF, "grinder"));
  return { tab: shown(named?.id) ?? shown(item?.type) ?? shown(last?.id) ?? "grinder", editId: item?.id ?? null };
}

export function GearTabs({ active }: { active: string }) {
  const { gear, settings, care } = useData();
  const { tab } = gearRoute(active, gear);
  const due = (t: GearSection) => settings.gearCare.enabled && care.items.some((i) => i.due && gear.some((g) => g.id === i.gearId && g.type === t));
  return (
    <nav className="tabs" aria-label="Gear sections" data-testid="gear-tabs">
      {/* Views of one page, like Insights' tabs: switching replaces the history entry, so Back leaves Gear. */}
      {TYPES.filter((t) => t.id !== "other" || gear.some((g) => g.type === "other")).map((t) => <a key={t.id} href={gearTabHref(t.id)} className={tab === t.id ? "on" : ""}
        aria-current={tab === t.id ? "page" : undefined} data-testid={`gear-tab-${t.slug}`}
        onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); location.replace(gearTabHref(t.id)); }}>
        {t.label}{due(t.id) && <><span className="tab-dot" aria-hidden="true" /><span className="sr-only"> (gear care due)</span></>}</a>)}
    </nav>
  );
}

/** The title bar's + on Gear: for what the tab holds. (A Brewlab JSON file has no filters.) */
export function GearAddMenu({ active, onImport }: { active: string; onImport: () => void }) {
  const { gear } = useData();
  const what = gearRoute(active, gear).tab === "filter" ? "filter" : "gear";
  return <Menu label="Add gear" icon="plus" primary items={[
    { label: `From the ${what} library…`, onClick: () => fireAction("add-gear"), testId: "add-new" }, { label: `New blank ${what}…`, onClick: () => fireAction("add-custom-gear"), testId: "add-blank" },
    ...(what === "gear" ? [{ label: "Import from Brewlab JSON…", onClick: onImport, testId: "add-import" }] : []),
  ]} />;
}

export function Gear({ arg }: { arg: string }) {
  const { gear, recipes, settings, refreshCare, loaded } = useData();
  const { tab, editId } = gearRoute(arg, gear);
  const shapes = useFilterCatalog();
  useEffect(() => { if (loaded) setPref(GEAR_TAB_PREF, tab); }, [tab, loaded]);
  const [land, setLand] = useState<GearSection | null>(null); // the tab to show once the open dialogs are closed
  // Someone else's brew, or a day gone by, may have made something due since the app opened.
  useEffect(() => { if (settings.gearCare.enabled) refreshCare().catch(() => {}); }, [settings.gearCare.enabled, refreshCare]);
  const [editing, setEditing] = useState<GearT | "new" | null>(null);
  const [picking, setPicking] = useState(false);
  const kind: GearTab = tab === "brewer" ? "brewer" : "grinder";
  const [blank, setBlank] = useState<GearTab>(kind);
  useAction("add-gear", () => { if (tab !== "filter") setPicking(true); }); // Filters.tsx has its own
  useAction("add-custom-gear", () => { if (tab === "filter") return; setBlank(kind); setEditing("new"); });
  // A brewer just added (library or custom): offer the recipe library's recipes for it, if it has any you don't.
  const [offer, setOffer] = useState<{ id: string; name: string } | null>(null);
  const added = async (g: GearT) => {
    setLand(g.type); // the new piece is on its own tab
    if (g.type === "brewer" && (await hasLibraryRecipes(g.id))) setOffer({ id: g.id, name: g.name });
  };
  // Changing the address while a dialog is open would rewrite the dialog's own history entry (Back then goes wrong), so wait for it to go.
  const busy = Boolean(picking || editing || offer);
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
  const close = () => {
    setEditing(null);
    if (arg && !TYPES.some((t) => t.slug === arg)) setLand(tab); // opened by a link to this piece: on to its tab
  };
  return (
    <div className="stack">
      {tab === "filter" && <FiltersTab />}
      {TYPES.filter((t) => t.id === tab && t.id !== "filter").map((t) => {
        const items = gear.filter((g) => g.type === t.id);
        return (
          <section key={t.id}>
            <h2 className="sr-only">{t.label}</h2>
            {loaded && items.length === 0 && <div className="card"><p>No {t.label.toLowerCase()} yet.</p>
              <div className="row wrap"><button className="primary" onClick={() => setPicking(true)}>Add from the library</button></div></div>}
            <div className="cards gear-cards">
              {items.map((g) => {
                const used = recipes.filter((r) => r.brewerId === g.id || r.grinderId === g.id).length;
                const ranges = Object.keys(g.grindRanges?.methods ?? {}).length;
                const confidence = g.rangeInfo?.confidence ?? g.library?.confidence;
                return (
                  <article key={g.id} className="card" data-testid={`gear-${g.id}`}>
                    <header><h3>{g.name}</h3>{g.brand && <span className="eyebrow">{g.brand}</span>}</header>
                    {g.details && <p className="small muted gear-description" title={g.details}>{g.details}</p>}
                    {(g.type === "grinder" || !!g.variants?.length || !!g.filterFits?.length || used > 0) && <dl className="rows">
                      {isBlade(g) && <div><dt>Grind by</dt><dd>Size and time (no dial)</dd></div>}
                      {g.type === "grinder" && !isBlade(g) && <>
                        <div><dt>Units</dt><dd>{g.units || "Numbered settings"}</dd></div>
                        {g.burrs && <div><dt>Burrs</dt><dd>{g.burrs}</dd></div>}
                        {g.grindRanges?.unsupported?.length ? <div><dt>Unsupported</dt><dd>{g.grindRanges.unsupported.map((m) => METHOD_LABELS[m]).join(", ")}</dd></div> : null}
                        <div><dt>Conversion</dt><dd>{ranges
                          ? `${ranges} ${ranges === 1 ? "range" : "ranges"}${confidence ? ` · ${confidence}` : ""}`
                          : "No conversion data yet"}</dd></div>
                      </>}
                      {!!g.variants?.length && <div><dt>{g.type === "grinder" ? "Version" : "Variants"}</dt><dd>{g.variants.join(", ")}</dd></div>}
                      {g.type === "brewer" && !!g.filterFits?.length && <div data-testid="takes-filters"><dt>Filters</dt><dd>{g.filterFits.map((x, i) => <div key={i}>{shapes?.shapes.find((s) => s.id === x.fit)?.label ?? x.fit}{!!x.methods?.length && <span className="muted"> · {x.methods.map((m) => METHOD_LABELS[m].replace(/ \([^)]*\)$/, "")).join(", ")}</span>}</div>)}</dd></div>}
                      {used > 0 && <div><dt>Used by</dt><dd>{used} recipe{used > 1 ? "s" : ""}</dd></div>}
                    </dl>}
                    <GearCareLines gear={g} />
                    <div className="row card-actions"><button onClick={() => setEditing(g)}>Edit</button>
                      <Menu label={`More actions for ${g.name}`} items={[{ label: "Export Brewlab JSON…", onClick: () => exportItem("gear", g.id), testId: "export-json" }]} /></div>
                  </article>
                );
              })}
            </div>
          </section>
        );
      })}
      {picking && <LibraryPicker start={kind} onClose={() => setPicking(false)} onCustom={(t) => { setPicking(false); setBlank(t); setEditing("new"); }} onAdded={(g) => void added(g)} />}
      {editing && <GearEditor item={editing === "new" ? null : editing} startType={blank} onClose={close} onCreated={(g) => void added(g)} />}
      {offer && <LibraryRecipes brewer={offer} onClose={() => setOffer(null)} />}
    </div>
  );
}

type RangeForm = Partial<Record<Method, { low: number | null; high: number | null }>>;

export type AssistantGearDraft = { name: string | null; type: GearT["type"] | null; brand: string | null; details: string | null; units: string | null; burrs: string | null; variants?: string[] | null; defaultMethod: Method | null; automatic?: boolean | null; /** A blade grinder (no dial). */ blade?: boolean | null };
/**
 * `template`: a library entry (GET /api/catalog/gear/:id) to start from: its specs, cited ranges and their source are
 * filled in, and Save installs it from the library (linked, so library updates still apply), then saves any changes.
 */
export function GearEditor({ item, startType = "grinder", template, onClose, draft, onSaved, onCreated, resume, onEdit, warnings, aiEdit, changes, onDiscard }: { item: GearT | null; /** A blank one's type (the tab it was added from). */ startType?: "grinder" | "brewer"; template?: GearT; onClose: () => void; draft?: AssistantGearDraft; onSaved?: () => void; /** A new item, once saved. */ onCreated?: (g: GearT) => void } & DraftProps) {
  const rangeHelp = useInfo("grind ranges", item?.library?.hasRanges && !item.library.rangesDiffer && !item.library.unitsDiffer
    ? <p data-testid="library-same">Same as the gear library's entry.</p> : null);
  const { reload, toast, recipes, act, care } = useData();
  const [unitFactor, setUnitFactor] = useState<number | null>(null);
  // Editing pre-fills the saved ranges (copied from the library when the gear was added).
  const src = item ?? template ?? null;
  const base: GrindRanges | null = src?.grindRanges ?? null;
  const used = useUsedValues();
  const [f, setF] = useState({
    name: src?.name ?? draft?.name ?? "",
    type: (src?.type ?? (draft ? draft.type ?? "other" : startType)) as GearT["type"],
    brand: src?.brand ?? draft?.brand ?? "",
    details: src?.details ?? draft?.details ?? "",
    units: src?.units ?? (draft ? draft.units ?? "" : "clicks"),
    burrs: src?.burrs ?? draft?.burrs ?? "",
    variants: (src?.variants ?? draft?.variants ?? []) as string[],
    defaultMethod: (src?.defaultMethod ?? draft?.defaultMethod ?? null) as Method | null,
    profiles: (src?.profiles ?? null) as string | null,
    automatic: (src?.automatic ?? draft?.automatic) === true,
    category: (src?.category ?? (draft?.type === "grinder" && draft.blade ? BLADE_GRINDER : "")) as string,
    coffeejsonId: src?.coffeejsonId ?? "",
    filterFits: (src?.filterFits ?? []) as FilterFit[],
    step: base?.step ?? null as number | null,
    min: base?.min ?? null as number | null,
    max: base?.max ?? null as number | null,
    safeMin: base?.safeMin ?? null as number | null,
    contactDial: base?.contactDial ?? null as number | null,
    safeMax: base?.safeMax ?? null as number | null,
    scale: base?.scale ?? "",
    notation: (base?.notation ?? "decimal") as "decimal" | "thirds",
    dialDivisor: base?.dialDivisor ?? null as number | null,
    secondaryLabel: base?.secondaryLabel ?? "",
    secondaryEnabled: Boolean(base?.secondaryLabel),
    direction: base?.direction ?? "coarser-up" as "coarser-up" | "finer-up",
    care: careForm(src?.care),
    ...((resume?.f ?? {}) as {}),
    // Edits kept by a version before 0.26 have them as one text with commas.
    ...(typeof resume?.f?.variants === "string" ? { variants: resume.f.variants.split(",").map((s: string) => s.trim()).filter(Boolean) as string[] } : {}),
  });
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
    const r = estimateRanges({ methods, step: f.step, min: f.min, max: f.max, notation: f.notation, unsupported: cannot }, emptyRows, rules);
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
        ? { methods, ...(unsupported.length ? { unsupported } : {}), step: f.step, min: f.min, max: f.max, safeMin: f.safeMin, safeMax: f.safeMax, scale: f.scale || undefined,
            // Left unset (not null) while still unknown, so the library can fill it in later; null = cleared by you.
            contactDial: f.contactDial ?? (base?.contactDial === undefined ? undefined : null),
            notation: f.notation === "thirds" ? "thirds" : undefined, dialDivisor: f.dialDivisor, secondaryLabel: f.secondaryEnabled ? f.secondaryLabel.trim() : (base?.secondaryLabel !== undefined ? "" : undefined),
            notes: Object.keys(cleanNotes).length ? cleanNotes : undefined,
            adjustmentSpans: Object.keys(spans).length ? spans : undefined, direction: f.direction === "finer-up" ? f.direction : undefined }
        : null;
    }
    // Its own care intervals: sent only when changed (always left alone while reminders are off, when the fields aren't shown).
    const ownCare = JSON.stringify(f.care) === JSON.stringify(careForm(src?.care)) ? null : careFromForm(f.care, f, care.tasks);
    if (ownCare && "error" in ownCare) return setError(ownCare.error);
    const body = {
      ...(ownCare ? { care: ownCare.care } : {}),
      name: f.name, type: f.type, brand: f.brand || null, details: f.details || null,
      units: dial ? f.units || null : null, burrs: dial ? f.burrs || null : null,
      // A grinder's empty list stays unset, so the library can fill it in later, unless you cleared one ([] = none).
      variants: f.type === "brewer" || (f.type === "grinder" && (f.variants.some((v: string) => v.trim()) || src?.variants)) ? f.variants.map((s: string) => s.trim()).filter(Boolean) : null,
      defaultMethod: f.type === "brewer" ? f.defaultMethod : null, automatic: f.type === "brewer" ? f.automatic : null, profiles: f.type === "brewer" ? f.profiles : null, grindRanges,
      category: f.category || null,
      // Unchanged: left as it is (library gear keeps following the library's id until you set one).
      ...(f.type === "brewer" && JSON.stringify(f.filterFits) !== JSON.stringify(src?.filterFits ?? []) ? { filterFits: f.filterFits.filter((x: FilterFit) => x.fit) } : {}),
      ...(f.coffeejsonId.trim() !== (src?.coffeejsonId ?? "") ? { coffeejsonId: f.coffeejsonId.trim().toLowerCase() } : {}),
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
      else if (template) {
        const copy = installed.current ??= await api.post<GearT>("/api/gear/from-catalog", { catalogId: template.id });
        created = copy;
        if (JSON.stringify({ f, spans, cannot, notes, ranges, info }) !== opened)
          await api.put(`/api/gear/${copy.id}`, { ...body, name: f.name === template.name ? copy.name : f.name });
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
    <FullScreen title={item ? `Edit ${item.name}` : template ? `Add ${template.name}` : "Add gear"} onClose={close}
      footer={<div className="row">{item && <button className="danger" onClick={remove}>Delete</button>}<button onClick={close}>Cancel</button><button className="primary grow" disabled={saving} onClick={save}>Save</button></div>}>
      <div className="stack form grouped">
        {/* A library entry opened from an assistant draft (it has the draft's props) says so too; its specs and ranges are
            the library's, not the model's. */}
        {(draft || aiEdit || (template && onEdit)) && <AiDraftNote onDiscard={onDiscard} warnings={warnings} changes={aiEdit ? changes : undefined}
          text={aiEdit ? AI_EDIT_NOTE : draft ? "AI-generated draft. Check the details before saving; grinder ranges are left for you to enter." : "Suggested by the assistant and filled in from the Brewlab library, with its cited ranges. Check the details before saving."} />}
        <div className="group">
          <Field label="Name" htmlFor="ge-name"><input id="ge-name" value={f.name} onChange={(e) => set("name", e.target.value)} /></Field>
          <Field label="Type" htmlFor="ge-type">
            <select id="ge-type" value={f.type} onChange={(e) => set("type", e.target.value as GearT["type"])}>
              <option value="grinder">Grinder</option><option value="brewer">Brewer</option>{f.type === "other" && <option value="other">Other</option>}
            </select>
          </Field>
        <Field label="Kind" htmlFor="ge-cat" info="Lets Brewlab suggest recipes that fit it.">
          <select id="ge-cat" value={f.category} onChange={(e) => {
            const c = e.target.value;
            // The kind suggests the grind category, unless one was chosen by hand.
            setF((x) => ({ ...x, category: c, automatic: x.automatic === AUTOMATIC_KINDS.includes(x.category) ? AUTOMATIC_KINDS.includes(c) : x.automatic, defaultMethod: !x.defaultMethod || x.defaultMethod === CATEGORY_METHOD[x.category] ? CATEGORY_METHOD[c] ?? x.defaultMethod : x.defaultMethod }));
          }}>
            <option value="">—</option>
            {Object.entries(CATEGORY_LABELS)
              .filter(([c]) => (f.type === "grinder") === c.endsWith("grinder") || c === "other")
              .map(([c, l]) => <option key={c} value={c}>{l}</option>)}
          </select>
        </Field>
        {blade && <p className="hint" data-testid="ge-blade">It has no dial, so your recipes and brews get a grind size and, if you time it, a grind time.</p>}
        <Field label="Brand" htmlFor="ge-brand"><ListTextInput single id="ge-brand" value={f.brand} suggestions={asSuggestions(used?.brands)} onChange={(v) => set("brand", v)} /></Field>
        <Field label="Details" htmlFor="ge-details" info={dial ? "Free text — e.g. microns per click (a note only; the converter doesn't use it)." : undefined}>
          <textarea id="ge-details" rows={2} value={f.details} onChange={(e) => set("details", e.target.value)} />
        </Field>
        <Field label="CoffeeJSON id" htmlFor="ge-coffeejson"
          info={<>This model's id in CoffeeJSON's gear list (coffeejson.org), like hario-v60, so CoffeeJSON recipes that name it link to it, and recipes you share name it.
            {f.type === "grinder" ? " For a grinder, only the same grinder with the same dial: a recipe's setting on it is used as it is, unless it names another version." : " For a brewer, its family is fine (the size goes as CoffeeJSON's variant)."} Leave empty for none.</>}>
          <input id="ge-coffeejson" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="none" value={f.coffeejsonId} onChange={(e) => set("coffeejsonId", e.target.value)} />
        </Field>
        </div>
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
            <Field label="Burrs" htmlFor="ge-burrs"><ListTextInput single id="ge-burrs" value={f.burrs} suggestions={asSuggestions(used?.burrs)} onChange={(v) => set("burrs", v)} /></Field>
            <label className="check"><input type="checkbox" checked={f.secondaryEnabled} onChange={(e) => set("secondaryEnabled", e.target.checked)} /> This grinder has a separate secondary adjustment</label>
            {f.secondaryEnabled && <Field label="Secondary adjustment name" htmlFor="ge-secondary-label" info="For example, Micro setting or Inner ring. This position is recorded separately and is not used in conversion."><input id="ge-secondary-label" maxLength={100} value={f.secondaryLabel} onChange={(e) => set("secondaryLabel", e.target.value)} /></Field>}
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
                      {info.estimated?.includes(m) && !cannot.includes(m) && <span className="est-badge" title="Estimated — extrapolated, not from the source">est.</span>}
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
            <div className="group">
            <Field label="Where these ranges come from" htmlFor="ge-confidence">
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
            <div className="panel stack-sm">
            <fieldset className="checks" data-testid="estimated-rows">
              <legend>Estimated rows <span className="muted small">(worked out from the others, not from the source — shown as “est.”)</span></legend>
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
            <div className="group"><div className="cols cols-3">
              <Field label="Step (rounding)" htmlFor="ge-step" info="Automatic recommendations round to this increment. For a stepless grinder, choose a useful dial-reading precision; it does not imply physical clicks."><NumInput id="ge-step" value={f.step} onChange={(n) => set("step", n)} decimals={3} fractions /></Field>
              <Field label="Physical min" htmlFor="ge-min"><NumInput id="ge-min" value={f.min} onChange={(n) => set("min", n)} decimals={2} /></Field>
              <Field label="Physical max" htmlFor="ge-max"><NumInput id="ge-max" value={f.max} onChange={(n) => set("max", n)} decimals={2} /></Field>
            </div></div>
            <Field label="Burrs touch at" htmlFor="ge-contact" hint={<>The setting where the burrs just touch (often 0 when the dial counts from closed burrs). Brew setup and suggestions size grind moves as a percentage of the distance from here. Empty = not known: 0 is assumed.</>}>
              <NumInput id="ge-contact" value={f.contactDial} onChange={(n) => set("contactDial", n)} decimals={2} fractions={f.notation === "thirds"} placeholder="not known" />
            </Field>
            <details><summary>Advanced grind adjustments</summary>
              <p className="hint">Optional safe operating limits constrain automatic recommendations; physical limits above still describe the dial.</p>
              <div className="grid2"><Field label="Safe operating minimum" htmlFor="ge-safe-min"><NumInput id="ge-safe-min" value={f.safeMin} onChange={(n) => set("safeMin", n)} decimals={2} /></Field><Field label="Safe operating maximum" htmlFor="ge-safe-max"><NumInput id="ge-safe-max" value={f.safeMax} onChange={(n) => set("safeMax", n)} decimals={2} /></Field></div>
              <p className="hint">Optional reference span in the grinder's native units for each category. Empty uses that category's low–high range.</p>
              <Field label="Adjustment direction" htmlFor="ge-direction"><select id="ge-direction" value={f.direction} onChange={(e) => set("direction", e.target.value as "coarser-up" | "finer-up")}><option value="coarser-up">Higher numbers are coarser</option><option value="finer-up">Higher numbers are finer</option></select></Field>
              {METHODS.map((m) => <Field key={m} label={`${METHOD_LABELS[m]} reference span`} htmlFor={`ge-span-${m}`}><NumInput id={`ge-span-${m}`} value={spans[m] ?? null} min={0.001} decimals={3} onChange={(n) => setSpans((s) => { const next = { ...s }; if (n == null) delete next[m]; else if (n > 0) next[m] = n; return next; })} /></Field>)}
            </details>
            <div className="group">
            <Field label="Scale description" htmlFor="ge-scale"><input id="ge-scale" value={f.scale} onChange={(e) => set("scale", e.target.value)} /></Field>
              <Field label="Dial notation" htmlFor="ge-notation" info="Thirds: the digit after the point counts thirds, like the Fellow Ode (5.1 = 5⅓, 5.2 = 5⅔).">
                <select id="ge-notation" value={f.notation} onChange={(e) => set("notation", e.target.value as "decimal" | "thirds")}>
                  <option value="decimal">Decimal (5.5 = halfway)</option><option value="thirds">Thirds (5.1 = 5⅓)</option>
                </select>
              </Field>
              <Field label="Dial shows setting ÷" htmlFor="ge-divisor" hint="Note only, e.g. 10 for a dial that reads 7.2 at 72 clicks.">
                <NumInput id="ge-divisor" value={f.dialDivisor} onChange={(n) => set("dialDivisor", n)} decimals={2} />
              </Field>
            </div>
          </>
        )}
        {f.type === "brewer" && (
          <div className="group">
            <ListFields id="ge-var" label="Sizes and baskets" item="size or basket" values={f.variants} onChange={(v) => set("variants", v)} placeholder="e.g. 02, Double basket" />
            <Field label="Grind category" htmlFor="ge-dm" info="Which grind range on your grinders this brewer uses. Recipes can still pick another (e.g. a Switch as pour-over).">
              <select id="ge-dm" value={f.defaultMethod ?? ""} onChange={(e) => set("defaultMethod", (e.target.value || null) as Method | null)}>
                <option value="" disabled>Choose…</option>
                {METHODS.map((m) => <option key={m} value={m}>{METHOD_LABELS[m]}</option>)}
              </select>
            </Field>
            {f.profiles ? <div className="field" data-testid="ge-automatic-fixed"><span className="label">Brews by itself</span><span className="muted">Yes, with its own brew screen</span></div> : <Field label="Brews by itself" htmlFor="ge-automatic" info="For a drip coffee maker: you fill it, press start and it does the rest. Brewing on it shows what to do at the machine instead of the pour timer.">
              <div className="seg big" role="group" aria-label="Brews by itself" id="ge-automatic">
                {([true, false] as const).map((v) => <button key={String(v)} type="button" className={f.automatic === v ? "on" : ""} aria-pressed={f.automatic === v} onClick={() => set("automatic", v)}>{v ? "Yes" : "No"}</button>)}
              </div>
            </Field>}
            <FitFields id="ge-fits" label="Filters it takes" methods values={f.filterFits} onChange={(v) => set("filterFits", v)}
              info="The shapes of filter that go in it. If a machine has a basket for each kind of brew, choose the grind category each shape is for." />
            <Field label="Brew profiles" htmlFor="ge-profiles" info="For a brewer you can program. Its own settings then replace the standard ones in its recipes, and a recipe can be sent straight to it. For a Fellow Aiden, connect your Fellow account in Settings → Brewing. Leave it at None for any other brewer.">
              <select id="ge-profiles" value={f.profiles ?? ""} onChange={(e) => set("profiles", e.target.value || null)}>
                <option value="">None</option>
                {Object.entries(PROFILE_FORMATS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </select>
            </Field>
          </div>
        )}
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
  const [entry, setEntry] = useState<LibraryEntry | null>(null);
  const hasRanges = item.type === "grinder" && Boolean(item.grindRanges && Object.keys(item.grindRanges.methods ?? {}).length);
  useEffect(() => {
    const t = setTimeout(() => {
      api.post<LibraryEntry>(`/api/gear/${encodeURIComponent(item.id)}/library-entry`, { confidence, source, note }).then(setEntry).catch(() => {});
    }, 250);
    return () => clearTimeout(t);
  }, [item.id, confidence, source, note]);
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
            <Field label="Where the ranges come from" htmlFor="sg-conf">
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


/** Add gear from the built-in library (an editable copy), or start a custom item. */
function LibraryPicker({ start, onClose, onCustom, onAdded }: { /** The tab it opens on. */ start: GearTab; onClose: () => void; /** Nothing fits: a blank one of the kind being looked at. */ onCustom: (t: GearTab) => void; onAdded?: (g: GearT) => void }) {
  const { reload, act } = useData();
  const [items, setItems] = useState<LibGear[] | null>(null);
  const [tab, setTab] = useState<GearTab>(start);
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
    <FullScreen title="Add gear" onClose={onClose}
      footer={<button className="block" onClick={() => onCustom(tab)}>Add custom gear</button>}>
      <div className="stack" data-testid="gear-library">
        <GearLibraryBrowser items={items} tab={tab} onTab={setTab} emptyHint="Nothing in the library matches — add it as custom gear."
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
                <button className="small-btn" onClick={() => add(g)} aria-label={`Add another ${g.name}`}>✓ Added · add another</button>
              ) : (
                <button className="small-btn" onClick={() => add(g)} aria-label={`Add ${g.name}`}>Add</button>
              )}
            </>
          )} />
      </div>
    </FullScreen>
  );
}
