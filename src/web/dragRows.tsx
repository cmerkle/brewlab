// A list put in order by hand: drag a row by its handle, or move it with the arrow keys (the filter stack, puck prep). Rows are found by
// `data-row`, the handle by `data-handle`; the caller owns the list and gets the new order.
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

export const Grip = () => <svg className="stack-grip" viewBox="0 0 8 16" width="8" height="16" aria-hidden="true">{[3, 8, 13].flatMap((y) => [2, 6].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.2" />))}</svg>;

export function useDragRows<L extends HTMLElement>(order: string[], onOrder: (next: string[], key: string) => void) {
  const box = useRef<L>(null), was = useRef<Map<string, number> | null>(null), refocus = useRef<string | null>(null), dragged = useRef(false);
  const [drag, setDrag] = useState<{ key: string; dy: number; from: number; to: number; h: number } | null>(null);
  const start = useRef<{ y: number; rows: { key: string; top: number; h: number }[] } | null>(null);
  const rowsNow = () => [...(box.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [])];
  const remember = () => { was.current = new Map(rowsNow().map((el) => [el.dataset.row!, el.getBoundingClientRect().top])); };

  const moveTo = (key: string, to: number) => {
    const next = order.filter((k) => k !== key);
    next.splice(to, 0, key);
    if (next.join("\n") === order.join("\n")) return;
    remember();
    onOrder(next, key);
  };
  // Each row glides from where it was to where it is now.
  useLayoutEffect(() => {
    const before = was.current;
    was.current = null;
    if (before && !matchMedia("(prefers-reduced-motion: reduce)").matches) for (const el of rowsNow()) {
      const from = before.get(el.dataset.row!), by = from == null ? 0 : from - el.getBoundingClientRect().top;
      if (Math.abs(by) > 0.5) el.animate([{ transform: `translateY(${by}px)` }, { transform: "none" }], { duration: 260, easing: "cubic-bezier(.2, .9, .25, 1)" });
    }
    // Moving an element drops its focus.
    if (refocus.current) { const k = refocus.current; refocus.current = null; rowsNow().find((el) => el.dataset.row === k)?.querySelector<HTMLElement>("[data-handle]")?.focus({ preventScroll: true }); }
  });

  const down = (e: PointerEvent<HTMLElement>, key: string) => {
    if (e.button !== 0) return;
    dragged.current = false;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* already let go */ }
    const rows = rowsNow().map((el) => { const r = el.getBoundingClientRect(); return { key: el.dataset.row!, top: r.top, h: r.height }; }), from = order.indexOf(key);
    start.current = { y: e.clientY, rows };
    // What the others move by: the row and the gap beside it.
    setDrag({ key, dy: 0, from, to: from, h: (rows[from]?.h ?? 0) + (rows.length > 1 ? rows[1].top - rows[0].top - rows[0].h : 0) });
  };
  const move = (e: PointerEvent) => {
    const s = start.current;
    if (!s || !drag) return;
    const me = s.rows[drag.from], last = s.rows[s.rows.length - 1];
    if (!me || (!dragged.current && Math.abs(e.clientY - s.y) < 5)) return;
    dragged.current = true;
    const dy = Math.max(s.rows[0].top - me.top - 8, Math.min(last.top + last.h - me.h - me.top + 8, e.clientY - s.y));
    // Past the middle of a row, it makes way.
    let to = drag.from;
    s.rows.forEach((r, i) => { const mid = r.top + r.h / 2; if (i < drag.from && me.top + dy < mid) to = Math.min(to, i); if (i > drag.from && me.top + me.h + dy > mid) to = Math.max(to, i); });
    setDrag({ ...drag, dy, to });
  };
  const drop = (keep: boolean) => {
    const d = drag;
    start.current = null;
    if (!d) return;
    if (keep && dragged.current && d.to !== d.from) moveTo(d.key, d.to);
    else if (dragged.current) remember();
    setDrag(null);
  };
  /** Moves it and keeps the focus on its handle. */
  const step = (key: string, to: number) => {
    if (to < 0 || to >= order.length) return;
    refocus.current = key;
    moveTo(key, to);
  };
  return {
    box, step, dragging: Boolean(drag && dragged.current),
    lifted: (key: string) => drag?.key === key && dragged.current,
    /** The row's transform while something is dragged past it. */
    shift: (i: number) => (!drag ? undefined : i === drag.from ? `translateY(${drag.dy}px)` : i > drag.from && i <= drag.to ? `translateY(${-drag.h}px)` : i < drag.from && i >= drag.to ? `translateY(${drag.h}px)` : undefined),
    /** Spread on the handle's button. `onTap`: a press that wasn't a drag. */
    handle: (key: string, onTap?: () => void) => ({
      "data-handle": "", onPointerDown: (e: PointerEvent<HTMLElement>) => down(e, key), onPointerMove: move, onPointerUp: () => drop(true), onPointerCancel: () => drop(false),
      onClick: () => { if (dragged.current) dragged.current = false; else onTap?.(); },
      onKeyDown: (e: KeyboardEvent) => { const by = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0; if (by) { e.preventDefault(); step(key, order.indexOf(key) + by); } },
    }),
  };
}
