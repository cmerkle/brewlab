import { drinkWords } from "../../shared/drinks";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Brew } from "../api";
import { FullScreen, fmtRating } from "../ui";
import { afterDrill } from "../insights/Drill";
import { Photo } from "./BrewPhotos";
import { byMonth } from "./BrewLog";

/** One photo of one brew: a brew with several photos gives several tiles, all dated by the brew. */
type Shot = { brew: Brew; src: string; n: number; of: number; brewedAt: string };

const shortDay = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const longDay = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
/** What the cup was, for a caption or a label: the coffee, else the recipe. */
const whatOf = (b: Brew) => b.coffee || b.recipeName || "Brew";

/**
 * The Brew Log's Photos view: every photo on the brews shown (the log's search and filters apply), newest first, by month.
 * Each tile carries its date; a tap opens it large with Newer / Older and *Open brew*. Following the latte art over time is
 * the point, so nothing is cropped away in the large view.
 */
export function PhotoLibrary({ brews, narrowed, onOpenBrew }: { brews: Brew[]; /** A search or filter is on. */ narrowed: boolean; onOpenBrew: (b: Brew) => void }) {
  const shots = useMemo(() => [...brews].sort((a, b) => b.brewedAt.localeCompare(a.brewedAt))
    .flatMap((brew) => (brew.photos ?? []).map((src, i, all): Shot => ({ brew, src, n: i + 1, of: all.length, brewedAt: brew.brewedAt }))), [brews]);
  const months = useMemo(() => byMonth(shots), [shots]);
  const [open, setOpen] = useState<number | null>(null);
  const [missing, setMissing] = useState<string[]>([]);
  const shot = open != null ? shots[open] ?? null : null;
  // The list can change under the viewer (a filter, a brew deleted elsewhere): close rather than show another photo.
  useEffect(() => { if (open != null && !shots[open]) setOpen(null); }, [open, shots]);
  useEffect(() => {
    if (open == null) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") setOpen((i) => (i != null && i > 0 ? i - 1 : i));
      if (e.key === "ArrowRight") setOpen((i) => (i != null && i < shots.length - 1 ? i + 1 : i));
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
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
  if (!shots.length) return <p className="muted" data-testid="photos-empty">No photos on {narrowed ? "these brews" : "your brews"} yet. Add them when you log a brew, or later from Edit.</p>;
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
                  aria-label={`${whatOf(s.brew)}, ${longDay(s.brewedAt)}${s.of > 1 ? `, photo ${s.n} of ${s.of}` : ""}`}>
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
            <button disabled={open === 0} onClick={() => setOpen(open! - 1)} aria-label="Newer photo">‹ Newer</button>
            <button className="primary grow" data-testid="photo-open-brew" onClick={() => { const b = shot.brew; afterDrill(() => setOpen(null), () => onOpenBrew(b)); }}>Open brew</button>
            <button disabled={open === shots.length - 1} onClick={() => setOpen(open! + 1)} aria-label="Older photo">Older ›</button>
          </div>}>
          <div className="stack" data-testid="photo-viewer" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
            <Photo src={shot.src} className="photo-large photo-viewer-img" alt={`${whatOf(shot.brew)}, ${longDay(shot.brewedAt)}`} />
            <div className="stack tight">
              <strong>{whatOf(shot.brew)}{shot.brew.rating != null ? ` · ${fmtRating(shot.brew.rating)}★` : ""}</strong>
              <span className="muted small">{[drinkWords(shot.brew) || null, shot.brew.coffee && shot.brew.recipeName, shot.brew.brewerName,
                new Date(shot.brewedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }), shot.of > 1 ? `photo ${shot.n} of ${shot.of}` : null].filter(Boolean).join(" · ")}</span>
              {shot.brew.notes && <p className="small">{shot.brew.notes}</p>}
            </div>
          </div>
        </FullScreen>
      )}
    </div>
  );
}
