import { drinkWords } from "../../shared/drinks";
import { filtersWords } from "../../shared/coffeefilter";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Brew } from "../api";
import { FullScreen, fmtRating } from "../ui";
import { afterDrill } from "../insights/Drill";
import { Photo } from "./BrewPhotos";
import { byMonth } from "./BrewLog";
import { reopenFor, useKeepForReload } from "../reopen";

/** One photo of one brew: a brew with several photos gives several tiles, all dated by the brew. */
type Shot = { brew: Brew; src: string; n: number; of: number; brewedAt: string };

const shortDay = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const longDay = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
const keyOf = (s: Shot) => `${s.brew.id}|${s.src}`;
/** Keeps the open photo for a reload while the viewer is open (src/web/reopen.ts). */
function KeepPhoto({ photoKey }: { photoKey: string }) { useKeepForReload("photo", null, { key: photoKey }); return null; }
/** What the cup was, for a caption or a label: the coffee, else the recipe. */
const whatOf = (b: Brew) => b.coffee || b.recipeName || "Brew";

/**
 * The Brew Log's Photos view: every photo on the brews shown (the log's search and filters apply), newest first, by month.
 * Each tile carries its date; a tap opens it large with Newer / Older and *Open brew*. Following the latte art over time is
 * the point, so nothing is cropped away in the large view.
 */
export function PhotoLibrary({ brews, narrowed, whose, onOpenBrew }: { brews: Brew[]; /** A search or filter is on. */ narrowed: boolean; /** Someone else's log: their name. */ whose?: string | null; onOpenBrew: (b: Brew) => void }) {
  // Newest first by the instant (times can carry different offsets), then the newer brew.
  const shots = useMemo(() => [...brews].sort((a, b) => (Date.parse(b.brewedAt) - Date.parse(a.brewedAt)) || b.id - a.id)
    .flatMap((brew) => (brew.photos ?? []).map((src, i, all): Shot => ({ brew, src, n: i + 1, of: all.length, brewedAt: brew.brewedAt }))), [brews]);
  const months = useMemo(() => byMonth(shots), [shots]);
  // The open photo by what it is (brew + file), not its place in the list, so a refresh can't swap in another one; kept for a
  // reload (an iPhone Duo folding reloads the page), like the log's dialogs.
  const [openKey, setOpenKey] = useState<string | null>(() => (reopenFor(["photo"])?.state.key as string | undefined) ?? null);
  const found = openKey != null ? shots.findIndex((s) => keyOf(s) === openKey) : -1;
  const open = found >= 0 ? found : null;
  const setOpen = (i: number | null) => setOpenKey(i != null && shots[i] ? keyOf(shots[i]) : null);
  const [missing, setMissing] = useState<string[]>([]);
  const shot = open != null ? shots[open] : null;
  // The list can change under the viewer (a filter, a brew deleted elsewhere): close once the photo is gone.
  useEffect(() => { if (openKey != null && found < 0 && brews.length) setOpenKey(null); }, [openKey, found, brews.length]);
  useEffect(() => {
    if (open == null) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft" && open > 0) setOpen(open - 1);
      if (e.key === "ArrowRight" && open < shots.length - 1) setOpen(open + 1);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  // At either end the button that stepped there is disabled: focus moves to the one that still works, not to the page.
  // (The browser may have dropped focus from the disabled button already, so the button that stepped is remembered.)
  const newer = useRef<HTMLButtonElement>(null), older = useRef<HTMLButtonElement>(null), stepped = useRef<"newer" | "older" | null>(null);
  useEffect(() => {
    if (open == null || !stepped.current) return;
    if (open === 0 && stepped.current === "newer") older.current?.focus();
    if (open === shots.length - 1 && stepped.current === "older") newer.current?.focus();
    stepped.current = null;
  }, [open, shots.length]);

  // A sideways swipe on the photo: left = older, right = newer. Not from the screen's left edge, which is Back.
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => { const t = e.touches[0]; swipe.current = t && t.clientX > 30 ? { x: t.clientX, y: t.clientY } : null; };
  const onTouchEnd = (e: React.TouchEvent) => {
    const from = swipe.current, t = e.changedTouches[0];
    swipe.current = null;
    if (!from || !t || open == null) return;
    const dx = t.clientX - from.x, dy = t.clientY - from.y;
    if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    if (dx < 0 && open < shots.length - 1) setOpen(open + 1);
    if (dx > 0 && open > 0) setOpen(open - 1);
  };
  if (!shots.length) return <p className="muted" data-testid="photos-empty">{whose
    ? `No photos on ${narrowed ? "these brews" : `${whose}'s brews`} yet.`
    : `No photos on ${narrowed ? "these brews" : "your brews"} yet. Add them when you log a brew, or later from Edit.`}</p>;
  const index = new Map(shots.map((s, i) => [s, i]));
  return (
    <div className="stack" data-testid="photo-library">
      {months.map((m) => (
        <section key={m.key} className="log-month" aria-labelledby={`photos-${m.key}`}>
          <h2 className="log-month-head eyebrow" id={`photos-${m.key}`}><span>{m.label}</span><span className="muted small">{m.brews.length} {m.brews.length === 1 ? "photo" : "photos"}</span></h2>
          <ul className="plain photo-grid">
            {m.brews.map((s) => (
              <li key={`${s.brew.id}-${s.src}`}>
                <button type="button" className="photo-tile" onClick={() => setOpen(index.get(s)!)} data-testid="photo-tile"
                  aria-label={`${whatOf(s.brew)}, ${longDay(s.brewedAt)}${s.brew.rating != null ? `, rated ${fmtRating(s.brew.rating)} stars` : ""}${s.of > 1 ? `, photo ${s.n} of ${s.of}` : ""}`}>
                  {missing.includes(s.src) ? <span className="photo-unavailable small muted">Photo unavailable</span>
                    : <Photo src={s.src} alt="" loading="lazy" fallback={false} onError={() => setMissing((m) => [...m, s.src])} />}
                  <span className="photo-tile-date" aria-hidden="true">{shortDay(s.brewedAt)}</span>
                  {s.brew.rating != null && <span className="photo-tile-rating" aria-hidden="true">{fmtRating(s.brew.rating)}★</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {shot && (
        <FullScreen title={longDay(shot.brewedAt)} onClose={() => setOpen(null)}
          footer={<div className="row">
            <button ref={newer} disabled={open === 0} onClick={() => { stepped.current = "newer"; setOpen(open! - 1); }} aria-label="Newer photo">‹ Newer</button>
            <button className="primary grow" data-testid="photo-open-brew" onClick={() => { const b = shot.brew; afterDrill(() => setOpen(null), () => onOpenBrew(b)); }}>Open brew</button>
            <button ref={older} disabled={open === shots.length - 1} onClick={() => { stepped.current = "older"; setOpen(open! + 1); }} aria-label="Older photo">Older ›</button>
          </div>}>
          <div className="stack photo-viewer" data-testid="photo-viewer" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
            <KeepPhoto photoKey={keyOf(shot)} />
            <p className="sr-only" aria-live="polite">Photo {open! + 1} of {shots.length}</p>
            <Photo src={shot.src} className="photo-large photo-viewer-img" alt={`${whatOf(shot.brew)}, ${longDay(shot.brewedAt)}`} />
            <div className="stack tight">
              <strong>{whatOf(shot.brew)}{shot.brew.rating != null ? ` · ${fmtRating(shot.brew.rating)}★` : ""}</strong>
              <span className="muted small">{[drinkWords(shot.brew) || null, shot.brew.coffee && shot.brew.recipeName, shot.brew.brewerName, filtersWords(shot.brew.filters),
                new Date(shot.brewedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }), shot.of > 1 ? `photo ${shot.n} of ${shot.of}` : null].filter(Boolean).join(" · ")}</span>
              {shot.brew.notes && <p className="small">{shot.brew.notes}</p>}
            </div>
          </div>
        </FullScreen>
      )}
    </div>
  );
}
