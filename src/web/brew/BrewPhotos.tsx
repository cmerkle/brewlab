import { useState, type ImgHTMLAttributes } from "react";
import { MAX_BREW_PHOTOS } from "../../shared/brew-photos";
import { api } from "../api";
import { FullScreen, useDemo } from "../ui";
import { ImagePicker } from "./ImagePicker";

export function Photo({ fallback = true, ...props }: ImgHTMLAttributes<HTMLImageElement> & { src: string; fallback?: boolean }) {
  return <PhotoImage key={props.src} {...props} fallback={fallback} />;
}

function PhotoImage({ fallback, onError, ...props }: ImgHTMLAttributes<HTMLImageElement> & { fallback: boolean }) {
  const [missing, setMissing] = useState(false);
  if (missing) return fallback ? <span className="photo-unavailable small muted">Photo unavailable</span> : null;
  return <img {...props} onError={(e) => { setMissing(true); onError?.(e); }} />;
}

/** A photo opened large, over the page. */
export function LargePhoto({ title, src, alt, testId, onClose }: { title: string; src: string; alt: string; testId: string; onClose: () => void }) {
  return <FullScreen title={title} onClose={onClose}><Photo className="photo-large" src={src} alt={alt} data-testid={testId} /></FullScreen>;
}

/** A photo in an editor, with the × that takes it off in its corner. */
export function RemovablePhoto({ src, alt, className, label = "Remove photo", onRemove, disabled }: { src: string; alt: string; className?: string; label?: string; onRemove: () => void; disabled?: boolean }) {
  // Until it's loaded the box keeps its place, so the × has something to sit on.
  const [ready, setReady] = useState<string | null>(null);
  const done = () => setReady(src);
  return <div className={`photo-box ${ready === src ? "" : "loading"}`}>
    <Photo className={className} src={src} alt={alt} onLoad={done} onError={done} />
    <button type="button" className="photo-x" aria-label={label} onClick={onRemove} disabled={disabled}><span aria-hidden="true">×</span></button>
  </div>;
}

export function BrewPhotoFields({ id, photos, onChange, onProcessing, disabled }: {
  id: string; photos: string[]; onChange: (photos: string[]) => void;
  onProcessing: (busy: boolean) => void; disabled: boolean;
}) {
  const demo = useDemo();
  if (demo) return null;
  return (
    <section className="group stack" aria-label="Brew photos">
      {photos.length > 0 && <ul className="plain brew-photos" data-testid="brew-photo-fields">
        {photos.map((photo, i) => <li key={photo}>
          <RemovablePhoto src={photo} alt={`Brew photo ${i + 1}`} label={`Remove photo ${i + 1}`} onRemove={() => onChange(photos.filter((p) => p !== photo))} disabled={disabled} />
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
  const [unavailable, setUnavailable] = useState<string[]>([]);
  if (!photos?.length) return null;
  const photo = open != null ? photos[open] : null;
  return (
    <section className="card stack" aria-label="Brew photos" data-testid="brew-photos">
      <h3 className="eyebrow">Photos</h3>
      <ul className="plain brew-photos">
        {photos.map((src, i) => <li key={src}>
          {unavailable.includes(src) ? <span className="photo-unavailable small muted">Photo unavailable</span>
            : <button type="button" className="photo-thumb-btn" aria-label={`Open brew photo ${i + 1}`} onClick={() => setOpen(i)}>
              <Photo src={src} alt="" loading="lazy" onError={() => setUnavailable((previous) => [...previous, src])} />
            </button>}
        </li>)}
      </ul>
      {photo && <LargePhoto title={photos.length === 1 ? "Brew photo" : `Photo ${open! + 1} of ${photos.length}`} src={photo} alt={`Brew photo ${open! + 1}`} testId="brew-photo-large" onClose={() => setOpen(null)} />}
    </section>
  );
}
