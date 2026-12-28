// The photo of a grinder, brewer or filter: its field in the editor. The cards show it in GearCard.tsx's FoldCard.
import { api } from "../api";
import { useDemo } from "../ui";
import { Photo } from "./BrewPhotos";
import { ImagePicker } from "./ImagePicker";

export function GearPhotoField({ id, name, photo, onChange, disabled, onProcessing }: {
  id: string; name: string; photo: string | null; onChange: (photo: string | null) => void; disabled: boolean; onProcessing: (busy: boolean) => void;
}) {
  const demo = useDemo();
  if (photo) return (
    <div className="photo-row" data-testid={`${id}-row`}>
      <Photo className="bag-photo" src={photo} alt={`Photo of ${name}`} />
      <button type="button" className="link danger" onClick={() => onChange(null)}>Remove photo</button>
    </div>
  );
  return demo ? null : <ImagePicker id={id} label="Photo" disabled={disabled} onProcessing={onProcessing} onImage={async (file) => {
    const form = new FormData();
    form.append("photo", file);
    onChange((await api.post<{ photo: string }>("/api/gear-photos", form)).photo);
  }} />;
}
