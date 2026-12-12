// Fellow Aiden profiles (src/shared/aiden.ts, src/server/fellow.ts). Saving a recipe's profile is local
// (PUT /recipes/:id/aiden); everything under /aiden calls Fellow's service, so the online demo blocks it.
import express, { type Response } from "express";
import { type DB, nowIso } from "./db.js";
import { uidOf } from "./auth.js";
import { recipeRow } from "./routes-brew.js";
import { aidenProblems, cleanAidenProfile, brewLinkId, brewLinkUrl, type RecipeAiden } from "../shared/aiden.js";
import { FellowError, fellowAccount, setFellowAccount, fellowDevices, sendProfile, sharedProfile } from "./fellow.js";

export function aidenRouter(db: DB) {
  const r = express.Router();
  const bad = (res: Response, msg: string, code = 400) => res.status(code).json({ error: msg });
  const fellowFail = (res: Response, e: unknown) => {
    if (e instanceof FellowError) return bad(res, e.message, e.status);
    console.error("[aiden]", e instanceof Error ? `${e.name}: ${e.message}` : "unexpected error"); // never the request (it may hold the account)
    return bad(res, "Something went wrong talking to Fellow's service.", 502);
  };
  /** Your own recipe (only its owner saves or sends its profile). */
  const ownRecipe = (req: express.Request) => db.prepare("SELECT * FROM recipes WHERE id=? AND userId=?").get(Number(req.params.id), uidOf(req)) as any;
  const aidenOf = (row: any): RecipeAiden | null => { try { return row.aidenProfile ? JSON.parse(row.aidenProfile) : null; } catch { return null; } };
  const store = (id: number, a: RecipeAiden | null) => db.prepare("UPDATE recipes SET aidenProfile=?, updatedAt=? WHERE id=?").run(a ? JSON.stringify(a) : null, nowIso(), id);
  const recipeOut = (id: number) => recipeRow(db.prepare("SELECT * FROM recipes WHERE id=?").get(id));

  /** Save a recipe's Aiden profile (nothing is sent). A changed profile keeps its link and Aiden: Send updates them. */
  r.put("/recipes/:id/aiden", (req, res) => {
    const row = ownRecipe(req);
    if (!row) return bad(res, "Recipe not found", 404);
    if (req.body?.profile === null) { store(row.id, null); return res.json(recipeOut(row.id)); }
    const profile = cleanAidenProfile(req.body?.profile);
    const problems = aidenProblems(profile);
    if (problems.length) return bad(res, problems[0]);
    const fromRecipe = typeof req.body?.fromRecipe === "string" ? req.body.fromRecipe.slice(0, 5000) : null;
    const before = aidenOf(row);
    // An imported brew.link comes with its link (only a brew.link address is kept).
    const imported = typeof req.body?.link === "string" && brewLinkId(req.body.link) ? brewLinkUrl(brewLinkId(req.body.link)!) : null;
    const changed = !before || JSON.stringify(before.profile) !== JSON.stringify(profile);
    store(row.id, {
      ...(before ?? {}), profile, fromRecipe: fromRecipe ?? before?.fromRecipe ?? null,
      ...(imported && !before?.link ? { link: imported, stale: false } : changed && before?.link ? { stale: true } : {}),
    } as RecipeAiden);
    res.json(recipeOut(row.id));
  });

  /* ---------- your Fellow account (secrets.json, write-only) ---------- */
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
    try {
      const devices = await fellowDevices(uidOf(req), { email, password });
      setFellowAccount(uidOf(req), { email, password });
      res.json({ connected: true, email, devices });
    } catch (e) { fellowFail(res, e); }
  });
  r.delete("/aiden/account", (req, res) => {
    setFellowAccount(uidOf(req), null);
    res.json({ connected: false, email: null });
  });
  r.post("/aiden/account/test", async (req, res) => {
    try { res.json({ devices: await fellowDevices(uidOf(req)) }); } catch (e) { fellowFail(res, e); }
  });

  /** Send a recipe's saved profile to your Aiden and get its brew.link (one at a time per person). */
  const sending = new Set<number>();
  r.post("/aiden/recipes/:id/send", async (req, res) => {
    const uid = uidOf(req);
    const row = ownRecipe(req);
    if (!row) return bad(res, "Recipe not found", 404);
    const a = aidenOf(row);
    if (!a?.profile) return bad(res, "Save the Aiden profile first.");
    const problems = aidenProblems(a.profile);
    if (problems.length) return bad(res, problems[0]);
    if (sending.has(uid)) return bad(res, "Already sending a profile. Wait for it to finish.", 429);
    sending.add(uid);
    try {
      const out = await sendProfile(uid, a.profile, a);
      // Read again: the profile may have been edited while Fellow answered; only the link and device are new.
      const now = aidenOf(ownRecipe(req)) ?? a;
      const { stale: _s, ...rest } = now as RecipeAiden & { stale?: boolean };
      store(row.id, { ...rest, link: out.link, deviceId: out.deviceId, deviceProfileId: out.deviceProfileId, sentAt: nowIso(), ...(JSON.stringify(now.profile) !== JSON.stringify(a.profile) ? { stale: true } : {}) } as RecipeAiden);
      res.json({ recipe: recipeOut(row.id), deviceName: out.deviceName });
    } catch (e) { fellowFail(res, e); }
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
