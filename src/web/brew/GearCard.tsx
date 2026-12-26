import { useState } from "react";
import { METHOD_LABELS } from "../../shared/grind";
import { isBlade } from "../../shared/blade";
import type { Gear } from "../api";
import { Menu, useData } from "../ui";
import { exportItem } from "../ItemsTransfer";
import { GearCareLines } from "./GearCare";

/**
 * A piece of gear: its name and one line about it; a tap anywhere on it opens the rest (owner's choice 2026-12-26: the cards were a
 * screenful each). Care that's due always shows.
 */
export function GearCard({ gear: g, onEdit }: { gear: Gear; onEdit: () => void }) {
  const { recipes } = useData();
  const [open, setOpen] = useState(false);
  const used = recipes.filter((r) => r.brewerId === g.id || r.grinderId === g.id).length;
  const usedWords = used ? `${used} recipe${used > 1 ? "s" : ""}` : null;
  const ranges = Object.keys(g.grindRanges?.methods ?? {}).length;
  const confidence = g.rangeInfo?.confidence ?? g.library?.confidence;
  const grinder = g.type === "grinder", blade = isBlade(g);
  const summary = [
    g.brand,
    grinder ? (blade ? "Size and time" : g.units || "Numbered settings") : g.defaultMethod ? METHOD_LABELS[g.defaultMethod] : null,
    grinder && !blade && !ranges ? "No conversion data yet" : null,
    usedWords,
  ].filter((x) => x && !g.name.toLowerCase().includes(x.toLowerCase())).join(" · "); // the name often says the brand already
  const rows: [string, string][] = [
    ...(grinder && blade ? [["Grind by", "Size and time (no dial)"] as [string, string]] : []),
    ...(grinder && !blade ? [
      ["Units", g.units || "Numbered settings"] as [string, string],
      ...(g.burrs ? [["Burrs", g.burrs] as [string, string]] : []),
      ...(g.grindRanges?.unsupported?.length ? [["Unsupported", g.grindRanges.unsupported.map((m) => METHOD_LABELS[m]).join(", ")] as [string, string]] : []),
      ["Conversion", ranges ? `${ranges} ${ranges === 1 ? "range" : "ranges"}${confidence ? ` · ${confidence}` : ""}` : "No conversion data yet"] as [string, string],
    ] : []),
    ...(!grinder && g.defaultMethod ? [["Brews as", METHOD_LABELS[g.defaultMethod]] as [string, string]] : []),
    ...(g.variants?.length ? [[grinder ? "Version" : "Variants", g.variants.join(", ")] as [string, string]] : []),
    ...(usedWords ? [["Used by", usedWords] as [string, string]] : []),
  ];
  return (
    <article className={`card fold-card${open ? " open" : ""}`} data-testid={`gear-${g.id}`}>
      <header>
        <div className="fold-title">
          <h3><button type="button" className="fold-toggle" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="gear-toggle">{g.name}</button></h3>
          {summary && <p className="small muted">{summary}</p>}
        </div>
        <button type="button" className="small-btn" onClick={onEdit}>Edit</button>
        <Menu label={`More actions for ${g.name}`} items={[{ label: "Export Brewlab JSON…", onClick: () => exportItem("gear", g.id), testId: "export-json" }]} />
      </header>
      <GearCareLines gear={g} dueOnly={!open} />
      {open && <>
        {g.details && <p className="small muted">{g.details}</p>}
        <dl className="rows">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      </>}
    </article>
  );
}
