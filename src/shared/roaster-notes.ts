export type RoasterNoteScore = { note: string; score: number };

export const ROASTER_NOTE_INTENSITY = ["Not detected", "Faint", "Moderate", "Clear", "Dominant"] as const;

/** The combined scale used in Insights, independent of any individual coffee's labels. */
export const ROASTER_NOTE_SCALE = {
  id: "roaster-notes", label: "Roaster notes tasted", low: ROASTER_NOTE_INTENSITY[0], high: ROASTER_NOTE_INTENSITY[4],
} as const;

/** Bag labels use the same normalization as tasting tags. */
export function roasterNotes(notes: string[]): string[] {
  return [...new Set(notes.map((note) => note.trim().toLowerCase()).filter((note) => note && note.length <= 60))].slice(0, 40);
}

export function roasterNoteAverage(scores: readonly RoasterNoteScore[] = []): number | null {
  return scores.length ? scores.reduce((sum, { score }) => sum + score, 0) / scores.length : null;
}
