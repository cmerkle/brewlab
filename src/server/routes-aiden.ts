// Fellow Aiden profiles (src/shared/aiden.ts, src/server/fellow.ts). Saving a recipe's profile is local
// (PUT /recipes/:id/aiden); everything under /aiden calls Fellow's service, so the online demo blocks it.
import crypto from "node:crypto";
import express, { type Response } from "express";
import { type DB, nowIso } from "./db.js";
import { uidOf } from "./auth.js";
import { recipeRow } from "./routes-brew.js";
import { getSettings } from "./settings.js";
import { aidenAmountProblem, aidenOf, storeAiden, nextAiden, takesAiden, aidenBehind, CHANGED_ELSEWHERE, NOT_AN_AIDEN } from "./aiden-store.js";
import { aidenProblems, brewLinkId, readAidenProfile, sameProfile, type RecipeAiden } from "../shared/aiden.js";
import { FellowError, fellowAccount, setFellowAccount, fellowDevices, sendProfile, sharedProfile } from "./fellow.js";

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
      const next = { ...rest, ...patch, ...(JSON.stringify(now.profile) !== sentAs || aidenBehind(row, now) ? { stale: true } : {}) } as RecipeAiden;
      store(row.id, next);
      return next;
    };
    let savedOn: string | null = null;
    let pending: RecipeAiden["createPending"];
    try {
      const out = await sendProfile(uid, a.profile, a, {
        deviceId, linkOnly: !!a.linkPending && !a.stale,
        onCreate: (device) => {
          pending = { deviceId: device.id, deviceName: device.name, title: a.profile.title };
          update({ createPending: pending });
        },
        onCreateRejected: () => { pending = undefined; update({ createPending: undefined }); },
        onSaved: (s) => {
          savedOn = s.deviceName;
          pending = undefined;
          update({ deviceId: s.deviceId, deviceName: s.deviceName, deviceProfileId: s.deviceProfileId, createPending: undefined, linkPending: true });
        },
      });
      const stored = update({ link: out.link, deviceId: out.deviceId, deviceName: out.deviceName, deviceProfileId: out.deviceProfileId, sentAt: nowIso(), linkPending: false });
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
    finally { sending.delete(uid); }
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
