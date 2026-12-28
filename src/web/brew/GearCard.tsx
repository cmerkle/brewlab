import { METHOD_LABELS } from "../../shared/grind";
import { isBlade } from "../../shared/blade";
import type { Gear } from "../api";
import { FullScreen, Menu, useData, useOneOpen } from "../ui";
import { MetricIcon } from "../cards";
import { Photo } from "./BrewPhotos";
import { useState } from "react";
import { exportItem } from "../ItemsTransfer";
import { GearCareLines } from "./GearCare";
import { useFilterCatalog } from "./Filters";

/**
 * A card that opens: a name and one line about it; a tap anywhere on it shows the rest (owner's choice 2026-12-26: Gear's cards were a
 * screenful each). `always` stays when it's folded (care that's due).
 */
export function FoldCard({ name, summary, testId, onEdit, menu, thumb, always, children }: {
  name: string; summary: string; testId: string; onEdit: () => void; menu?: React.ReactNode; thumb?: (open: boolean) => React.ReactNode; always?: (open: boolean) => React.ReactNode; children: React.ReactNode;
}) {
  const { ref, open, toggle } = useOneOpen();
  return (
    <article ref={ref} className={`card fold-card${open ? " open" : ""}`} data-testid={testId}>
      <header>
        {thumb?.(open)}
        <div className="fold-title">
          <h3><button type="button" className="fold-toggle" aria-expanded={open} onClick={toggle} data-testid="gear-toggle">{name}</button></h3>
          {summary && <p className="small muted">{summary}</p>}
        </div>
        <button type="button" className="small-btn" onClick={onEdit}>Edit</button>
        {menu}
      </header>
      {always?.(open)}
      {open && children}
    </article>
  );
}

/** A piece of gear, folded to its name and one line. */
export function GearCard({ gear: g, photos, onEdit }: { gear: Gear; /** Some gear in the list has a photo: one without gets a plain tile, so the names line up. */ photos: boolean; onEdit: () => void }) {
  const { recipes } = useData();
  const shapes = useFilterCatalog();
  const [large, setLarge] = useState(false);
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
  const photo = g.photo && <Photo className="gear-thumb" src={g.photo} fallback={false} alt="" loading="lazy" />;
  return (<>
    {large && g.photo && <FullScreen title={g.name} onClose={() => setLarge(false)}>
      <Photo className="photo-large" src={g.photo} alt={`Photo of ${g.name}`} data-testid="gear-photo-large" />
    </FullScreen>}
    <FoldCard name={g.name} summary={summary} testId={`gear-${g.id}`} onEdit={onEdit}
      thumb={photo || photos ? (open) => !photo ? <span className="gear-thumb none" aria-hidden="true"><MetricIcon name={grinder ? "grind" : "cup"} /></span>
        : open ? <button type="button" className="photo-thumb-btn" onClick={() => setLarge(true)} aria-label={`Show the photo of ${g.name}`} data-testid="gear-photo">{photo}</button> : photo : undefined}
      always={(open) => <GearCareLines gear={g} dueOnly={!open} />}
      menu={<Menu label={`More actions for ${g.name}`} items={[{ label: "Export Brewlab JSON…", onClick: () => exportItem("gear", g.id), testId: "export-json" }]} />}>
      {g.details && <p className="small muted">{g.details}</p>}
      <dl className="rows">
        {rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        {!grinder && !!g.filterFits?.length && <div data-testid="takes-filters"><dt>Filters</dt><dd>{g.filterFits.map((x, i) => <div key={i}>{shapes?.shapes.find((s) => s.id === x.fit)?.label ?? x.fit}{!!x.methods?.length && <span className="muted"> · {x.methods.map((m) => METHOD_LABELS[m].replace(/ \([^)]*\)$/, "")).join(", ")}</span>}</div>)}</dd></div>}
      </dl>
    </FoldCard>
  </>);
}
