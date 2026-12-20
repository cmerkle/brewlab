import { useState } from "react";
import { MAX_BREW_PHOTOS } from "../../shared/brew-photos";
import { api } from "../api";
import { FullScreen, useDemo } from "../ui";
import { ImagePicker } from "./ImagePicker";

export function BrewPhotoFields({ id, photos, onChange, onProcessing, disabled }: {
  id: string; photos: string[]; onChange: (photos: string[]) => void;
  onProcessing: (busy: boolean) => void; disabled: boolean;
}) {
  const demo = useDemo();
  if (demo) return null;
  return (
    <section className="group stack" aria-label="Brew photos">
      {photos.length > 0 && <ul className="plain brew-photos" data-testid="brew-photo-fields">
        {photos.map((photo, i) => <li key={photo} className="stack tight">
          <img src={photo} alt={`Brew photo ${i + 1}`} />
          <button type="button" className="link small" aria-label={`Remove photo ${i + 1}`} onClick={() => onChange(photos.filter((p) => p !== photo))} disabled={disabled}>Remove</button>
        </li>)}
      </ul>}
      {photos.length < MAX_BREW_PHOTOS && <ImagePicker id={id} label={photos.length ? "Add another photo" : "Add photos"}
        disabled={disabled} onProcessing={onProcessing} onImage={async (file) => {
          const body = new FormData();
          body.append("photo", file);
          const { photo } = await api.post<{ photo: string }>("/api/brew-photos", body);
          onChange([...photos, photo]);
        }} />}
    </section>
  );
}

export function BrewPhotos({ photos }: { photos: string[] | undefined }) {
  const [open, setOpen] = useState<number | null>(null);
  if (!photos?.length) return null;
  const photo = open != null ? photos[open] : null;
  return (
    <section className="card stack" aria-label="Brew photos" data-testid="brew-photos">
      <h3 className="eyebrow">Photos</h3>
      <ul className="plain brew-photos">
        {photos.map((src, i) => <li key={src}>
          <button type="button" className="photo-thumb-btn" aria-label={`Open brew photo ${i + 1}`} onClick={() => setOpen(i)}>
            <img src={src} alt="" loading="lazy" />
          </button>
        </li>)}
      </ul>
      {photo && <FullScreen title={photos.length === 1 ? "Brew photo" : `Photo ${open! + 1} of ${photos.length}`} onClose={() => setOpen(null)}>
        <img src={photo} className="photo-large" alt={`Brew photo ${open! + 1}`} data-testid="brew-photo-large" />
      </FullScreen>}
    </section>
  );
}
