export type RoasterNoteScore = { note: string; score: number };

export const ROASTER_NOTE_INTENSITY = ["Not detected", "Faint", "Moderate", "Clear", "Dominant"] as const;

/** The combined scale used in Insights, independent of any individual coffee's labels. */
export const ROASTER_NOTE_SCALE = {
  // Short end words so the scale fits a narrow phone; the stops themselves are ROASTER_NOTE_INTENSITY.
  id: "roaster-notes", label: "Roaster notes tasted", low: "None", high: ROASTER_NOTE_INTENSITY[4],
} as const;

/** Bag labels use the same normalization as tasting tags. */
export function roasterNotes(notes: string[]): string[] {
  return [...new Set(notes.map((note) => note.trim().toLowerCase()).filter((note) => note && note.length <= 60))].slice(0, 40);
}

export function roasterNoteAverage(scores: readonly RoasterNoteScore[] = []): number | null {
  return scores.length ? scores.reduce((sum, { score }) => sum + score, 0) / scores.length : null;
}

/**
 * A coffee's roaster notes as tasted across its cups: per note, the mean score over the cups that scored it, how many did, and
 * the latest score. Ordered by the bag's notes (`order`), then the rest by name. Cups are averaged as given (a household brew's
 * drinkers already combined into the cup's `roasterNoteScores`).
 */
export function roasterNoteSummary(cups: readonly { id?: number; brewedAt: string; roasterNoteScores?: readonly RoasterNoteScore[] }[], order: readonly string[] = []):
  { note: string; mean: number; n: number; latest: number }[] {
  const by = new Map<string, { sum: number; n: number; latest: number; at: string; id: number }>();
  for (const cup of cups) for (const { note, score } of cup.roasterNoteScores ?? []) {
    if (!(score >= 1 && score <= 5)) continue;
    const key = note.trim().toLowerCase();
    const e = by.get(key) ?? { sum: 0, n: 0, latest: score, at: "", id: -Infinity };
    e.sum += score; e.n += 1;
    // Latest by time, then by id (the Brew Log's order), whatever order the cups come in.
    const id = cup.id ?? -Infinity;
    if (cup.brewedAt > e.at || (cup.brewedAt === e.at && id >= e.id)) { e.latest = score; e.at = cup.brewedAt; e.id = id; }
    by.set(key, e);
  }
  const rank = (note: string) => { const i = order.map((o) => o.trim().toLowerCase()).indexOf(note); return i < 0 ? Infinity : i; };
  return [...by].map(([note, e]) => ({ note, mean: e.sum / e.n, n: e.n, latest: e.latest }))
    .sort((a, b) => rank(a.note) - rank(b.note) || a.note.localeCompare(b.note));
}
