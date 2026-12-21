import { ROASTER_NOTE_INTENSITY as prominence, roasterNotes, type RoasterNoteScore } from "../../shared/roaster-notes";
import { ScaleReading, ScaleRow } from "./Advice";

const labelOf = (note: string) => note.charAt(0).toUpperCase() + note.slice(1);

export function RoasterNoteFields({ notes, scores, onChange }: {
  notes: string[]; scores: RoasterNoteScore[]; onChange: (scores: RoasterNoteScore[]) => void;
}) {
  const labels = roasterNotes(notes);
  if (!labels.length) return null;
  const picked = new Map(scores.map(({ note, score }) => [note, score]));
  const select = (note: string, score: number) => {
    if (picked.get(note) === score) picked.delete(note);
    else picked.set(note, score);
    onChange(labels.flatMap((label) => {
      const answer = picked.get(label);
      return answer == null ? [] : [{ note: label, score: answer }];
    }));
  };
  return (
    <div className="field slider-fields roaster-note-fields" data-testid="roaster-note-fields">
      <span className="label-row"><span>Roaster’s tasting notes</span><span className="muted small">optional</span></span>
      {labels.map((note) => (
        <ScaleRow key={note} label={labelOf(note)} low="None" high="Strong" value={picked.get(note)}
          word={(n) => `${n}/5 · ${prominence[n - 1]}`} onSelect={(score) => select(note, score)} />
      ))}
    </div>
  );
}

export function RoasterNoteResults({ scores }: { scores?: RoasterNoteScore[] }) {
  if (!scores?.length) return null;
  return (
    <div className="stack tight">
      <h4 className="eyebrow scale-group-title">Roaster’s tasting notes</h4>
      <ul className="slider-dots" aria-label="Roaster’s tasting notes" data-testid="roaster-note-results">
        {scores.map(({ note, score }) => (
          <ScaleReading key={note} label={labelOf(note)} low={prominence[0]} high={prominence[4]} value={score}
            reading={`${score} of 5, ${prominence[score - 1]}`} />
        ))}
      </ul>
    </div>
  );
}
