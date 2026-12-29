// Puck prep: what's done to the coffee before the shot (WDT, distribute, tamp), and the tool used for each. The steps are data
// (catalog/brew-vocab.json `prepSteps`, in the order they're done); the tools are accessories (gear.ts).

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
/** In the list's words and order, each step once; steps of your own come after it, as entered. */
export function tidyPrep(raw: unknown, v: PrepVocab | null | undefined): PuckPrep {
  const out: PrepStep[] = [];
  for (const x of readPrep(raw) ?? []) {
    const step = prepStepOf(x.step, v)?.label ?? x.step.replace(/\s+/g, " ");
    if (!out.some((y) => fold(y.step) === fold(step))) out.push({ ...x, step });
  }
  const at = (x: PrepStep) => { const i = (v?.prepSteps ?? []).findIndex((d) => d.label === x.step); return i < 0 ? 99 : i; };
  return out.length ? out.sort((a, b) => at(a) - at(b)).slice(0, MAX_PREP) : null;
}
/** "WDT (Example Needles), Tamp"; null when not recorded. */
export const prepWords = (raw: unknown): string | null => readPrep(raw)?.map((x) => (x.name ? `${x.step} (${x.name})` : x.step)).join(", ") ?? null;
/** The steps alone, for filters. */
export const prepSteps = (raw: unknown): string[] | null => readPrep(raw)?.map((x) => x.step) ?? null;
/** By name: ids are this install's own. */
export const prepKey = (raw: unknown): string | null => { const l = readPrep(raw); return l && l.map((x) => `${fold(x.step)}|${fold(x.name ?? "")}`).sort().join(";"); };
/** Whether two brews were prepared the same, as far as both say. */
export const samePrep = (a: unknown, b: unknown) => { const x = prepKey(a), y = prepKey(b); return x == null || y == null || x === y; };

/** The tool a step starts with: the one last used for it, else the only one of its kind. */
export function toolFor<T extends { id: string; name: string }>(step: string, tools: readonly T[], brews: readonly { brewedAt: string; puckPrep?: PuckPrep }[]): T | null {
  const last = brews.reduce<{ at: string; id: string } | null>((m, b) => {
    const id = (!m || b.brewedAt > m.at) && b.puckPrep?.find((x) => fold(x.step) === fold(step) && x.id != null && tools.some((t) => t.id === x.id))?.id;
    return id ? { at: b.brewedAt, id } : m;
  }, null);
  return tools.find((t) => t.id === last?.id) ?? (tools.length === 1 ? tools[0] : null);
}
/** What a brew starts with: the recipe's, else the last on this brewer. */
export function startPrep(o: { plan: PuckPrep | undefined; brewerId: string | null; brews: readonly { brewerId: string | null; brewedAt: string; puckPrep?: PuckPrep }[] }): PuckPrep {
  if (o.plan?.length) return o.plan;
  if (!o.brewerId) return null;
  const mine = o.brews.filter((b) => b.brewerId === o.brewerId && b.puckPrep?.length);
  return mine.length ? mine.reduce((m, b) => (b.brewedAt > m.brewedAt ? b : m)).puckPrep! : null;
}

/** Said in a recipe's text (CoffeeJSON has no puck prep). */
export const prepNote = (raw: unknown): string | null => { const w = readPrep(raw)?.map((x) => (x.name ? `${x.step} (${quoted(x.name)})` : quoted(x.step))).join(", "); return w ? `Puck prep: ${w}.` : null; };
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
