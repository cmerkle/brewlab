// The photo of a grinder, brewer or filter: its field in the editor. The cards show it in GearCard.tsx's FoldCard.
import { useEffect, useState } from "react";
import { useDemo } from "../ui";
import { RemovablePhoto } from "./BrewPhotos";
import { ImagePicker } from "./ImagePicker";
import { uploadPhoto } from "./PagePhotos";

export function GearPhotoField({ id, name, photo, link = "", onChange, disabled, onProcessing }: {
  /** The item's own product link, to look for a photo on. */ link?: string; id: string; name: string; photo: string | null; onChange: (photo: string | null) => void; disabled: boolean; onProcessing: (busy: boolean) => void;
}) {
  const demo = useDemo();
  // A photo just added is shown from this device: it's there at once, with nothing to download back.
  const [local, setLocal] = useState<{ photo: string; url: string } | null>(null);
  useEffect(() => () => { if (local) URL.revokeObjectURL(local.url); }, [local]);
  if (photo) return (
    <div className="photo-card" data-testid={`${id}-row`}><RemovablePhoto className="bag-photo" src={local?.photo === photo ? local.url : photo} alt={`Photo of ${name}`} onRemove={() => onChange(null)} /></div>
  );
  return demo ? null : <ImagePicker id={id} label="Photo" link={link} disabled={disabled} onProcessing={onProcessing} onImage={async (file) => {
    const added = await uploadPhoto(file, "gear");
    setLocal({ photo: added, url: URL.createObjectURL(file) });
    onChange(added);
  }} />;
}
