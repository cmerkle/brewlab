// A recipe's Fellow Aiden profile as stored (recipes.aidenProfile): reading it, the rules for saving one, and storing
// it. Shared by the profile's own route (routes-aiden.ts) and the recipe routes, so a recipe and its profile can be
// saved in one transaction (an import, the assistant, the recipe editor) and never half.
import crypto from "node:crypto";
import { type DB, nowIso } from "./db.js";
import { visibleRow } from "./sharing.js";
import { asAidenRecipe, aidenAmountsFor } from "../shared/aidenfit.js";
import { type AidenWater } from "../shared/aidenwater.js";
import { movedOn, nothingToSend } from "../shared/aidensync.js";
import { AIDEN_PROFILES, aidenProblems, basketOf, portableAiden, profileBehind, readAidenProfile, sameProfile, brewLinkId, brewLinkUrl, type RecipeAiden } from "../shared/aiden.js";

export const aidenOf = (row: { aidenProfile?: string | null } | undefined): RecipeAiden | null => {
  try { return row?.aidenProfile ? JSON.parse(row.aidenProfile) : null; } catch { return null; }
};
export const storeAiden = (db: DB, id: number, a: RecipeAiden | null) =>
  db.prepare("UPDATE recipes SET aidenProfile=?, updatedAt=? WHERE id=?").run(a ? JSON.stringify(a) : null, nowIso(), id);

/** Delete a recipe; its brews keep the name they recorded. */
export const deleteRecipe = (db: DB, id: number) => db.transaction(() => {
  db.prepare("UPDATE brews SET recipeId=NULL WHERE recipeId=?").run(id);
  db.prepare("DELETE FROM recipes WHERE id=?").run(id);
})();

/** A stored profile as it goes into an export, or comes in from one (portableAiden). */
export const portableAidenJson = (raw: string | null | undefined): string | null => {
  const a = aidenOf({ aidenProfile: raw });
  return a?.profile ? JSON.stringify(portableAiden(a)) : null;
};
/** The recipe was changed without its Aiden settings (an older client's save), so what's stored isn't what it says any more. */
export const aidenBehind = (row: any, a: RecipeAiden | null) => {
  let steps: any[] = [];
  try { steps = JSON.parse(row.steps ?? "[]"); } catch { /* none */ }
  return !!a && profileBehind({ ...row, steps }, a);
};
/** A brewer you can see that takes Aiden profiles. */
export const takesAiden = (db: DB, uid: number, brewerId: string | null | undefined) =>
  !!brewerId && visibleRow<{ type: string; profiles: string | null }>(db, uid, "gear", brewerId)?.profiles === AIDEN_PROFILES;

/** Why the Aiden can't brew a recipe's amounts (more coffee than the basket takes, more water than its tank), or null. */
export function aidenAmountProblem(r: { doseG: number; waterG: number; method?: string | null }, w: AidenWater): string | null {
  const x = aidenAmountsFor(r.doseG, r.waterG, null, w, basketOf(r.waterG, r.method), r.method === "coldbrew");
  return x.overTank ? `${r.waterG} ml is more than the Aiden's tank holds.` : x.over ? `${r.doseG} g is more than the batch basket's ${x.max} g limit and can overflow.` : null;
}
/** A recipe from the library for a brewer that takes Aiden profiles: as the Aiden brews it, with its settings (none for cold brew: that's the Aiden's own). */
export function libraryForAiden<T extends { name: string; doseG: number; waterG: number; tempC: number | null; method?: string | null; steps: any[] }>(x: T, w: AidenWater): { recipe: T; aiden: RecipeAiden | null } {
  const { doseG, waterG, tempC, method, steps, profile } = asAidenRecipe(x, null, w);
  return { recipe: { ...x, doseG, waterG, tempC, method, steps }, aiden: profile && ({ profile, fromRecipe: null, gen: crypto.randomUUID() } as RecipeAiden) };
}

export const CHANGED_ELSEWHERE = "This recipe was changed somewhere else meanwhile. Go back and check it, then send it again.";
export const NOT_AN_AIDEN = "This recipe's brewer isn't a Fellow Aiden. Pick your Aiden as the recipe's brewer first.";

/**
 * The profile a save asks for (`{ profile, link?, fromRecipe? }`, or null to remove it), checked: a profile only for a
 * recipe whose brewer takes them, read strictly (readAidenProfile) and within the Aiden's limits. A changed profile
 * keeps its link and Aiden (Send updates them); an imported brew.link comes with its link (only a brew.link address).
 */
export function nextAiden(db: DB, uid: number, brewerId: string | null, before: RecipeAiden | null, body: unknown): { value: RecipeAiden | null; error: null } | { value: null; error: string } {
  if (body === null) return { value: null, error: null };
  const b = (body ?? {}) as { profile?: unknown; link?: unknown; fromRecipe?: unknown; oneOff?: unknown };
  if (!takesAiden(db, uid, brewerId)) return { value: null, error: NOT_AN_AIDEN };
  const read = readAidenProfile(b.profile);
  if (read.problem != null) return { value: null, error: `The Aiden settings can't be saved: ${read.problem}` };
  const profile = read.profile;
  const problems = aidenProblems(profile);
  if (problems.length) return { value: null, error: problems[0] };
  // `oneOff`: the recipe's usual profile, when this one is only for a brew. Any other save makes the profile the usual one.
  const usual = b.oneOff == null ? null : readAidenProfile(b.oneOff);
  if (usual && (usual.problem != null || aidenProblems(usual.profile).length)) return { value: null, error: "The recipe's usual Aiden settings can't be kept." };
  const fromRecipe = typeof b.fromRecipe === "string" ? b.fromRecipe.slice(0, 5000) : null;
  const id = typeof b.link === "string" ? brewLinkId(b.link) : null;
  const imported = id ? brewLinkUrl(id) : null;
  const changed = !before || JSON.stringify(before.profile) !== JSON.stringify(profile);
  return {
    value: {
      ...(before ?? {}), profile, oneOff: usual?.profile && !sameProfile(usual.profile, profile) ? usual.profile : undefined, fromRecipe: fromRecipe ?? before?.fromRecipe ?? null,
      // A new profile is a new one (its own gen); an edit keeps the profile's.
      gen: before?.gen ?? crypto.randomUUID(),
      // Changed since it was put on the Aiden (linked, or saved there waiting for its link): the next send updates it there.
      // Put back to what's there (or saved without a change to it): it's on the Aiden as it is.
      ...(before?.deviceProfileId && nothingToSend(before, profile) ? { stale: false } : imported && !before?.link ? { link: imported, stale: false } : changed && before && (before.link || before.linkPending || before.deviceProfileId) ? movedOn(before) : {}),
    } as RecipeAiden,
    error: null,
  };
}
