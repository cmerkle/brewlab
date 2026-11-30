// Crop a profile picture: drag to move it, pinch / slider / wheel / +− to zoom, inside a round
// frame. The result is a 256 px square JPEG made in the browser (the server only checks it).
import { useEffect, useRef, useState } from "react";
import { FullScreen, ErrorBox } from "./ui";

const OUT = 256;
const MAX_ZOOM = 4;

interface View { x: number; y: number; z: number }

export function AvatarCrop({ file, onCancel, onSave }: { file: File; onCancel: () => void; onSave: (jpeg: Blob) => Promise<void> }) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(280); // the frame's side in CSS px
  // x, y: the image's top-left inside the frame; z: zoom over "just covers the frame".
  const [view, setView] = useState<View>({ x: 0, y: 0, z: 1 });

  // Load the picture (the browser applies its EXIF rotation, for display and for drawing).
  useEffect(() => {
    const url = URL.createObjectURL(file);
    const i = new Image();
    i.onload = () => setImg(i);
    i.onerror = () => setError("That picture couldn't be read. Try a JPEG or PNG.");
    i.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);

  // The frame fits the screen; keep the view valid when it changes size.
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [img]);

  const base = img ? size / Math.min(img.naturalWidth, img.naturalHeight) : 1;
  /** Keep the frame covered: the image can't be dragged or zoomed out past an edge. */
  const clamp = (v: View): View => {
    if (!img) return v;
    const z = Math.min(MAX_ZOOM, Math.max(1, v.z));
    const w = img.naturalWidth * base * z, h = img.naturalHeight * base * z;
    return { z, x: Math.min(0, Math.max(size - w, v.x)), y: Math.min(0, Math.max(size - h, v.y)) };
  };
  // Start centred.
  useEffect(() => {
    if (!img) return;
    const w = img.naturalWidth * base, h = img.naturalHeight * base;
    setView({ z: 1, x: (size - w) / 2, y: (size - h) / 2 });
  }, [img]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setView((v) => clamp(v)); }, [size]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Zoom to z keeping the point (px, py) in the frame where it is. */
  const zoomAt = (z: number, px = size / 2, py = size / 2) =>
    setView((v) => {
      const nz = Math.min(MAX_ZOOM, Math.max(1, z));
      const k = nz / v.z;
      return clamp({ z: nz, x: px - (px - v.x) * k, y: py - (py - v.y) * k });
    });

  // Pointers: one drags, two pinch.
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; z: number } | null>(null);
  const local = (e: React.PointerEvent) => {
    const r = frame.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const onDown = (e: React.PointerEvent) => {
    frame.current?.setPointerCapture(e.pointerId);
    pts.current.set(e.pointerId, local(e));
    if (pts.current.size === 2) {
      const [a, b] = [...pts.current.values()];
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), z: view.z };
    }
  };
  const onMove = (e: React.PointerEvent) => {
    const prev = pts.current.get(e.pointerId);
    if (!prev) return;
    const now = local(e);
    pts.current.set(e.pointerId, now);
    if (pts.current.size === 2 && pinch.current) {
      const [a, b] = [...pts.current.values()];
      zoomAt(pinch.current.z * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.current.d), (a.x + b.x) / 2, (a.y + b.y) / 2);
    } else if (pts.current.size === 1) {
      setView((v) => clamp({ ...v, x: v.x + now.x - prev.x, y: v.y + now.y - prev.y }));
    }
  };
  const onUp = (e: React.PointerEvent) => {
    pts.current.delete(e.pointerId);
    if (pts.current.size < 2) pinch.current = null;
  };
  const onWheel = (e: React.WheelEvent) => {
    const r = frame.current!.getBoundingClientRect();
    zoomAt(view.z * Math.exp(-e.deltaY / 400), e.clientX - r.left, e.clientY - r.top);
  };
  const onKey = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 40 : 10;
    const moves: Record<string, [number, number]> = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (moves[e.key]) {
      e.preventDefault();
      setView((v) => clamp({ ...v, x: v.x + moves[e.key][0], y: v.y + moves[e.key][1] }));
    } else if (e.key === "+" || e.key === "=") { e.preventDefault(); zoomAt(view.z * 1.15); }
    else if (e.key === "-") { e.preventDefault(); zoomAt(view.z / 1.15); }
  };

  const save = async () => {
    if (!img) return;
    setSaving(true);
    setError(null);
    try {
      const s = base * view.z; // CSS px per image px
      const c = document.createElement("canvas");
      c.width = c.height = OUT;
      c.getContext("2d")!.drawImage(img, -view.x / s, -view.y / s, size / s, size / s, 0, 0, OUT, OUT);
      const blob = await new Promise<Blob>((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error("That picture couldn't be saved."))), "image/jpeg", 0.88));
      await onSave(blob);
    } catch (e: any) {
      setError(e?.message ?? "That picture couldn't be saved.");
      setSaving(false);
    }
  };

  return (
    <FullScreen title="Your picture" onClose={onCancel}
      footer={<div className="row"><button onClick={onCancel}>Cancel</button><button className="primary grow" onClick={save} disabled={!img || saving} data-testid="crop-save">{saving ? "Saving…" : "Save picture"}</button></div>}>
      <div className="stack crop" data-testid="avatar-crop">
        <p className="muted small">Drag to move it; pinch, scroll or use the slider to zoom.</p>
        <div ref={frame} className="crop-frame" tabIndex={0} role="application" aria-label="Picture crop: arrow keys move it, plus and minus zoom"
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onWheel={onWheel} onKeyDown={onKey}>
          {img && (
            <img src={img.src} alt="" draggable={false} className="crop-img"
              style={{ width: img.naturalWidth * base * view.z, height: img.naturalHeight * base * view.z, transform: `translate(${view.x}px, ${view.y}px)` }} />
          )}
          <div className="crop-mask" aria-hidden="true" />
        </div>
        <label className="crop-zoom">
          <span className="small muted">Zoom</span>
          <input type="range" min={1} max={MAX_ZOOM} step={0.01} value={view.z} onChange={(e) => zoomAt(Number(e.target.value))} aria-label="Zoom" data-testid="crop-zoom" />
        </label>
        <ErrorBox error={error} />
      </div>
    </FullScreen>
  );
}
