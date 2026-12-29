// What grinders, brewers and accessories share beyond brewing: when you got it, what it cost and whether it's still used. An accessory
// (kettle, scale, tamper …) is a gear item of type "other" with a `kind`: a word of catalog/brew-vocab.json's list, or your own.

export interface AccessoryKind { label: string; /** Its heading on the Gear page. */ plural: string; aliases?: string[]; /** Kinds under one heading ("Puck prep"). */ group?: string; icon: "kettle" | "scale" | "server" | "storage" | "tool" }

/** Still used: what new recipes and brews offer. A retired one keeps its place on the recipes and brews that have it. */
export const inUse = (g: { retiredDate?: string | null }) => !g.retiredDate;
/** The gear a picker offers: what's still used, plus the one already picked. */
export const offered = <T extends { id: string; retiredDate?: string | null }>(list: T[], ...picked: (string | null | undefined)[]): T[] =>
  list.filter((g) => inUse(g) || picked.includes(g.id));

const fold = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, " ");
const listed = (kind: string, kinds: AccessoryKind[]) => kinds.find((k) => [k.label, k.plural, ...(k.aliases ?? [])].some((w) => fold(w) === fold(kind)));
/** A kind in the list's spelling, or as typed. */
export function accessoryKind(kind: string | null | undefined, kinds: AccessoryKind[]): string | null {
  const text = kind?.trim().replace(/\s+/g, " ");
  return text ? listed(text, kinds)?.label ?? text : null;
}
export const accessoryIcon = (kind: string | null | undefined, kinds: AccessoryKind[]) => (kind && listed(kind, kinds)?.icon) || "tool";

/** Accessories by heading: the list's own order, then your own kinds by name, then those without one. */
export function accessoryGroups<T extends { kind?: string | null }>(items: T[], kinds: AccessoryKind[]): { title: string; items: T[] }[] {
  const order = [...new Set(kinds.map((k) => k.group ?? k.plural))];
  const by = new Map<string, { title: string; items: T[]; at: number }>();
  for (const x of items) {
    const k = x.kind ? listed(x.kind, kinds) : undefined;
    const title = k ? k.group ?? k.plural : x.kind?.trim() || "Other", key = fold(title);
    const g = by.get(key) ?? { title, items: [], at: k ? order.indexOf(title) : x.kind ? order.length : order.length + 1 };
    g.items.push(x);
    by.set(key, g);
  }
  return [...by.values()].sort((a, b) => a.at - b.at || a.title.localeCompare(b.title)).map(({ title, items: list }) => ({ title, items: list }));
}
/** Your own kinds among these, one spelling each. */
export const ownKinds = (items: { kind?: string | null }[], kinds: AccessoryKind[]): string[] =>
  [...new Map(items.filter((x) => x.kind && !listed(x.kind, kinds)).map((x) => [fold(x.kind!), x.kind!])).values()].sort((a, b) => a.localeCompare(b));
