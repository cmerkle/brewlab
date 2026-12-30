// Puck prep: what's done to the coffee before the shot (WDT, distribute, tamp), and the tool used for each. The steps are data
// (catalog/brew-vocab.json `prepSteps`) or your own, in the order you do them; the tools are accessories (gear.ts).

import type { AccessoryKind } from "./gear.js";

export interface PrepStepDef { label: string; aliases?: string[]; /** The kinds of accessory it's done with. */ tools?: string[] }
/** One step: `id` / `name` = the accessory (the name stays when it's deleted). */
export interface PrepStep { step: string; id: string | null; name: string | null }
/** Null = not recorded. */
export type PuckPrep = PrepStep[] | null;
export interface PrepVocab { prepSteps?: PrepStepDef[]; prepMethods?: string[] }
export const MAX_PREP = 10;

const fold = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, " ");
export const prepStepOf = (word: string, v: PrepVocab | null | undefined): PrepStepDef | null =>
  v?.prepSteps?.find((d) => [d.label, ...(d.aliases ?? [])].some((w) => fold(w) === fold(word))) ?? null;
export const asksPrep = (method: string | null | undefined, v: PrepVocab | null | undefined) => method != null && (v?.prepMethods ?? []).includes(method);

/** The stored column (JSON text) or an already parsed one. An empty list says nothing. */
export function readPrep(raw: unknown): PuckPrep {
  let v = raw as any;
  if (typeof raw === "string") try { v = JSON.parse(raw); } catch { return null; }
  const l = Array.isArray(v) ? v.flatMap((x): PrepStep[] => (x && typeof x.step === "string" && x.step.trim() ? [{ step: x.step.trim(), id: x.id || null, name: x.name || null }] : [])) : [];
  return l.length ? l : null;
}
/** In the list's words, in the order given (yours: a step can come twice). */
export function tidyPrep(raw: unknown, v: PrepVocab | null | undefined): PuckPrep {
  return readPrep(raw)?.map((x) => ({ ...x, step: prepStepOf(x.step, v)?.label ?? x.step.replace(/\s+/g, " ") })).slice(0, MAX_PREP) ?? null;
}
/** "WDT (Example Needles), Tamp"; null when not recorded. */
export const prepWords = (raw: unknown): string | null => readPrep(raw)?.map((x) => (x.name ? `${x.step} (${x.name})` : x.step)).join(", ") ?? null;
/** The steps alone, each once, for filters. */
export const prepSteps = (raw: unknown): string[] | null => { const l = readPrep(raw); return l && [...new Set(l.map((x) => x.step))]; };
/** The tools used, each once per brew however many steps it did. */
export const prepToolNames = (raw: unknown): string[] => [...new Map((readPrep(raw) ?? []).flatMap((x) => (x.name ? [[fold(x.name), x.name] as const] : []))).values()];
/** In order, by name: ids are this install's own. */
export const prepKey = (raw: unknown): string | null => { const l = readPrep(raw); return l && l.map((x) => `${fold(x.step)}|${fold(x.name ?? "")}`).join(";"); };
/** Whether two brews were prepared the same, as far as both say. */
export const samePrep = (a: unknown, b: unknown) => { const x = prepKey(a), y = prepKey(b); return x == null || y == null || x === y; };

/** What a step's picker offers: its own kinds first, then everything else that could be puck prep (its other tools, and types of your own; never a kettle or scale). */
export function prepTools<T extends { kind?: string | null }>(step: string, items: readonly T[], v: (PrepVocab & { accessories?: AccessoryKind[] }) | null | undefined): T[] {
  const kinds = v?.accessories ?? [], its = prepStepOf(step, v)?.tools ?? [], all = (v?.prepSteps ?? []).flatMap((d) => d.tools ?? []);
  const groups = new Set(kinds.filter((k) => k.group && all.includes(k.label)).map((k) => k.group));
  const mine = (g: T) => g.kind != null && its.includes(g.kind);
  const could = items.filter((g) => { const k = kinds.find((x) => x.label === g.kind); return mine(g) || !k || (k.group != null && groups.has(k.group)); });
  return [...could.filter(mine), ...could.filter((g) => !mine(g))];
}
/** What a brew starts with: the recipe's, else the last on this brewer. */
export function startPrep(o: { plan: PuckPrep | undefined; brewerId: string | null; brews: readonly { brewerId: string | null; brewedAt: string; puckPrep?: PuckPrep }[] }): PuckPrep {
  if (o.plan?.length) return o.plan;
  if (!o.brewerId) return null;
  const mine = o.brews.filter((b) => b.brewerId === o.brewerId && b.puckPrep?.length);
  return mine.length ? mine.reduce((m, b) => (b.brewedAt > m.brewedAt ? b : m)).puckPrep! : null;
}

/** Said in a recipe's text (CoffeeJSON has no puck prep). */
export const prepNote = (raw: unknown): string | null => { const w = readPrep(raw)?.map((x) => (x.name ? `${quoted(x.step)} (${quoted(x.name)})` : quoted(x.step))).join(", "); return w ? `Puck prep: ${w}.` : null; };
const quoted = (s: string) => (/[,()“”]/.test(s) ? `“${s.replace(/[“”]/g, "")}”` : s);
/** That paragraph read back, only when it's exactly what Brewlab writes. */
export function readPrepNote(notes: string): { block: string; prep: NonNullable<PuckPrep> } | null {
  for (const block of notes.split("\n\n").map((p) => p.trim())) {
    const said = /^Puck prep: ([^\n]+)\.$/.exec(block)?.[1];
    if (!said) continue;
    const plain = (s: string) => s.replace(/^“(.*)”$/, "$1");
    const prep = said.split(/, (?=(?:[^“”]|“[^“”]*”)*$)/).map((part): PrepStep => {
      const m = /^(“[^”]*”|[^“”()]+?)(?: \((“[^”]*”|[^“”()]+)\))?$/.exec(part);
      return { step: plain(m?.[1] ?? part), id: null, name: m?.[2] ? plain(m[2]) : null };
    });
    if (prep.length <= MAX_PREP && prepNote(prep) === block) return { block, prep };
  }
  return null;
}
