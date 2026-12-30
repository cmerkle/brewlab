// Photos in the assistant's chat: what the person sends (made small enough to send, with a tiny preview that's kept with the
// conversation) and the brew photos a reply looked at. A tap opens one large.
import { useState } from "react";
import { opId } from "../api";
import { LargePhoto, Photo } from "./BrewPhotos";
import { toJpeg } from "./ImagePicker";

const read = (blob: Blob) => new Promise<string>((ok, fail) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => fail(new Error("That photo couldn't be read.")); r.readAsDataURL(blob); });

/** A chosen photo, ready to send: large enough for the small print on a bag or a screenshot. */
export async function readChatPhoto(file: File): Promise<{ id: string; thumb: string; data: string }> {
  const [full, small] = await Promise.all([toJpeg(file, file.name, 1600), toJpeg(file, file.name, 200)]);
  const data = (await read(full)).split(",")[1];
  if (data.length > 4_000_000) throw new Error("That photo is too large. Try a smaller one.");
  return { id: opId(), thumb: await read(small), data };
}
/** A sent photo as a file, to upload as an item's own. */
export const sentPhotoFile = (base64: string) => new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], "photo.jpg", { type: "image/jpeg" });

export function ChatPhotos({ photos, label, testId = "assistant-photos" }: { photos: { key: string; thumb: string; full: string; caption?: string }[]; label: string; testId?: string }) {
  const [open, setOpen] = useState<number | null>(null);
  const shown = open != null ? photos[open] : null;
  return <>
    <ul className="plain chat-photos" aria-label={label} data-testid={testId}>
      {photos.map((p, i) => <li key={p.key}><button type="button" className="photo-thumb-btn" aria-label={`Open photo ${i + 1}${p.caption ? `, ${p.caption}` : ""}`} onClick={() => setOpen(i)}><Photo src={p.thumb} alt="" /></button>
        {p.caption && photos.length > 1 && <span className="muted small">{p.caption}</span>}</li>)}
    </ul>
    {shown && <LargePhoto title={shown.caption ?? "Photo"} src={shown.full} alt={shown.caption ? `Brew photo, ${shown.caption}` : "Photo"} testId="chat-photo-large" onClose={() => setOpen(null)} />}
  </>;
}
