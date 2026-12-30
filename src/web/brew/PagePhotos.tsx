// Photos found on a product page: the row of choices shared by "From a link" in the editors and the assistant's cards.
// The server reads the page and its pictures (page-photos.ts); the picked one is resized here and uploaded like any other photo.
import { useState } from "react";
import { api } from "../api";
import { toJpeg } from "./ImagePicker";

/** `price`: what the page asks, in your currency, with the `notes` a draft that takes it carries. */
export type PagePhotoList = { site: string; photos: string[]; price?: number | null; notes?: string[] };
export const findPagePhotos = (url: string) => api.post<PagePhotoList>("/api/import/page-photos", { url });
const srcOf = (token: string) => `/api/import/page-photos/${token}`;

/** The picked picture as a file ready to upload. */
export async function pagePhotoFile(token: string): Promise<File> {
  const res = await fetch(srcOf(token), { credentials: "same-origin" });
  if (!res.ok) throw new Error("That photo couldn't be loaded. Pick another one.");
  return toJpeg(await res.blob(), "product.jpg");
}

/** Uploads a photo for a kind of item and gives its address. */
export async function uploadPhoto(file: File, kind: "bag" | "gear" | "brew"): Promise<string> {
  const form = new FormData();
  form.append("photo", file);
  return (await api.post<{ photo: string }>(kind === "bag" ? "/api/import/photo?read=0" : kind === "brew" ? "/api/brew-photos" : "/api/gear-photos", form)).photo;
}

/** The pictures as tappable tiles; one that can't be loaded isn't offered (`onNone`: none could be). */
export function PagePhotoChoices({ photos, picked, onPick, disabled, onNone }: { photos: string[]; picked?: string | null; onPick: (token: string) => void; disabled?: boolean; onNone?: () => void }) {
  const [gone, setGone] = useState<string[]>([]);
  const shown = photos.filter((p) => !gone.includes(p));
  const fail = (token: string) => {
    const now = [...gone, token], left = photos.filter((p) => !now.includes(p));
    setGone(now);
    if (!left.length) onNone?.();
    else if (picked === token) onPick(left[0]);
  };
  return <div className="page-photos" role="group" aria-label="Photos on that page" data-testid="page-photos">
    {shown.map((p, i) => <button key={p} type="button" className="page-photo" aria-pressed={picked === undefined ? undefined : picked === p} aria-label={`Photo ${i + 1}`} disabled={disabled} onClick={() => onPick(p)}>
      <img src={srcOf(p)} alt="" onError={() => fail(p)} />
    </button>)}
  </div>;
}
