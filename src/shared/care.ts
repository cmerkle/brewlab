// Gear care reminders: which tasks a piece of gear has, how often, and whether one is due. The tasks and their starting
// intervals are data (catalog/gear-care.json). Settings holds two maintenance intervals (`global` tasks: grinders, brewing
// machines); a piece of gear can override or switch off its one, and add more reminders, suggested or its own.

/** Due after this many grams ground / brews made, or this many days, whichever comes first. Both null = off. */
export interface CareInterval { amount: number | null; days: number | null }
export interface CareTask extends CareInterval {
  id: string;
  label: string;
  /** Set in Settings for every piece of gear it fits; the others only count on gear they were added to. */
  global?: boolean;
  /** "other" = accessories, which count days only. */
  type: "grinder" | "brewer" | "other";
  /** Only these kinds of gear (none = every kind of that type). */
  categories?: string[];
  /** What `amount` counts. */
  unit: "g" | "brews";
  info?: string;
  source?: string;
}
export type CareIntervals = Record<string, CareInterval>;
/** One piece of gear's own care by task id: its interval for the global task, and the reminders added to it. A reminder
 * the person named has an `own-…` id and a `label`. */
export type GearCare = Record<string, CareInterval & { label?: string }>;
export const OWN_TASK = "own-";
export interface GearCareSettings {
  enabled: boolean;
  /** When reminders were switched on: gear never marked done counts from here. Set by the server. */
  since: string | null;
  /** Your own intervals by task id; the rest follow the catalog. */
  intervals: CareIntervals;
}
export const DEFAULT_GEAR_CARE: GearCareSettings = { enabled: false, since: null, intervals: {} };
export const CARE_LIMITS = { amount: { min: 1, max: 100_000 }, days: { min: 1, max: 3650 } };

/** One task on one piece of gear, as `GET /api/care` returns it. */
export interface CareItem {
  gearId: string;
  task: string;
  label: string;
  unit: CareTask["unit"];
  interval: CareInterval;
  /** The interval is this gear's own (else the one from Settings). */
  own: boolean;
  /** What's counted since: the last time it was done, else when reminders were switched on or the gear was added. */
  since: string;
  /** Grams or brews, and whole days, since then. */
  used: number;
  days: number;
  due: boolean;
  /** Times it was marked done, newest first. */
  history: { id: number; doneAt: string }[];
}

export const isOff = (i: CareInterval) => i.amount == null && i.days == null;

/** The kinds of gear a catalog task fits. */
export const careFits = (gear: { type: string; category?: string | null; kind?: string | null }, t: CareTask) =>
  t.type === gear.type && (!t.categories || t.categories.includes((gear.type === "other" ? gear.kind : gear.category) ?? ""));
export const careUnit = (type: string): CareTask["unit"] => (type === "grinder" ? "g" : "brews");

/** What this piece of gear is reminded of: the global task that fits it, then the reminders added to it. */
export function careTasksFor(gear: { type: string; category?: string | null; kind?: string | null }, own: GearCare | null | undefined, tasks: CareTask[]): CareTask[] {
  const out = tasks.filter((t) => t.global && careFits(gear, t));
  for (const [id, v] of Object.entries(own ?? {})) {
    const t = tasks.find((x) => x.id === id);
    if (t ? !t.global && t.type === gear.type : v.label) {
      out.push(t ?? { id, label: v.label!, type: gear.type as CareTask["type"], unit: careUnit(gear.type), amount: v.amount, days: v.days });
    }
  }
  return out;
}

/** The interval in force: the gear's own, else (a global task) yours from Settings, else the catalog's. */
export function careInterval(task: CareTask, own: GearCare | null | undefined, settings: CareIntervals): CareInterval {
  const i = own?.[task.id] ?? (task.global ? settings[task.id] : undefined) ?? task;
  return { amount: i.amount, days: i.days };
}

/** 0 to 1 and beyond: how far along the nearer of the two limits is. */
export function careProgress(i: CareInterval, used: number, days: number): number {
  return Math.max(i.amount ? used / i.amount : 0, i.days ? days / i.days : 0);
}

const whole = (n: number) => Math.round(n).toLocaleString("en-US");
/** "2,500 g", "1 brew". */
export const careAmount = (n: number, unit: CareTask["unit"]) => (unit === "g" ? `${whole(n)} g` : `${whole(n)} ${Math.round(n) === 1 ? "brew" : "brews"}`);
const dayWord = (n: number) => `${whole(n)} ${n === 1 ? "day" : "days"}`;
/** "every 2,500 g or 90 days", "off". */
export function careIntervalWords(i: CareInterval, unit: CareTask["unit"]): string {
  const parts = [i.amount != null ? careAmount(i.amount, unit) : null, i.days != null ? dayWord(i.days) : null].filter(Boolean);
  return parts.length ? `every ${parts.join(" or ")}` : "off";
}
/** "1,250 of 2,500 g · 31 of 90 days". */
export function careProgressWords(i: CareInterval, used: number, days: number, unit: CareTask["unit"]): string {
  return [i.amount != null ? `${whole(used)} of ${careAmount(i.amount, unit)}` : null, i.days != null ? `${whole(days)} of ${dayWord(i.days)}` : null].filter(Boolean).join(" · ");
}
