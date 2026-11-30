// Brew improvement suggestions: what to change next time, from how a brew tasted and went.
// The words and the rules of thumb are data (catalog/brew-vocab.json); this turns a brew's tags and
// ratings into at most a couple of concrete changes. The AI path (server, llm.ts) returns the same
// `Advice` shape, so the app shows and applies both the same way.
import { shiftGrind, type GrinderLike, type Method } from "./grind.js";

export const LEANS = ["under", "over", "slow", "fast", "uneven", "weak", "strong"] as const;
export type Lean = (typeof LEANS)[number];

export type LeanChange =
  | { kind: "grind"; percent: number }
  | { kind: "temp"; deltaC: number }
  | { kind: "dose"; percent: number }
  | { kind: "technique"; text: string };

export interface BrewWord { label: string; leans?: Lean[]; aliases?: string[]; good?: boolean; tip?: string }
export interface BrewVocab {
  version: number;
  leans: Record<Lean, { label: string; why: string; changes: LeanChange[] }>;
  taste: BrewWord[];
  process: BrewWord[];
  limits: { tempMinC: number; tempMaxC: number; maxChanges: number };
}

/** One change to make next time. Numbers are the brew's own units: grind dial, °C, grams. */
export interface AdviceChange {
  kind: "grind" | "temp" | "dose" | "water" | "technique";
  from: number | null;
  to: number | null;
  /** The grinder a grind change is for (its dial). */
  grinderId?: string | null;
  /** What to do, in words (always set; the app shows numbers itself when there are some). */
  text: string;
  why: string;
}
export interface Advice {
  basis: "rules" | "ai";
  /** A lean id, "good" (nothing to change) or "unclear" (nothing points one way). */
  diagnosis: string;
  headline: string;
  changes: AdviceChange[];
  note?: string | null;
}

/** Brew improvement suggestions (per person; Settings → Discover & AI). */
export interface BrewAdviceSettings {
  enabled: boolean;
  /** "off": only when the brew was rated below `belowRating` or a tag points to a problem. */
  when: "off" | "always";
  belowRating: number;
  /** Use the AI provider when there is one (else the rules of thumb). */
  useAi: boolean;
}
export const DEFAULT_BREW_ADVICE: BrewAdviceSettings = { enabled: false, when: "off", belowRating: 4, useAi: true };

/** What a suggestion is made from. Tags come from everyone who drank it (taste) and the brewer (process). */
export interface AdviceInput {
  ratings: number[];
  tasteTags: string[];
  processTags: string[];
  doseG: number | null;
  waterG: number | null;
  tempC: number | null;
  grindSetting: number | null;
  method: Method | null;
  grinder: GrinderLike | null;
}

const norm = (s: string) => s.trim().toLowerCase();
/** The vocab word a tag is (by label or alias), if any. */
export function findWord(words: BrewWord[], tag: string): BrewWord | null {
  const t = norm(tag);
  return words.find((w) => norm(w.label) === t || (w.aliases ?? []).some((a) => norm(a) === t)) ?? null;
}

/** Which causes the tags point to, with the words behind each (most mentioned first). */
export function leansOf(input: Pick<AdviceInput, "tasteTags" | "processTags">, vocab: BrewVocab): { lean: Lean; words: string[] }[] {
  const m = new Map<Lean, string[]>();
  const add = (tags: string[], words: BrewWord[]) => {
    for (const tag of tags) {
      const w = findWord(words, tag);
      for (const l of w?.leans ?? []) m.set(l, [...(m.get(l) ?? []), w!.label]);
    }
  };
  add(input.tasteTags, vocab.taste);
  add(input.processTags, vocab.process);
  // Sour and bitter together is the classic sign of uneven extraction (channeling): some of the
  // coffee over-, some under-extracted. Fix the evenness before moving the grind either way.
  if (m.has("under") && m.has("over")) {
    m.set("uneven", [...(m.get("uneven") ?? []), ...m.get("under")!, ...m.get("over")!]);
    m.delete("under");
    m.delete("over");
  }
  // Flow first (it explains the taste), then evenness, then extraction, then strength.
  const order: Lean[] = ["slow", "fast", "uneven", "over", "under", "weak", "strong"];
  return [...m.entries()]
    .map(([lean, words]) => ({ lean, words: [...new Set(words)] }))
    .sort((a, b) => b.words.length - a.words.length || order.indexOf(a.lean) - order.indexOf(b.lean));
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** Whether a brew needs a suggestion under "only when something's off". */
export function somethingOff(input: AdviceInput, vocab: BrewVocab, s: Pick<BrewAdviceSettings, "belowRating">): boolean {
  const r = avg(input.ratings);
  return (r != null && r < s.belowRating) || leansOf(input, vocab).length > 0;
}

const list = (ws: string[]) => (ws.length <= 1 ? ws.join("") : `${ws.slice(0, -1).join(", ")} and ${ws.at(-1)}`);
const round1 = (n: number) => Math.round(n * 10) / 10;

/** The rules-of-thumb suggestion (no AI). */
export function adviseFromRules(input: AdviceInput, vocab: BrewVocab, belowRating = DEFAULT_BREW_ADVICE.belowRating): Advice {
  const leans = leansOf(input, vocab);
  const r = avg(input.ratings);
  if (!leans.length) {
    const good = [...input.tasteTags.map((t) => findWord(vocab.taste, t)), ...input.processTags.map((t) => findWord(vocab.process, t))].some((w) => w?.good);
    if ((r != null && r >= belowRating) || good)
      return { basis: "rules", diagnosis: "good", headline: "Nothing to change", changes: [], note: "Nothing in this brew points to a problem: brew it the same way next time." };
    return {
      basis: "rules", diagnosis: "unclear", headline: "Not sure what to change", changes: [],
      note: "Nothing in the tags points one way. Add how it tasted and how it went (sour, bitter, fast drawdown…) and the suggestion can say what to change.",
    };
  }
  const max = vocab.limits.maxChanges;
  const changes: AdviceChange[] = [];
  const taken = new Set<string>();
  for (const { lean, words } of leans) {
    const def = vocab.leans[lean];
    const why = `${list(words).replace(/^./, (c) => c.toUpperCase())} ${def.why}.`;
    for (const c of def.changes) {
      if (changes.length >= max || taken.has(c.kind)) continue;
      const made = make(c, input, vocab, why);
      if (made) { changes.push(made); taken.add(c.kind); }
    }
    if (changes.length >= max) break;
  }
  // A word's own tip (grounds on the walls → swirl) when there's room and no technique yet.
  if (!taken.has("technique")) {
    const tip = input.processTags.map((t) => findWord(vocab.process, t)).find((w) => w?.tip);
    if (tip) changes.push({ kind: "technique", from: null, to: null, text: tip.tip!, why: `You noted ${tip.label}.` });
  }
  const top = vocab.leans[leans[0].lean];
  return { basis: "rules", diagnosis: leans[0].lean, headline: top.label, changes, note: null };
}

function make(c: LeanChange, b: AdviceInput, vocab: BrewVocab, why: string): AdviceChange | null {
  switch (c.kind) {
    case "grind": {
      const word = c.percent < 0 ? "finer" : "coarser";
      if (b.grinder && b.method && b.grindSetting != null) {
        // At least one step on the dial: a small percent of a narrow range can round to no change.
        let s = null as ReturnType<typeof shiftGrind>;
        for (let k = 1; !s && Math.abs(c.percent * k) <= 50; k++) s = shiftGrind(b.grinder, b.method, b.grindSetting, c.percent * k);
        if (s) return { kind: "grind", from: b.grindSetting, to: s.dial, grinderId: b.grinder.id, text: `Grind ${word}`, why };
        return null; // already at the end of the grinder's range
      }
      return { kind: "grind", from: null, to: null, grinderId: b.grinder?.id ?? null, text: `Grind a little ${word}`, why };
    }
    case "temp": {
      const word = c.deltaC > 0 ? "hotter" : "cooler";
      if (b.tempC == null) return { kind: "temp", from: null, to: null, text: `Use slightly ${word} water`, why };
      const to = Math.min(vocab.limits.tempMaxC, Math.max(vocab.limits.tempMinC, b.tempC + c.deltaC));
      return to === b.tempC ? null : { kind: "temp", from: b.tempC, to, text: `Use ${word} water`, why };
    }
    case "dose": {
      const word = c.percent > 0 ? "more" : "less";
      if (b.doseG == null) return { kind: "dose", from: null, to: null, text: `Use a little ${word} coffee`, why };
      const to = round1(b.doseG * (1 + c.percent / 100));
      return to === b.doseG ? null : { kind: "dose", from: b.doseG, to, text: `Use ${word} coffee (same water)`, why };
    }
    case "technique":
      return { kind: "technique", from: null, to: null, text: c.text, why };
  }
}
