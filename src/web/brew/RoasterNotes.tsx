import { ROASTER_NOTE_INTENSITY as prominence, ROASTER_NOTE_SCALE, roasterNotes, roasterNoteSummary, type RoasterNoteScore } from "../../shared/roaster-notes";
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
        <ScaleRow key={note} label={labelOf(note)} low={ROASTER_NOTE_SCALE.low} high={ROASTER_NOTE_SCALE.high} value={picked.get(note)}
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
          <ScaleReading key={note} label={labelOf(note)} low={ROASTER_NOTE_SCALE.low} high={ROASTER_NOTE_SCALE.high} value={score}
            reading={`${score} of 5, ${prominence[score - 1]}`} />
        ))}
      </ul>
    </div>
  );
}

/** The coffee page's "Notes you found": the roaster's notes as you tasted them over this coffee's cups. */
export function RoasterNotesFound({ cups, notes }: { cups: readonly { id?: number; brewedAt: string; roasterNoteScores?: RoasterNoteScore[] }[]; notes?: string[] | null }) {
  const rows = roasterNoteSummary(cups, notes ?? []);
  if (!rows.length) return null;
  return (
    <section className="card stack tight" data-testid="coffee-notes-found">
      <h3>Notes you found</h3>
      <p className="muted small">The roaster’s tasting notes, averaged over the cups where you scored them.</p>
      <ul className="slider-dots" aria-label="Roaster’s tasting notes, averaged">
        {rows.map(({ note, mean, n, latest }) => {
          const stop = Math.min(5, Math.max(1, Math.round(mean)));
          return <ScaleReading key={note} label={`${labelOf(note)} · ${(Math.round(mean * 10) / 10).toFixed(1)} · ${n} ${n === 1 ? "cup" : "cups"}`} low={ROASTER_NOTE_SCALE.low} high={ROASTER_NOTE_SCALE.high} value={stop}
            reading={`averages ${Math.round(mean * 10) / 10} of 5, ${prominence[stop - 1]}, over ${n} ${n === 1 ? "cup" : "cups"}; latest ${latest} of 5`} />;
        })}
      </ul>
    </section>
  );
}
