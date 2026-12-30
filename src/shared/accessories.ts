// The accessories a recipe or brew used (kettle, scale, server, milk pitcher …): a record only, never a setting. Puck prep's tools stay
// with their steps (puckprep.ts).

import { inUse, type AccessoryKind } from "./gear.js";
import type { PrepVocab } from "./puckprep.js";

/** `id` / `name` = the accessory (the name stays when it's deleted). */
export interface UsedAccessory { id: string | null; name: string }
/** Null = none recorded. */
export type Accessories = UsedAccessory[] | null;
export const MAX_ACCESSORIES = 12;

const fold = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
/** The stored column (JSON text) or an already parsed one: each piece once, rows not picked yet left out. */
export function readAccessories(raw: unknown): Accessories {
  let v = raw as any;
  if (typeof raw === "string") try { v = JSON.parse(raw); } catch { return null; }
  const by = new Map<string, UsedAccessory>();
  for (const x of Array.isArray(v) ? v : []) {
    const id = typeof x?.id === "string" && x.id ? x.id : null, name = typeof x?.name === "string" ? x.name.trim() : "";
    if (id || name) by.set(id ?? `name:${fold(name)}`, { id, name });
  }
  return by.size ? [...by.values()].slice(0, MAX_ACCESSORIES) : null;
}
/** Each name once, for charts and filters. */
export const accessoryNames = (raw: unknown): string[] => [...new Map((readAccessories(raw) ?? []).flatMap((x) => (x.name ? [[fold(x.name), x.name] as const] : []))).values()];
export const accessoryWords = (raw: unknown): string | null => accessoryNames(raw).join(", ") || null;
/** The same pieces, in any order and by name (ids are this install's own). */
export const accessoriesKey = (raw: unknown): string => accessoryNames(raw).map(fold).sort().join("|");

/** What the picker offers: every accessory but puck prep's tools, which are picked with their step. */
export function usableAccessories<T extends { type?: string; kind?: string | null }>(gear: readonly T[], v: (PrepVocab & { accessories?: AccessoryKind[] }) | null | undefined): T[] {
  const kinds = v?.accessories ?? [], tools = new Set((v?.prepSteps ?? []).flatMap((d) => d.tools ?? []));
  const groups = new Set(kinds.filter((k) => k.group && tools.has(k.label)).map((k) => k.group));
  return gear.filter((g) => { const k = kinds.find((x) => x.label === g.kind); return g.type === "other" && !(k && (tools.has(k.label) || (k.group != null && groups.has(k.group)))); });
}
/** What a brew starts with: the recipe's, else those of the last brew on this brewer that recorded some (what's still used). */
export function startAccessories(o: { plan: Accessories | undefined; brewerId: string | null; brews: readonly { brewerId: string | null; brewedAt: string; accessories?: Accessories }[]; gear: readonly { id: string; retiredDate?: string | null }[] }): Accessories {
  if (o.plan?.length) return o.plan;
  const mine = o.brewerId ? o.brews.filter((b) => b.brewerId === o.brewerId && b.accessories?.length) : [];
  if (!mine.length) return null;
  const last = mine.reduce((m, b) => (b.brewedAt > m.brewedAt ? b : m)).accessories!.filter((x) => o.gear.some((g) => g.id === x.id && inUse(g)));
  return last.length ? last : null;
}
