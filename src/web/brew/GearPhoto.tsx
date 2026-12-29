// The photo of a grinder, brewer or filter: its field in the editor. The cards show it in GearCard.tsx's FoldCard.
import { useEffect, useState } from "react";
import { api } from "../api";
import { useDemo } from "../ui";
import { RemovablePhoto } from "./BrewPhotos";
import { ImagePicker } from "./ImagePicker";

export function GearPhotoField({ id, name, photo, onChange, disabled, onProcessing }: {
  id: string; name: string; photo: string | null; onChange: (photo: string | null) => void; disabled: boolean; onProcessing: (busy: boolean) => void;
}) {
  const demo = useDemo();
  // A photo just added is shown from this device: it's there at once, with nothing to download back.
  const [local, setLocal] = useState<{ photo: string; url: string } | null>(null);
  useEffect(() => () => { if (local) URL.revokeObjectURL(local.url); }, [local]);
  if (photo) return (
    <div className="photo-card" data-testid={`${id}-row`}><RemovablePhoto className="bag-photo" src={local?.photo === photo ? local.url : photo} alt={`Photo of ${name}`} onRemove={() => onChange(null)} /></div>
  );
  return demo ? null : <ImagePicker id={id} label="Photo" disabled={disabled} onProcessing={onProcessing} onImage={async (file) => {
    const form = new FormData();
    form.append("photo", file);
    const added = (await api.post<{ photo: string }>("/api/gear-photos", form)).photo;
    setLocal({ photo: added, url: URL.createObjectURL(file) });
    onChange(added);
  }} />;
}
