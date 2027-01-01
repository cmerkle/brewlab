// Fellow Aiden profiles (src/shared/aiden.ts, src/server/fellow.ts). Saving a recipe's profile is local
// (PUT /recipes/:id/aiden); everything under /aiden calls Fellow's service, so the online demo blocks it.
import crypto from "node:crypto";
import express, { type Response } from "express";
import { type DB, nowIso } from "./db.js";
import { uidOf } from "./auth.js";
import { recipeRow } from "./routes-brew.js";
import { getSettings } from "./settings.js";
import { aidenAmountProblem, deleteRecipe, aidenOf, storeAiden, nextAiden, takesAiden, aidenBehind, CHANGED_ELSEWHERE, NOT_AN_AIDEN } from "./aiden-store.js";
import { aidenProblems, aidenTitle, basketOf, brewLinkId, profileBehind, readAidenProfile, recipeFingerprint, sameProfile, usualProfile, type AidenProfile, type RecipeAiden } from "../shared/aiden.js";
import { fellowsOwn, movedOn, recipeFromMachine, recipeOnMachine, sameOnAiden, syncState } from "../shared/aidensync.js";
import { asAidenRecipe } from "../shared/aidenfit.js";
import { visibleRow } from "./sharing.js";
import { FellowError, fellowAccount, setFellowAccount, fellowDevices, machineProfiles, profilesOnDevice, removeProfile, sendProfile, sharedProfile } from "./fellow.js";

export function aidenRouter(db: DB) {
  const r = express.Router();
  const bad = (res: Response, msg: string, code = 400) => res.status(code).json({ error: msg });
  const fellowFail = (res: Response, e: unknown) => {
    if (e instanceof FellowError) return res.status(e.status).json({ error: e.message, ...(e.extra ?? {}) });
    console.error("[aiden]", e instanceof Error ? `${e.name}: ${e.message}` : "unexpected error"); // never the request (it may hold the account)
    return bad(res, "Something went wrong talking to Fellow's service.", 502);
  };
  /** Your own recipe (only its owner saves or sends its profile). */
  const ownRecipe = (req: express.Request) => db.prepare("SELECT * FROM recipes WHERE id=? AND userId=?").get(Number(req.params.id), uidOf(req)) as any;
  const store = (id: number, a: RecipeAiden | null) => storeAiden(db, id, a);
  const recipeOut = (id: number) => recipeRow(db.prepare("SELECT * FROM recipes WHERE id=?").get(id));

  /** Save a recipe's Aiden profile (nothing is sent), or remove it (`profile: null`; always allowed). See nextAiden. */
  r.put("/recipes/:id/aiden", (req, res) => {
    const row = ownRecipe(req);
    if (!row) return bad(res, "Recipe not found", 404);
    if (typeof req.body?.ifUpdatedAt === "string" && req.body.ifUpdatedAt !== row.updatedAt) return res.status(409).json({ error: CHANGED_ELSEWHERE, changed: true });
    const next = nextAiden(db, uidOf(req), row.brewerId, aidenOf(row), req.body?.profile === null ? null : req.body);
    if (next.error != null) return bad(res, next.error);
    store(row.id, next.value);
    res.json(recipeOut(row.id));
  });

  /* ---------- your Fellow account (secrets.json, write-only) ---------- */
  const connecting = new Map<number, symbol>();
  r.get("/aiden/account", (req, res) => {
    const a = fellowAccount(uidOf(req));
    res.json({ connected: !!a, email: a?.email ?? null });
  });
  /** Connect: the email and password are tried first (and your Aidens listed), then kept. */
  r.put("/aiden/account", async (req, res) => {
    const email = typeof req.body?.email === "string" ? req.body.email.trim() : "";
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (!/^[^\s@]+@[^\s@]+$/.test(email) || email.length > 200) return bad(res, "Enter the email you sign in to Fellow's app with.");
    if (!password || password.length > 200) return bad(res, "Enter your Fellow password.");
    const uid = uidOf(req);
    const attempt = Symbol();
    connecting.set(uid, attempt);
    try {
      const devices = await fellowDevices(uid, { email, password });
      if (connecting.get(uid) !== attempt || !db.prepare("SELECT 1 FROM users WHERE id=?").get(uid)) {
        return bad(res, "The Fellow account changed while connecting. Check its current connection first.", 409);
      }
      setFellowAccount(uid, { email, password });
      res.json({ connected: true, email, devices });
    } catch (e) { fellowFail(res, e); }
    finally { if (connecting.get(uid) === attempt) connecting.delete(uid); }
  });
  r.delete("/aiden/account", (req, res) => {
    const uid = uidOf(req);
    connecting.delete(uid);
    setFellowAccount(uid, null);
    res.json({ connected: false, email: null });
  });
  r.post("/aiden/account/test", async (req, res) => {
    try { res.json({ devices: await fellowDevices(uidOf(req)) }); } catch (e) { fellowFail(res, e); }
  });

  /**
   * Send a recipe's saved profile to your Aiden and get its brew.link (one at a time per person; `deviceId` picks the
   * Aiden when there are several). What's stored follows the recipe as it is now, read again at each step: the profile
   * on the Aiden is recorded as soon as it's there (`linkPending` until the link comes), a profile edited meanwhile is
   * marked stale, and a profile removed (or a recipe deleted) meanwhile stays removed: nothing is put back.
   */
  const sending = new Set<number>();
  /** The profiles on an Aiden being written now, whoever sends: two people can share an Aiden. */
  const writing = new Set<string>();
  const checkCreate = (pending: NonNullable<RecipeAiden["createPending"]>) =>
    `Fellow may have saved “${pending.title}” on ${pending.deviceName}. Check that brewer in Fellow’s app before trying to create it again.`;
  r.post("/aiden/recipes/:id/send", async (req, res) => {
    const uid = uidOf(req);
    const row = ownRecipe(req);
    if (!row) return bad(res, "Recipe not found", 404);
    const a = aidenOf(row);
    if (!a?.profile) return bad(res, "Save the recipe for the Aiden first.");
    if (!takesAiden(db, uid, row.brewerId)) return bad(res, NOT_AN_AIDEN);
    if (row.method === "coldbrew") return bad(res, "Cold brew uses the Aiden's own Cold Brew profile (in Guided Brew). Brewlab only sends hot ones.");
    const problems = aidenProblems(a.profile);
    if (problems.length) return bad(res, problems[0]);
    const tooMuch = aidenAmountProblem(row, getSettings(db, uid).aidenWater);
    if (tooMuch) return bad(res, `${tooMuch} Change the recipe first.`);
    // Changed in another tab or on another device since it was looked at there: nothing is sent that nobody has seen.
    const expect = req.body?.expect == null ? null : readAidenProfile(req.body.expect).profile;
    if (aidenBehind(row, a) || (expect && !sameProfile(expect, a.profile))) return res.status(409).json({ error: CHANGED_ELSEWHERE, changed: true });
    if (sending.has(uid)) return bad(res, "Already sending a recipe. Wait for it to finish.", 429);
    if (a.createPending && req.body?.retryCreate !== true) {
      return res.status(409).json({ error: checkCreate(a.createPending), recipe: recipeOut(row.id) });
    }
    const deviceId = typeof req.body?.deviceId === "string" ? req.body.deviceId.slice(0, 200) : a.createPending?.deviceId ?? null;
    if (!a.gen) {
      a.gen = crypto.randomUUID();
      store(row.id, a);
    }
    sending.add(uid);
    const sentAs = JSON.stringify(a.profile);
    /** The recipe's profile now, with `patch` on it; null (and nothing stored) when the recipe or its profile is gone, or was made again. */
    const update = (patch: Partial<RecipeAiden>): RecipeAiden | null => {
      const row = ownRecipe(req), now = aidenOf(row);
      if (!now?.profile || now.gen !== a.gen) return null;
      const { stale: _s, ...rest } = now;
      const next = { ...rest, ...patch, ...(JSON.stringify(now.profile) !== sentAs || aidenBehind(row, now) ? { ...movedOn({ ...rest, profile: JSON.parse(sentAs) } as RecipeAiden), ...("onMachine" in patch ? { onMachine: patch.onMachine } : {}) } : {}) } as RecipeAiden;
      store(row.id, next);
      return next;
    };
    // Fellow's own (a Drop, a built-in one) is never written over: a changed one goes on the Aiden as yours.
    const own = !fellowsOwn(a), before = own ? a : { deviceId: a.deviceId, deviceProfileId: null };
    const target = own && a.deviceProfileId ? `${a.deviceId}|${a.deviceProfileId}` : null;
    if (target && writing.has(target)) { sending.delete(uid); return bad(res, "Someone else is sending this recipe to the Aiden. Try again in a moment.", 429); }
    if (target) writing.add(target);
    let savedOn: string | null = null;
    let pending: RecipeAiden["createPending"];
    try {
      // Changed on the Aiden since: not written over unless that was seen and chosen, so nothing is sent when it can't be looked at.
      let moved = false;
      if (own && a.deviceProfileId && (!deviceId || deviceId === a.deviceId)) {
        const at = (await profilesOnDevice(uid, a.deviceId!).catch((e) => {
          throw e instanceof FellowError ? new FellowError(`Nothing was sent: Brewlab couldn't check what's on your Aiden first. ${e.message}`, e.status, e.extra) : e;
        }))?.find((m) => m.id === a.deviceProfileId);
        if (at && !at.profile) return bad(res, `Nothing was sent: Brewlab can't read this recipe as it is on your Aiden now. ${at.problem ?? ""} Change it in Fellow's app, or delete it there and send again.`, 409);
        const there = at?.profile;
        const known = a.onMachine ?? (a.stale ? null : a.profile);
        const seen = req.body?.overwrite == null ? null : readAidenProfile(req.body.overwrite).profile;
        moved = !!there && !sameOnAiden(there, a.profile);
        if (moved && !(known && sameOnAiden(there!, known)) && !(seen && sameOnAiden(seen, there!))) {
          return res.status(409).json({ error: "This recipe was also changed on your Aiden. Choose which one to keep.", onAiden: there, updatedAt: ownRecipe(req)?.updatedAt });
        }
      }
      const out = await sendProfile(uid, a.profile, before, {
        deviceId, linkOnly: own && !a.stale && !moved && (!!a.linkPending || (!!a.deviceProfileId && !a.link)),
        onCreate: (device) => {
          pending = { deviceId: device.id, deviceName: device.name, title: a.profile.title };
          update({ createPending: pending });
        },
        onCreateRejected: () => { pending = undefined; update({ createPending: undefined }); },
        onSaved: (s) => {
          savedOn = s.deviceName;
          pending = undefined;
          update({ deviceId: s.deviceId, deviceName: s.deviceName, deviceProfileId: s.deviceProfileId, createPending: undefined, linkPending: true, onMachine: JSON.parse(sentAs) });
        },
      });
      const stored = update({ link: out.link, deviceId: out.deviceId, deviceName: out.deviceName, deviceProfileId: out.deviceProfileId, sentAt: nowIso(), linkPending: false, onMachine: JSON.parse(sentAs) });
      if (!stored) {
        const gone = !ownRecipe(req);
        return res.status(409).json({ error: `${gone ? "The recipe was deleted" : "Its Aiden settings were removed or replaced"} while it was being sent, so Brewlab kept it that way. It's on ${out.deviceName} as "${a.profile.title}" (${out.link}); remove it there in Fellow's app if you don't want it.` });
      }
      // `sent`: what the Aiden has now, whatever the recipe became meanwhile. This brew runs that.
      res.json({ recipe: recipeOut(row.id), deviceName: out.deviceName, sent: JSON.parse(sentAs) });
    } catch (e) {
      if (pending) return res.status(409).json({ error: checkCreate(pending), recipe: ownRecipe(req) ? recipeOut(row.id) : null });
      if (savedOn && e instanceof FellowError) return res.status(e.status).json({ error: e.message, recipe: ownRecipe(req) ? recipeOut(row.id) : null });
      fellowFail(res, e);
    }
    finally { sending.delete(uid); if (target) writing.delete(target); }
  });

  /* ---------- what's on your Aiden (docs/AIDEN.md): listed, made into recipes, or taken over by the recipe that's linked to it ---------- */
  const yours = (uid: number) => (db.prepare("SELECT * FROM recipes WHERE userId=?").all(uid) as any[]).map(recipeRow) as { id: number; name: string; brewerId: string | null; updatedAt: string; method: string | null; aidenProfile: RecipeAiden | null }[];
  /** Everything on the Aiden, with the recipe each one is and which side changed; `gone`: recipes whose profile isn't there any more (not Fellow's own: Drops come and go). Only reads. */
  r.get("/aiden/profiles", async (req, res) => {
    const uid = uidOf(req);
    try {
      const all = await machineProfiles(uid, req.query.fresh === "1"), mine = yours(uid), water = getSettings(db, uid).aidenWater;
      const profiles = all.map((m) => {
        const is = recipeOnMachine(m, mine), a = is?.recipe.aidenProfile, at = is?.how === "linked" && takesAiden(db, uid, is.recipe.brewerId) && a?.deviceProfileId === m.id && a.deviceId === m.deviceId;
        // An older client may have saved the recipe without its settings: then they're worked out from it.
        const was = !at ? null : profileBehind(is!.recipe as any, a) ? asAidenRecipe(is!.recipe as any, a, water).profile : usualProfile(a);
        return { ...m, recipe: is ? { id: is.recipe.id, name: is.recipe.name, updatedAt: is.recipe.updatedAt } : null, twin: is?.how === "twin", state: at && m.profile ? syncState(a, m.profile, was!) : null, was };
      });
      const there = new Set(all.map((m) => `${m.deviceId}|${m.id}`)), found = new Set(profiles.filter((p) => p.twin).map((p) => p.recipe!.id));
      const gone = mine.filter((x) => x.aidenProfile?.deviceProfileId && !fellowsOwn(x.aidenProfile) && takesAiden(db, uid, x.brewerId) && !found.has(x.id) && !there.has(`${x.aidenProfile.deviceId}|${x.aidenProfile.deviceProfileId}`)).map((x) => ({ id: x.id, name: x.name }));
      res.json({ profiles, gone });
    } catch (e) { fellowFail(res, e); }
  });
  /** Recipes from profiles on the Aiden (`items`: [{ deviceId, id, inventoryId? }]), for `brewerId` and the basket they're brewed in. Never twice: one you have already is linked. */
  r.post("/aiden/import", async (req, res) => {
    const uid = uidOf(req), items = req.body?.items, basket = req.body?.basket === "batch" ? "batch" : "ss", brewerId = req.body?.brewerId;
    if (!Array.isArray(items) || !items.length || items.length > 200 || !items.every((x: any) => typeof x?.deviceId === "string" && typeof x?.id === "string")) return bad(res, "items must be a list of { deviceId, id }");
    if (typeof brewerId !== "string" || !takesAiden(db, uid, brewerId)) return bad(res, "Pick your Aiden as the brewer first.");
    if (sending.has(uid)) return bad(res, "A recipe is being sent. Wait for it to finish.", 429);
    try {
      const all = await machineProfiles(uid), water = getSettings(db, uid).aidenWater, brewer = visibleRow<{ name: string }>(db, uid, "gear", brewerId)!;
      const skipped: { name: string; why: string }[] = [];
      const ids = db.transaction(() => {
        const made: number[] = [];
        for (const it of items as { deviceId: string; id: string; inventoryId?: unknown }[]) {
          const m = all.find((x) => x.deviceId === it.deviceId && x.id === it.id);
          if (!m) { skipped.push({ name: "A recipe", why: "It isn't on your Aiden any more." }); continue; }
          const is = recipeOnMachine(m, yours(uid)), link = { deviceId: m.deviceId, deviceName: m.deviceName, deviceProfileId: m.id, onMachine: m.profile, source: { deviceId: m.deviceId, profileId: m.id, group: m.group } };
          if (is?.how === "linked") { skipped.push({ name: m.name, why: "It's already in your recipes." }); continue; }
          if (is?.how === "twin") { storeAiden(db, is.recipe.id, { ...is.recipe.aidenProfile!, ...link, link: is.recipe.aidenProfile!.stale || is.recipe.aidenProfile!.createPending || is.recipe.aidenProfile!.oneOff ? null : is.recipe.aidenProfile!.link, createPending: undefined, oneOff: undefined, profile: usualProfile(is.recipe.aidenProfile!), stale: false }); made.push(is.recipe.id); continue; }
          const x = m.problem ? null : recipeFromMachine(m, basket, water);
          if (!x) { skipped.push({ name: m.name, why: m.problem ?? "No amount on your Aiden's dial suits it." }); continue; }
          const t = nowIso(), bag = it.inventoryId == null ? null : visibleRow<{ id: number; name: string }>(db, uid, "stash", it.inventoryId);
          const id = Number(db.prepare(`INSERT INTO recipes (name, brewerId, brewerName, method, coffee, inventoryId, doseG, waterG, tempC, steps, favorite, starter, userId, createdAt, updatedAt)
            VALUES (@name, @brewerId, @brewerName, @method, @coffee, @inventoryId, @doseG, @waterG, @tempC, @steps, 0, 0, @uid, @t, @t)`).run({ ...x, steps: JSON.stringify(x.steps), brewerId, brewerName: brewer.name, coffee: bag?.name ?? null, inventoryId: bag?.id ?? null, uid, t }).lastInsertRowid);
          if (m.profile) storeAiden(db, id, { ...link, profile: m.profile, fromRecipe: recipeFingerprint(x), gen: crypto.randomUUID() });
          made.push(id);
        }
        return made;
      })();
      res.json({ recipes: ids.map(recipeOut), skipped });
    } catch (e) { fellowFail(res, e); }
  });
  /** The recipe takes over what's on the Aiden (`expect`: the settings that were shown; `ifUpdatedAt`: the recipe as it was then). Its basket, coffee bag, grind and notes stay, and its water when the ratio suits it (waterMoves). */
  r.post("/aiden/recipes/:id/pull", async (req, res) => {
    const uid = uidOf(req);
    if (!ownRecipe(req)) return bad(res, "Recipe not found", 404);
    const expect = readAidenProfile(req.body?.expect).profile, ifUpdatedAt = req.body?.ifUpdatedAt;
    if (!expect || typeof ifUpdatedAt !== "string") return bad(res, "Look at what's on the Aiden first (expect and ifUpdatedAt).");
    if (sending.has(uid)) return bad(res, "A recipe is being sent. Wait for it to finish.", 429);
    try {
      const all = await machineProfiles(uid), row = ownRecipe(req), a = aidenOf(row);
      if (row && row.updatedAt !== ifUpdatedAt) return res.status(409).json({ error: CHANGED_ELSEWHERE, changed: true });
      if (row && !takesAiden(db, uid, row.brewerId)) return bad(res, NOT_AN_AIDEN, 409);
      if (!row || !a?.deviceProfileId) return bad(res, "This recipe isn't on your Aiden.", 409);
      const m = all.find((x) => x.deviceId === a.deviceId && x.id === a.deviceProfileId);
      if (!m) return bad(res, "It isn't on your Aiden any more.", 409);
      if (!m.profile) return bad(res, `Brewlab can't take what's on the Aiden. ${m.problem ?? ""}`.trim(), 422);
      if (!sameOnAiden(expect, m.profile)) return res.status(409).json({ error: "It was changed on your Aiden again meanwhile. Check it once more.", changed: true });
      const was = recipeOut(row.id) as any, base: AidenProfile = a.onMachine ?? usualProfile(a);
      // The recipe's own (longer, accented) name stays while it's the one on the Aiden.
      const x = recipeFromMachine({ ...m, name: aidenTitle(row.name) === m.profile.title ? row.name : m.name }, basketOf(row.waterG, row.method), getSettings(db, uid).aidenWater, was);
      if (!x) return bad(res, "No amount on your Aiden's dial suits its ratio. Check the amounts in Settings → Brewing → Fellow Aiden.", 409);
      db.transaction(() => {
        db.prepare("UPDATE recipes SET name=@name, method=@method, doseG=@doseG, waterG=@waterG, tempC=@tempC, steps=@steps WHERE id=@id").run({ ...x, steps: JSON.stringify(x.steps), id: row.id });
        // Its brew.link gives what was shared then: out of date once the brew is another one.
        const { stale: _s, oneOff: _o, linkPending: _l, ...rest } = a;
        const profile = { ...m.profile!, title: aidenTitle(x.name) };
        store(row.id, { ...rest, profile, onMachine: m.profile, fromRecipe: recipeFingerprint(x), link: a.link && sameOnAiden(base, m.profile!) ? a.link : null });
      })();
      res.json(recipeOut(row.id));
    } catch (e) { fellowFail(res, e); }
  });

  /**
   * Delete a recipe of yours and its profile on the Aiden (`seen`: what's there, when it was changed and that was looked at). The Aiden goes first:
   * when that fails, both stay. Never Fellow's own, nor one another recipe is linked to.
   */
  r.post("/aiden/recipes/:id/delete", async (req, res) => {
    const uid = uidOf(req), row = ownRecipe(req), a = aidenOf(row);
    if (!row) return bad(res, "Recipe not found", 404);
    if (!a?.deviceProfileId || !a.deviceId) return bad(res, "This recipe isn't on your Aiden.", 409);
    if (fellowsOwn(a)) return bad(res, "Fellow's own can't be deleted from your Aiden.", 409);
    if (!takesAiden(db, uid, row.brewerId)) return bad(res, NOT_AN_AIDEN, 409);
    const shared = (db.prepare("SELECT id, aidenProfile FROM recipes WHERE id<>? AND aidenProfile IS NOT NULL").all(row.id) as { id: number; aidenProfile: string }[]).some((x) => { const o = aidenOf(x); return !!o && o.deviceProfileId === a.deviceProfileId && o.deviceId === a.deviceId; });
    if (shared) return bad(res, "Another recipe uses the same one on your Aiden, so it wasn't deleted there.", 409);
    const target = `${a.deviceId}|${a.deviceProfileId}`;
    if (sending.has(uid) || writing.has(target)) return bad(res, "A recipe is being sent. Wait for it to finish.", 429);
    sending.add(uid); writing.add(target);
    try {
      const all = await profilesOnDevice(uid, a.deviceId);
      if (!all) return bad(res, "The Aiden it's on isn't on your Fellow account any more, so it can't be deleted there.", 409);
      const at = all.find((m) => m.id === a.deviceProfileId);
      if (at) {
        if (at.group !== "yours") return bad(res, "Fellow's own can't be deleted from your Aiden.", 409);
        if (!at.profile) return bad(res, "Brewlab can't read it as it is on your Aiden now. Delete it there in Fellow's app.", 409);
        const known = a.onMachine ?? (a.stale ? null : a.profile), seen = req.body?.seen == null ? null : readAidenProfile(req.body.seen).profile;
        if (!(known && sameOnAiden(known, at.profile)) && !(seen && sameOnAiden(seen, at.profile))) return res.status(409).json({ error: "It was changed on your Aiden since Brewlab last saw it.", onAiden: at.profile });
        // Edited here while the Aiden was asked: that edit wasn't what was being deleted.
        if (ownRecipe(req)?.updatedAt !== row.updatedAt) return res.status(409).json({ error: CHANGED_ELSEWHERE, changed: true });
        await removeProfile(uid, a.deviceId, a.deviceProfileId);
      }
      const now = ownRecipe(req);
      if (now && now.updatedAt !== row.updatedAt) return at ? res.status(409).json({ error: "It's gone from your Aiden, but the recipe was changed in Brewlab meanwhile, so it was kept.", changed: true, goneThere: true }) : res.status(409).json({ error: CHANGED_ELSEWHERE, changed: true });
      deleteRecipe(db, row.id);
      res.json({ ok: true, deviceName: a.deviceName ?? null });
    } catch (e) { fellowFail(res, e); }
    finally { sending.delete(uid); writing.delete(target); }
  });

  /** A shared profile from a brew.link (to import as a recipe). */
  r.get("/aiden/shared", async (req, res) => {
    const id = brewLinkId(String(req.query.link ?? ""));
    if (!id) return bad(res, "That isn't a brew.link. They look like https://brew.link/p/ab12.");
    try {
      const { profile, link } = await sharedProfile(uidOf(req), id);
      const problems = aidenProblems(profile);
      if (problems.length) return bad(res, `That profile has a setting Brewlab doesn't understand (${problems[0]}).`, 422);
      res.json({ profile, link });
    } catch (e) { fellowFail(res, e); }
  });
  return r;
}
