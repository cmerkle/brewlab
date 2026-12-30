import { useDelete } from "./useDelete";
import { Fragment, type ReactNode } from "react";
import { basketNoun, basketWords, nouns } from "../../shared/basket";
import { METHOD_LABELS } from "../../shared/grind";
import { isBlade } from "../../shared/blade";
import { useBrewVocab } from "./Advice";
import type { Gear } from "../api";
import { Menu, useData, useOneOpen } from "../ui";
import { MetricIcon } from "../cards";
import { LargePhoto, Photo } from "./BrewPhotos";
import { useState } from "react";
import { exportItem } from "../ItemsTransfer";
import { GearCareLines } from "./GearCare";
import { useFilterCatalog } from "./Filters";
import { useOwnedRows } from "./GearOwned";

/**
 * A card that opens: a name and one line about it; a tap anywhere on it shows the rest (owner's choice 2026-12-26: Gear's cards were a
 * screenful each). `always` stays when it's folded (care that's due).
 */
export function FoldCard({ name, summary, testId, onEdit, menu, picture, always, children }: {
  name: string; summary: string; testId: string; onEdit: () => void; menu?: React.ReactNode; /** Its photo; `tile`: something else in the list has one, so one without gets a plain tile and the names line up. */ picture: { photo?: string | null; tile: boolean; icon: Parameters<typeof MetricIcon>[0]["name"] }; always?: (open: boolean) => React.ReactNode; children: React.ReactNode;
}) {
  const { ref, open, toggle } = useOneOpen();
  const [large, setLarge] = useState(false);
  const photo = picture.photo && <Photo className="gear-thumb" src={picture.photo} fallback={false} alt="" loading="lazy" />;
  return (<>
    {large && picture.photo && <LargePhoto title={name} src={picture.photo} alt={`Photo of ${name}`} testId="gear-photo-large" onClose={() => setLarge(false)} />}
    <article ref={ref} className={`card fold-card${open ? " open" : ""}`} data-testid={testId}>
      <header>
        {!photo ? picture.tile && <span className="gear-thumb none" aria-hidden="true"><MetricIcon name={picture.icon} /></span>
          : open ? <button type="button" className="photo-thumb-btn" onClick={() => setLarge(true)} aria-label={`Show the photo of ${name}`} data-testid="gear-photo">{photo}</button> : photo}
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
  </>);
}

/** A piece of gear, folded to its name and one line. */
export function GearCard({ gear: g, photos, onEdit, onDuplicate }: { gear: Gear; /** Something in the list has a photo. */ photos: boolean; onEdit: () => void; onDuplicate: () => void }) {
  const { recipes } = useData();
  const shapes = useFilterCatalog(), owned = useOwnedRows(), del = useDelete();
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
  const noun = basketNoun(g, useBrewVocab()), perBasket = Boolean(g.baskets?.some((b) => b.fits?.length)), shape = (id: string) => shapes?.shapes.find((s) => s.id === id)?.label ?? id;
  const rows: [string, ReactNode][] = [
    ...(grinder && blade ? [["Grind by", "Size and time (no dial)"] as [string, string]] : []),
    ...(grinder && !blade ? [
      ["Units", g.units || "Numbered settings"] as [string, string],
      ...(g.burrs ? [["Burrs", g.burrs] as [string, string]] : []),
      ...(g.grindRanges?.unsupported?.length ? [["Unsupported", g.grindRanges.unsupported.map((m) => METHOD_LABELS[m]).join(", ")] as [string, string]] : []),
      ["Conversion", ranges ? `${ranges} ${ranges === 1 ? "range" : "ranges"}${confidence ? ` · ${confidence}` : ""}` : "No conversion data yet"] as [string, string],
    ] : []),
    ...(!grinder && g.defaultMethod ? [["Brews as", METHOD_LABELS[g.defaultMethod]] as [string, string]] : []),
    ...(g.variants?.length ? [[grinder ? "Version" : "Variants", g.variants.join(", ")] as [string, string]] : []),
    ...(g.baskets?.length && !perBasket ? [[nouns(noun), <>{g.baskets.map((b, i) => <Fragment key={b.id}>{i > 0 && " "}<span className="nowrap">{basketWords(b)}{i < g.baskets!.length - 1 && ","}</span></Fragment>)}</>] as [string, ReactNode]] : []),
    ...(usedWords ? [["Used by", usedWords] as [string, string]] : []),
    ...owned(g),
  ];
  return (
    <FoldCard name={g.name} summary={summary} testId={`gear-${g.id}`} onEdit={onEdit}
      picture={{ photo: g.photo, tile: photos, icon: grinder ? "grind" : "cup" }}
      always={(open) => <GearCareLines gear={g} dueOnly={!open} />}
      menu={<Menu label={`More actions for ${g.name}`} items={[{ label: "Duplicate", onClick: onDuplicate, testId: "duplicate" }, { label: "Export Brewlab JSON…", onClick: () => exportItem("gear", g.id), testId: "export-json" }, { label: "Delete", danger: true, onClick: () => void del.gear(g), testId: "delete" }]} />}>
      {g.details && <p className="small muted">{g.details}</p>}
      <dl className="rows">
        {rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        {!grinder && (perBasket ? <div data-testid="takes-filters"><dt>{nouns(noun)} and filters</dt><dd>{g.baskets!.map((b) => <div key={b.id}>{b.fits?.length ? <><span className="muted">{basketWords(b)} · </span>{b.fits.map(shape).join(", ")}</> : basketWords(b)}</div>)}</dd></div>
          : !!g.filterFits?.length && <div data-testid="takes-filters"><dt>Filters</dt><dd>{g.filterFits.map((x, i) => <div key={i}>{shape(x.fit)}</div>)}</dd></div>)}
      </dl>
    </FoldCard>
  );
}
