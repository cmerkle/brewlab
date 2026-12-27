// Browsing the gear library, one kind at a time: a search, chips for the kinds of brewer or grinder, and groups —
// brewers by kind, grinders by brand. Used by Gear's tabs (+ → From the … library) and setup's Brewers / Grinders steps.
import { useState, type ReactNode } from "react";
import { SearchInput } from "./ui";

export interface LibGear {
  id: string; name: string; brand: string | null; type: "grinder" | "brewer" | "other"; category: string;
  units: string | null; hasRanges: boolean; methods: string[]; confidence: string | null; owned: boolean;
}

export const CATEGORY_LABELS: Record<string, string> = {
  "hand-grinder": "Hand grinders", "electric-grinder": "Electric grinders", "blade-grinder": "Blade grinders", "cone-dripper": "Cone drippers",
  "flat-bottom-dripper": "Flat-bottom drippers", "hybrid-dripper": "Hybrid / switch drippers", "immersion-dripper": "Immersion drippers",
  "aeropress": "AeroPress", "rapid-brewer": "Rapid brewers", "french-press": "French presses", "moka-pot": "Moka pots",
  "espresso-machine": "Espresso machines", "batch-brewer": "Drip coffee makers", "cezve": "Cezves (Turkish)",
  "cold-brew-maker": "Cold brew makers", "siphon": "Siphons", "other": "Other",
};
/** Short chip labels for the kind filter. */
const CHIP_LABELS: Record<string, string> = {
  "hand-grinder": "Hand", "electric-grinder": "Electric", "blade-grinder": "Blade", "cone-dripper": "Cone", "flat-bottom-dripper": "Flat-bottom",
  "hybrid-dripper": "Hybrid", "immersion-dripper": "Immersion", "aeropress": "AeroPress", "rapid-brewer": "Rapid",
  "french-press": "French press", "moka-pot": "Moka", "espresso-machine": "Espresso", "batch-brewer": "Drip machine",
  "cezve": "Cezve", "cold-brew-maker": "Cold brew", "siphon": "Siphon", "other": "Other",
};

export type GearTab = "brewer" | "grinder";
const tabOf = (g: LibGear): GearTab => (g.type === "grinder" ? "grinder" : "brewer");
const NO_BRAND = "Other makers";
const byName = (a: LibGear, b: LibGear) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
const byBrandName = (a: LibGear, b: LibGear) =>
  (a.brand ?? "~").localeCompare(b.brand ?? "~", undefined, { sensitivity: "base" }) || byName(a, b);

export function matchesGear(g: LibGear, needle: string) {
  return !needle || `${g.name} ${g.brand ?? ""} ${CATEGORY_LABELS[g.category] ?? ""}`.toLowerCase().includes(needle);
}

/** The library's brewers or grinders, organised. `row` renders one item's line (name, note, button). */
export function GearLibraryBrowser({ items, kind: tab, row, emptyHint }: {
  items: LibGear[] | null; kind: GearTab;
  row: (g: LibGear) => ReactNode; emptyHint: string;
}) {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<string | null>(null);
  const needle = q.trim().toLowerCase();
  const all = items ?? [];
  const matching = all.filter((g) => matchesGear(g, needle));
  const inTab = matching.filter((g) => tabOf(g) === tab);
  // Kind chips: the kinds this tab has (counted with the search applied).
  const kinds = Object.keys(CATEGORY_LABELS).filter((c) => all.some((g) => tabOf(g) === tab && g.category === c));
  const activeKind = kind && kinds.includes(kind) ? kind : null;
  const shown = inTab.filter((g) => !activeKind || g.category === activeKind);

  // Brewers by kind (then brand); grinders by brand.
  const groups: [string, LibGear[]][] = tab === "brewer"
    ? kinds.map((c) => [CATEGORY_LABELS[c], shown.filter((g) => g.category === c).sort(byBrandName)] as [string, LibGear[]]).filter(([, gs]) => gs.length)
    : [...new Set(shown.map((g) => g.brand ?? NO_BRAND))]
      .sort((a, b) => (a === NO_BRAND ? 1 : b === NO_BRAND ? -1 : a.localeCompare(b, undefined, { sensitivity: "base" })))
      .map((b) => [b, shown.filter((g) => (g.brand ?? NO_BRAND) === b).sort(byName)] as [string, LibGear[]]);

  return (
    <div className="stack library" data-testid="gear-library-browser">
      <SearchInput placeholder={`Search ${tab}s…`} label={`Search the ${tab} library`} value={q} onChange={setQ} />
      {kinds.length > 1 && (
        <div className="chip-row" role="group" aria-label={tab === "brewer" ? "Kind of brewer" : "Kind of grinder"}>
          <button type="button" className={`chip${activeKind ? "" : " on"}`} aria-pressed={!activeKind} onClick={() => setKind(null)}>All</button>
          {kinds.map((c) => {
            const n = inTab.filter((g) => g.category === c).length;
            return (
              <button type="button" key={c} className={`chip${activeKind === c ? " on" : ""}`} aria-pressed={activeKind === c}
                onClick={() => setKind(activeKind === c ? null : c)} disabled={!n && activeKind !== c}>
                {CHIP_LABELS[c] ?? c} <span className="n">{n}</span>
              </button>
            );
          })}
        </div>
      )}
      {!items && <p className="muted">Loading…</p>}
      {items && shown.length === 0 && (
        <p className="muted" data-testid="lib-empty">{emptyHint}</p>
      )}
      {groups.map(([title, gs]) => (
        <section key={title} data-testid="lib-group">
          <h2 className="group">{title} <span className="muted small">{gs.length}</span></h2>
          <ul className="lib-list">{gs.map((g) => <li key={g.id} data-lib={g.id}>{row(g)}</li>)}</ul>
        </section>
      ))}
    </div>
  );
}
