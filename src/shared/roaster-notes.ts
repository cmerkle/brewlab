export type RoasterNoteScore = { note: string; score: number };

/** Bag labels use the same normalization as tasting tags. */
export function roasterNotes(notes: string[]): string[] {
  return [...new Set(notes.map((note) => note.trim().toLowerCase()).filter((note) => note && note.length <= 60))].slice(0, 40);
}

export function roasterNoteAverage(scores: readonly RoasterNoteScore[] = []): number | null {
  return scores.length ? scores.reduce((sum, { score }) => sum + score, 0) / scores.length : null;
}
