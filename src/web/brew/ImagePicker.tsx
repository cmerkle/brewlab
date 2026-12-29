import { useEffect, useRef, useState } from "react";
import { PagePhotoChoices, findPagePhotos, pagePhotoFile } from "./PagePhotos";

/**
 * Any image the browser can show → a JPEG (longest side ≤ 2048 px). Handles iPhone HEIC photos,
 * large screenshots and pasted PNGs, and keeps uploads small.
 */
export async function toJpeg(blob: Blob, name = "photo.jpg", longest = 2048): Promise<File> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("decode"));
      i.src = url;
    });
    const scale = Math.min(1, longest / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * scale);
    c.height = Math.round(img.naturalHeight * scale);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    const out = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.88));
    if (!out) throw new Error("encode");
    return new File([out], name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    if (blob.type === "image/jpeg" || blob.type === "image/png") return new File([blob], name, { type: blob.type });
    throw new Error("That image format can't be read here — try a JPEG or PNG, or take a photo.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Take a photo, choose one (Photos / Files), paste from the clipboard, or drop a file (desktop). `link`: also from a
 * product page, starting with the item's own link when it has one ("" = none yet).
 */
export function ImagePicker({ id, label, onImage, disabled, onProcessing, link }: {
  link?: string;
  id: string; label: string; onImage: (f: File) => void | Promise<void>; disabled?: boolean; onProcessing?: (busy: boolean) => void;
}) {
  const camera = useRef<HTMLInputElement>(null);
  const choose = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const processing = useRef(false);
  const [linking, setLinking] = useState(false);
  const [typed, setTyped] = useState<string | null>(null);
  // Each for the link it was asked for: with another one in the box it's no longer shown.
  const [foundAt, setFound] = useState<{ at: string; photos: string[] } | null>(null);
  const [lookingAt, setLooking] = useState<string | null>(null);
  const [taking, setTaking] = useState(false);
  const url = typed ?? link ?? "", at = url.trim(), now = useRef(at);
  now.current = at;
  const found = foundAt?.at === at ? foundAt.photos : null, looking = lookingAt === at && at !== "";
  const look = async () => {
    if (looking || !at) return;
    setLooking(at); setMsg(null); setFound(null);
    try { const { photos } = await findPagePhotos(at); if (now.current === at) setFound({ at, photos }); }
    catch (e) { if (now.current === at) setMsg(e instanceof Error ? e.message : "Couldn't read that page."); }
    finally { setLooking((x) => (x === at ? null : x)); }
  };
  const takeFrom = async (token: string) => {
    setTaking(true);
    try { const file = await pagePhotoFile(token); await take(file, "product.jpg"); }
    catch (e) { setMsg(e instanceof Error ? e.message : "Couldn't load that photo."); }
    finally { setTaking(false); }
  };
  const take = async (blob: Blob | null | undefined, name?: string) => {
    if (!blob || disabled || processing.current) return;
    processing.current = true;
    onProcessing?.(true);
    setMsg(null);
    try {
      await onImage(await toJpeg(blob, name));
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Couldn't open the photo.");
    } finally {
      processing.current = false;
      onProcessing?.(false);
    }
  };
  // ⌘V / Ctrl+V anywhere in the form (not while typing in a field).
  useEffect(() => {
    if (disabled) return;
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith("image/"));
      if (file) {
        e.preventDefault();
        take(file, "pasted.png");
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  });
  const paste = async () => {
    setMsg(null);
    try {
      const items = await (navigator.clipboard as any).read();
      for (const it of items) {
        const type = it.types.find((t: string) => t.startsWith("image/"));
        if (type) return take(await it.getType(type), "pasted.png");
      }
      setMsg("There's no image on the clipboard — copy a photo first.");
    } catch {
      setMsg("Couldn't read the clipboard here. Copy the image, then press ⌘V / Ctrl+V — or use Choose.");
    }
  };
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (f) take(f, f.name);
  };
  return (
    <div className={`field image-picker ${over ? "drop-over" : ""}`} data-testid={`${id}-picker`}
      onDragOver={(e) => { if (!disabled) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); if (!disabled) take([...e.dataTransfer.files].find((f) => f.type.startsWith("image/")), "dropped.jpg"); }}>
      <label htmlFor={`${id}-choose`}>{label}</label>
      <div className="picker-buttons">
        <button type="button" onClick={() => camera.current?.click()} disabled={disabled}>Take photo</button>
        <button type="button" onClick={() => choose.current?.click()} disabled={disabled}>Choose photo or file</button>
        <button type="button" onClick={paste} disabled={disabled}>Paste image</button>
        {link != null && <button type="button" aria-expanded={linking} onClick={() => setLinking(!linking)} disabled={disabled} data-testid={`${id}-from-link`}>From a link</button>}
      </div>
      {link != null && linking && <div className="picker-link">
        <div className="row import-link-row">
          <input id={`${id}-link`} type="url" inputMode="url" aria-label="Product link" placeholder="https://…" value={url} disabled={disabled || taking} onChange={(e) => { setTyped(e.target.value); setMsg(null); }}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void look(); } }} />
          <button type="button" onClick={() => void look()} disabled={disabled || looking || taking || !at} data-testid={`${id}-find`}>{looking ? "Finding…" : "Find"}</button>
        </div>
        {found && <PagePhotoChoices photos={found} disabled={disabled || taking} onPick={(t) => void takeFrom(t)} onNone={() => { setFound(null); setMsg("The photos on that page couldn't be loaded."); }} />}
      </div>}
      <input ref={camera} id={`${id}-camera`} type="file" accept="image/*" capture="environment" hidden onChange={pick} aria-label="Take a photo" />
      <input ref={choose} id={`${id}-choose`} type="file" accept="image/*" hidden onChange={pick} aria-label="Choose a photo or file" />
      <span className="hint mouse-only">Or drop an image here, or paste it with ⌘V / Ctrl+V.</span>
      {msg && <p className="error small" role="status">{msg}</p>}
    </div>
  );
}
