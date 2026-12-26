import { httpUrl } from "../shared/url.js";
import { strictElevation, tidyElevation } from "../shared/elevation.js";
import { coffeeWithComponents, summaryOf, tidyComponents, type Component } from "../shared/composition.js";
import { separateDecaffeination, type Decaffeination } from "../shared/decaffeination.js";
import { statedText } from "../shared/stash.js";
import { publicResearchUrl } from "./imports.js";
import express, { type Response } from "express";
import { type DB, nowIso } from "./db.js";
import { TastingSchema, AvoidSchema, CandidateSchema, researchComponents, type Candidate, firstError } from "./schemas.js";
import { addToInventory } from "./routes-brew.js";
import { applyMatchingRules, norm, type Dropped } from "./rules.js";
import { llmConfig, researchSupported, researchCandidates } from "./llm.js";
import { getSettings, setSettings } from "./settings.js";
import { PREF_SECTIONS } from "../shared/prefs.js";
import { currencyCode, type PriceFrom } from "../shared/money.js";
import { settlePrice } from "./rates.js";
import { loadTasteDefaults } from "./catalog.js";
import { uidOf } from "./auth.js";
import { visibleRows } from "./sharing.js";
import { tasteSummary, tasteProfileText, scoreCandidate, avoidSuggestions, describe } from "./taste.js";

const PICK_STATUSES = ["new", "saved", "passed", "tried"] as const;

/** A pick as the client sees it: its blend components parsed (null for a single origin or unreadable JSON). */
export function pickRow<T extends { components?: string | null; processMethod?: string | null; decaffeination?: Decaffeination | null } | undefined>(p: T): T & { components: Component[] | null; processMethod: string | null; decaffeination: Decaffeination | null } {
  let components: Component[] | null = null;
  try { const x = p?.components ? JSON.parse(p.components) : null; components = Array.isArray(x) && x.length >= 2 ? tidyComponents(x) : null; } catch { /* left as none */ }
  const process = components && components.length >= 2 ? summaryOf(components).processMethod : p?.processMethod;
  return { ...(p as any), ...separateDecaffeination(process, p?.decaffeination), components };
}

export function weekLabelFor(d = new Date()) {
  // Monday of the current week, local time.
  const x = new Date(d);
  const day = (x.getDay() + 6) % 7;
  x.setDate(x.getDate() - day);
  return `Week of ${x.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`;
}

function setRefresh(db: DB, uid: number, status: string, note: string) {
  db.prepare(`INSERT INTO discover_state (userId, lastRunAt, lastStatus, lastNote) VALUES (?, ?, ?, ?)
    ON CONFLICT(userId) DO UPDATE SET lastRunAt=excluded.lastRunAt, lastStatus=excluded.lastStatus, lastNote=excluded.lastNote`).run(uid, nowIso(), status, note);
}

export const refreshState = (db: DB, uid: number) =>
  (db.prepare("SELECT lastRunAt, lastStatus, lastNote FROM discover_state WHERE userId=?").get(uid) as any) ?? { lastRunAt: null, lastStatus: "never", lastNote: "" };

/** One person's rules (their tastings, avoids and preferences) against the household's stash. */
function ruleContext(db: DB, uid: number) {
  return {
    prefs: getSettings(db, uid).prefs,
    tastings: db.prepare("SELECT name, roaster FROM tastings WHERE userId=?").all(uid) as any[],
    avoids: db.prepare("SELECT name, roaster FROM avoids WHERE userId=?").all(uid) as any[],
    stash: visibleRows(db, uid, "stash", { cols: "name, roaster, finishedDate, openedDate" }).map((i: any) => ({
      ...i,
      status: i.finishedDate ? "finished" : i.openedDate ? "open" : "unopened",
    })),
  };
}

export interface RefreshResult {
  status: "published" | "nothing_to_publish" | "error";
  note: string;
  editionId?: number;
  kept: Candidate[];
  dropped: Dropped[];
  suggestions?: { name: string; roaster: string; outcome: "published" | "retained"; reason: string }[];
}

/** Apply the matching rules and publish an edition. Ranks: picks first (in given order), wildcard last. */
export function publishEdition(db: DB, uid: number, cands: Candidate[], weekLabel: string, seasonNote: string | null, source: string, opts: { rankByTaste?: boolean } = {}): RefreshResult {
  let { kept, dropped } = applyMatchingRules(cands, ruleContext(db, uid));
  // Entered candidates (no AI research) are ranked by the taste summary, each with its reason.
  if (opts.rankByTaste) {
    const s = tasteSummary(db, uid);
    const prefs = getSettings(db, uid).prefs;
    const anyPrefs = PREF_SECTIONS.some((sec) => prefs[sec].prefer.some((t) => t.on) || prefs[sec].avoid.some((t) => t.on));
    if (s.stage !== "popular" || anyPrefs) {
      const scored = kept.map((c, i) => ({ c, i, ...scoreCandidate(c, s, prefs) }));
      scored.sort((a, b) => (a.c.kind === "wildcard" ? 1 : 0) - (b.c.kind === "wildcard" ? 1 : 0) || b.score - a.score || a.i - b.i);
      kept = scored.map(({ c, reason }) => (reason && !(c.whyFit ?? "").includes(reason) ? { ...c, whyFit: [c.whyFit, reason].filter(Boolean).join(" ") } : c));
    }
  }
  if (kept.length === 0) {
    const note = `${source}: all ${cands.length} candidate${cands.length === 1 ? " was" : "s were"} dropped by the matching rules — nothing published.`;
    setRefresh(db, uid, "nothing_to_publish", note);
    return { status: "nothing_to_publish", note, kept, dropped };
  }
  // 2–3 ranked picks + one wildcard is the target shape; keep at most 6 total.
  const picks = kept.filter((c) => c.kind !== "wildcard");
  const wild = kept.filter((c) => c.kind === "wildcard");
  const ordered = [...picks.slice(0, wild.length ? 5 : 6), ...wild.slice(0, 1)].map((c) => coffeeWithComponents(c));
  const editionId = db.transaction(() => {
    const e = db.prepare("INSERT INTO board_editions (weekLabel, seasonNote, createdAt, userId) VALUES (?, ?, ?, ?)").run(weekLabel, seasonNote, nowIso(), uid);
    ordered.forEach((c, i) => {
      db.prepare(
        `INSERT INTO picks (editionId, rank, kind, name, roaster, origin, processMethod, decaffeination, tastingNotes, roastLevel, species, variety, producer, elevationLow, elevationHigh, components, priceAmount, priceCurrency, priceText, url, whyFit, brewTip, funkRisk, status, inventoryState, userId)
         VALUES (@editionId, @rank, @kind, @name, @roaster, @origin, @processMethod, @decaffeination, @tastingNotes, @roastLevel, @species, @variety, @producer, @elevationLow, @elevationHigh, @components, @priceAmount, @priceCurrency, @priceText, @url, @whyFit, @brewTip, @funkRisk, 'new', 'not_added', @uid)`,
      ).run({ uid,
        editionId: e.lastInsertRowid, rank: i + 1, kind: c.kind ?? "pick", name: c.name, roaster: c.roaster, origin: c.origin ?? null,
        ...separateDecaffeination(c.processMethod, c.decaffeination), tastingNotes: c.tastingNotes ?? null, roastLevel: c.roastLevel ?? null,
        species: c.species || null, variety: c.variety || null, producer: c.producer || null, ...tidyElevation(c.elevationLow, c.elevationHigh),
        components: c.components ? JSON.stringify(c.components) : null,
        priceAmount: c.priceAmount ?? null, priceCurrency: c.priceAmount == null ? null : c.priceCurrency ?? getSettings(db, uid).currency, priceText: c.priceText ?? null, url: httpUrl(c.url), whyFit: c.whyFit ?? null,
        brewTip: c.brewTip ?? null, funkRisk: c.funkRisk ?? null,
      });
    });
    return Number(e.lastInsertRowid);
  })();
  const extra = kept.length - ordered.length;
  const note =
    `${source}: published ${ordered.length} pick${ordered.length === 1 ? "" : "s"}` +
    (dropped.length ? `; dropped ${dropped.length} (${dropped.map((d) => `${d.candidate.name} — ${d.reason}`).join("; ")})` : "") +
    (extra > 0 ? `; ${extra} more passed the rules but didn't fit the board` : "") +
    (ordered.length < 4 ? ". Fewer than 4 picks this week." : ".");
  setRefresh(db, uid, "published", note);
  return { status: "published", note, editionId, kept: ordered, dropped };
}

/** One person's weekly refresh (cron or manual). */
export async function runRefresh(db: DB, uid: number, opts: { candidates?: Candidate[]; trigger: "manual" | "schedule" }, deps = { researchSupported, researchCandidates, llmConfig }): Promise<RefreshResult> {
  const weekLabel = weekLabelFor();
  let hadQueuedSuggestions = false;
  try {
    let cands = opts.candidates;
    const warnings: string[] = [];
    let seasonNote: string | null = null;
    let source = opts.trigger === "schedule" ? "Scheduled refresh" : "Manual refresh";
    const queued = (!cands || cands.length === 0)
      ? (db.prepare("SELECT id, data FROM refresh_candidates WHERE userId=? ORDER BY id").all(uid) as { id: number; data: string }[])
      : [];
    const queuedCandidates: Candidate[] = queued.map((r) => JSON.parse(r.data));
    hadQueuedSuggestions = queued.length > 0;
    if ((!cands || cands.length === 0) && deps.researchSupported()) {
      const latest = db.prepare("SELECT id FROM board_editions WHERE userId=? ORDER BY createdAt DESC, id DESC LIMIT 1").get(uid) as any;
      const prev = latest ? (db.prepare("SELECT name, roaster FROM picks WHERE editionId=?").all(latest.id) as any[]) : [];
      const ctx = ruleContext(db, uid);
      const fmt = (x: any) => `${x.name} (${x.roaster ?? "?"})`;
      const out = await deps.researchCandidates({
        weekLabel,
        palate: tasteProfileText(tasteSummary(db, uid), getSettings(db, uid)),
        tried: ctx.tastings.map(fmt),
        avoid: ctx.avoids.map(fmt),
        stash: ctx.stash.filter((s) => s.status !== "finished").map(fmt),
        previous: prev.map(fmt),
        seeds: await Promise.all(queuedCandidates.map(async ({ kind, name, roaster, origin, processMethod, decaffeination, roastLevel, tastingNotes, whyFit, url, components }) => ({ kind: kind ?? "pick", name, roaster, origin, processMethod, decaffeination, roastLevel, tastingNotes, whyFit, components, url: await publicResearchUrl(url) }))),
      });
      cands = out.candidates.map((c) => {
        const omitted: string[] = [];
        const components = researchComponents(c.components, (what) => omitted.push(what));
        const elevation = strictElevation(c.elevationLow, c.elevationHigh);
        if (!elevation) omitted.push("the elevation");
        // A price without a currency the page states is no price.
        const priceCurrency = c.priceAmount == null ? null : currencyCode(c.priceCurrency);
        const coffee = { ...c, priceAmount: priceCurrency ? c.priceAmount : null, priceCurrency, elevationLow: null, elevationHigh: null, ...elevation, components };
        const { dropped, components: cleaned } = coffeeWithComponents(coffee, true);
        if (dropped) omitted.push(dropped);
        if (omitted.length) warnings.push(`${c.name}: left out ${omitted.join(", ")}.`);
        // Preserve stated bag-level facts for matching alongside the cleaned component facts.
        return CandidateSchema.parse({ ...coffee, components: cleaned ?? (dropped ? null : components) });
      });
      seasonNote = out.seasonNote;
      source += ` (LLM research: ${deps.llmConfig().provider}${queued.length ? "; suggested coffees considered" : ""})`;
    } else if ((!cands || cands.length === 0) && queued.length) {
      cands = queuedCandidates;
      source += " (entered candidates)";
    }
    if (!cands || cands.length === 0) {
      const c = deps.llmConfig();
      const note = (c.researchSupported
        ? "No candidates came back from research — nothing published."
        : c.enabled
          ? `The ${c.provider} provider has no web search, so research is manual — add candidates on the Refresh tab, then run the refresh.`
          : `No AI provider is connected${c.problem ? ` (${c.problem})` : " (More → Settings → AI provider)"} and no candidates have been entered — add candidates on the Refresh tab, then run the refresh.`) + (queued.length ? " Your suggestions remain queued." : "");
      setRefresh(db, uid, "waiting_for_candidates", note);
      return { status: "nothing_to_publish", note, kept: [], dropped: [] };
    }
    const result = publishEdition(db, uid, cands, weekLabel, seasonNote, source, { rankByTaste: !source.includes("LLM research") });
    if (queued.length) {
      const same = (a: Candidate, b: Candidate) => !!norm(a.name) && !!norm(a.roaster) && norm(a.name) === norm(b.name) && norm(a.roaster) === norm(b.roaster);
      result.suggestions = queued.map((row, i) => {
        const suggestion = queuedCandidates[i];
        const published = result.kept.some((c) => same(c, suggestion));
        if (published && result.status === "published") {
          // Preserve edits made while research was running.
          const removed = db.prepare("DELETE FROM refresh_candidates WHERE userId=? AND id=? AND data=?").run(uid, row.id, row.data).changes > 0;
          return { name: suggestion.name, roaster: suggestion.roaster, outcome: removed ? "published" as const : "retained" as const, reason: removed ? "Added to the board." : "A matching coffee was added; your edited suggestion remains queued." };
        }
        const dropped = result.dropped.find((d) => same(d.candidate, suggestion));
        const considered = cands.some((c) => same(c, suggestion));
        return { name: suggestion.name, roaster: suggestion.roaster, outcome: "retained" as const, reason: dropped ? `Filtered: ${dropped.reason}.` : considered ? "Not added to the board; it may not have fit in the available slots." : "Not included in the research results." };
      });
      const retained = result.suggestions.filter((s) => s.outcome === "retained").length;
      const published = result.suggestions.length - retained;
      result.note += ` Suggestions: ${published} added to the board; ${retained} remain queued.`;
      if (published) result.note += ` Added: ${result.suggestions.filter((s) => s.outcome === "published").map((s) => `${s.name} (${s.roaster})`).join(", ")}.`;
      if (retained) result.note += ` ${result.suggestions.filter((s) => s.outcome === "retained").map((s) => `${s.name} (${s.roaster}): ${s.reason}`).join(" ")}`;
    }
    if (warnings.length) result.note += ` ${warnings.join(" ")}`;
    if (queued.length || warnings.length) setRefresh(db, uid, result.status, result.note);
    return result;
  } catch (e: any) {
    const note = `Refresh failed: ${e?.message ?? e}${hadQueuedSuggestions ? ". Your suggestions remain queued." : ""}`;
    setRefresh(db, uid, "error", note);
    return { status: "error", note, kept: [], dropped: [] };
  }
}

export function discoverRouter(db: DB) {
  const r = express.Router();
  const bad = (res: Response, msg: string, code = 400) => res.status(code).json({ error: msg });

  const editionWithPicks = (e: any) => ({
    ...e,
    picks: (db.prepare("SELECT * FROM picks WHERE editionId=? ORDER BY rank, id").all(e.id) as any[]).map(pickRow),
  });

  // A pick, tasting, avoid or candidate is only reachable by its owner.
  const myPick = (req: express.Request) => db.prepare("SELECT * FROM picks WHERE id=? AND userId=?").get(req.params.id, uidOf(req)) as any;

  r.get("/board", (req, res) => {
    const uid = uidOf(req);
    const latest = db.prepare("SELECT * FROM board_editions WHERE userId=? ORDER BY createdAt DESC, id DESC LIMIT 1").get(uid);
    const past = (db.prepare("SELECT * FROM board_editions WHERE userId=? ORDER BY createdAt DESC, id DESC").all(uid) as any[]).slice(1);
    res.json({
      latestEdition: latest ? editionWithPicks(latest) : null,
      pastEditions: past.map(editionWithPicks),
      refresh: refreshState(db, uid),
      llm: (({ provider, model, enabled, researchSupported, problem }) => ({ provider, model, enabled, researchSupported, problem }))(llmConfig()),
      candidates: (db.prepare("SELECT * FROM refresh_candidates WHERE userId=? ORDER BY id").all(uid) as any[]).map((c) => ({ id: c.id, ...JSON.parse(c.data) })),
    });
  });

  r.patch("/picks/:id", (req, res) => {
    const pick = myPick(req);
    if (!pick) return bad(res, "Pick not found", 404);
    const status = req.body?.status;
    if (!PICK_STATUSES.includes(status)) return bad(res, "Status must be new, saved, passed or tried.");
    let tasting = null;
    if (status === "tried") {
      const p = TastingSchema.safeParse({
        name: pick.name, roaster: pick.roaster, origin: pick.origin, processMethod: pick.processMethod,
        verdict: req.body?.verdict, notes: req.body?.notes ?? null,
      });
      if (!p.success) return bad(res, "Pick a verdict (loved, liked, not for me, disliked) to mark it tried.");
      const info = db
        .prepare("INSERT INTO tastings (name, roaster, origin, processMethod, verdict, notes, createdAt, userId) VALUES (@name, @roaster, @origin, @processMethod, @verdict, @notes, @createdAt, @uid)")
        .run({ ...p.data, uid: uidOf(req), origin: p.data.origin ?? null, processMethod: p.data.processMethod ?? null, roaster: p.data.roaster ?? null, notes: p.data.notes ?? null, createdAt: nowIso() });
      tasting = db.prepare("SELECT * FROM tastings WHERE id=?").get(info.lastInsertRowid);
    }
    db.prepare("UPDATE picks SET status=? WHERE id=?").run(status, pick.id);
    res.json({ pick: pickRow(db.prepare("SELECT * FROM picks WHERE id=?").get(pick.id) as any), tasting });
  });

  /** Add to inventory: calls addToInventory directly — same database, plain function call. */
  r.post("/picks/:id/add-to-inventory", async (req, res) => {
    const pick = myPick(req);
    if (!pick) return bad(res, "Pick not found", 404);
    db.prepare("UPDATE picks SET inventoryState='adding' WHERE id=?").run(pick.id);
    try {
      const listed = { price: pick.priceAmount as number | null, priceCurrency: pick.priceCurrency as string | null };
      await settlePrice(listed, getSettings(db, uidOf(req)).currency);
      const result = addToInventory(db, uidOf(req), {
        name: pick.name, roaster: pick.roaster, origin: pick.origin, processMethod: statedText(pick.processMethod), decaffeination: pick.decaffeination, tastingNotes: pick.tastingNotes,
        roastLevel: statedText(pick.roastLevel), priceAmount: listed.price, priceCurrency: listed.priceCurrency, priceFrom: (listed as { priceFrom?: PriceFrom }).priceFrom, priceText: pick.priceText, url: httpUrl(pick.url),
        species: pick.species, variety: pick.variety, producer: pick.producer, elevationLow: pick.elevationLow, elevationHigh: pick.elevationHigh,
        components: pickRow(pick).components,
      });
      db.prepare("UPDATE picks SET inventoryState='added' WHERE id=?").run(pick.id);
      res.json({ ...result, pick: pickRow(db.prepare("SELECT * FROM picks WHERE id=?").get(pick.id) as any) });
    } catch (e: any) {
      db.prepare("UPDATE picks SET inventoryState='not_added' WHERE id=?").run(pick.id);
      bad(res, `Couldn't add to inventory: ${e.message}`, 500);
    }
  });

  r.get("/tastings", (req, res) => res.json(db.prepare("SELECT * FROM tastings WHERE userId=? ORDER BY createdAt DESC, id DESC").all(uidOf(req))));
  r.post("/tastings", (req, res) => {
    const p = TastingSchema.safeParse(req.body);
    if (!p.success) return bad(res, firstError(p.error));
    const d = p.data;
    const info = db
      .prepare("INSERT INTO tastings (name, roaster, origin, processMethod, verdict, notes, createdAt, userId) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(d.name, d.roaster ?? null, d.origin ?? null, d.processMethod ?? null, d.verdict, d.notes ?? null, nowIso(), uidOf(req));
    res.json(db.prepare("SELECT * FROM tastings WHERE id=?").get(info.lastInsertRowid));
  });
  r.put("/tastings/:id", (req, res) => {
    const p = TastingSchema.safeParse(req.body);
    if (!p.success) return bad(res, firstError(p.error));
    const d = p.data;
    const result = db.prepare("UPDATE tastings SET name=?, roaster=?, origin=?, processMethod=?, verdict=?, notes=? WHERE id=? AND userId=?")
      .run(d.name, d.roaster ?? null, d.origin ?? null, d.processMethod ?? null, d.verdict, d.notes ?? null, req.params.id, uidOf(req));
    if (!result.changes) return bad(res, "Tasting not found", 404);
    res.json(db.prepare("SELECT * FROM tastings WHERE id=? AND userId=?").get(req.params.id, uidOf(req)));
  });
  r.delete("/tastings/:id", (req, res) => {
    db.prepare("DELETE FROM tastings WHERE id=? AND userId=?").run(req.params.id, uidOf(req));
    res.json({ ok: true });
  });

  r.get("/avoids", (req, res) => res.json(db.prepare("SELECT * FROM avoids WHERE userId=? ORDER BY id").all(uidOf(req))));
  r.post("/avoids", (req, res) => {
    const p = AvoidSchema.safeParse(req.body);
    if (!p.success) return bad(res, firstError(p.error));
    const d = p.data;
    const info = db.prepare("INSERT INTO avoids (name, roaster, origin, processMethod, reason, url, userId) VALUES (?, ?, ?, ?, ?, ?, ?)").run(d.name, d.roaster ?? null, d.origin ?? null, d.processMethod ?? null, d.reason ?? null, d.url ?? null, uidOf(req));
    res.json(db.prepare("SELECT * FROM avoids WHERE id=?").get(info.lastInsertRowid));
  });
  r.put("/avoids/:id", (req, res) => {
    const p = AvoidSchema.safeParse(req.body);
    if (!p.success) return bad(res, firstError(p.error));
    const d = p.data;
    const result = db.prepare("UPDATE avoids SET name=?, roaster=?, origin=?, processMethod=?, reason=?, url=? WHERE id=? AND userId=?")
      .run(d.name, d.roaster ?? null, d.origin ?? null, d.processMethod ?? null, d.reason ?? null, d.url ?? null, req.params.id, uidOf(req));
    if (!result.changes) return bad(res, "Avoid entry not found", 404);
    res.json(db.prepare("SELECT * FROM avoids WHERE id=? AND userId=?").get(req.params.id, uidOf(req)));
  });
  r.delete("/avoids/:id", (req, res) => {
    db.prepare("DELETE FROM avoids WHERE id=? AND userId=?").run(req.params.id, uidOf(req));
    res.json({ ok: true });
  });

  /** A typed price is in the household's currency today: written down, so it stays right if the setting changes. */
  const inCurrency = (c: Candidate, req: express.Request, was?: string | null): Candidate => ({ ...c, priceCurrency: c.priceAmount == null ? null : c.priceCurrency ?? was ?? getSettings(db, uidOf(req)).currency });

  /* Manual research step: queue candidates for the next refresh. */
  r.post("/candidates", (req, res) => {
    const p = CandidateSchema.safeParse(req.body);
    if (!p.success) return bad(res, firstError(p.error));
    const saved = inCurrency(p.data, req);
    const info = db.prepare("INSERT INTO refresh_candidates (data, createdAt, userId) VALUES (?, ?, ?)").run(JSON.stringify(saved), nowIso(), uidOf(req));
    res.json({ id: Number(info.lastInsertRowid), ...saved });
  });
  r.put("/candidates/:id", (req, res) => {
    const p = CandidateSchema.safeParse(req.body);
    if (!p.success) return bad(res, firstError(p.error));
    // Not said (an older client): the price stays in the currency it was saved in.
    const was = req.body?.priceCurrency !== undefined ? null : (db.prepare("SELECT json_extract(data,'$.priceCurrency') AS c FROM refresh_candidates WHERE id=? AND userId=? AND json_valid(data)").get(req.params.id, uidOf(req)) as { c: string | null } | undefined)?.c;
    const saved = inCurrency(p.data, req, was);
    const result = db.prepare("UPDATE refresh_candidates SET data=? WHERE id=? AND userId=?").run(JSON.stringify(saved), req.params.id, uidOf(req));
    if (!result.changes) return bad(res, "Candidate not found", 404);
    res.json({ id: Number(req.params.id), ...saved });
  });
  r.delete("/candidates/:id", (req, res) => {
    db.prepare("DELETE FROM refresh_candidates WHERE id=? AND userId=?").run(req.params.id, uidOf(req));
    res.json({ ok: true });
  });

  /** Refresh endpoint — manual button, or a host cron. Optional body: { candidates: [...] }. */
  r.post("/refresh", async (req, res) => {
    let cands: Candidate[] | undefined;
    if (Array.isArray(req.body?.candidates)) {
      const parsed = req.body.candidates.map((c: unknown) => CandidateSchema.safeParse(c));
      const badOne = parsed.findIndex((p: any) => !p.success);
      if (badOne >= 0) return bad(res, `Candidate ${badOne + 1}: ${firstError(parsed[badOne].error)}`);
      cands = parsed.map((p: any) => p.data);
    }
    const result = await runRefresh(db, uidOf(req), { candidates: cands, trigger: "manual" });
    res.status(result.status === "error" ? 500 : 200).json(result);
  });

  /** Your taste: what Brewlab has learned, the avoid rules, and suggestions. */
  r.get("/taste", (req, res) => {
    const s = tasteSummary(db, uidOf(req));
    const settings = getSettings(db, uidOf(req));
    res.json({
      rated: s.rated, stage: s.stage,
      likes: s.likes.map((a) => ({ ...a, text: describe(a) })),
      dislikes: s.dislikes.map((a) => ({ ...a, text: describe(a) })),
      coffees: s.coffees,
      suggestions: avoidSuggestions(db, uidOf(req), s, settings),
      defaults: loadTasteDefaults().prefs,
      palateNotes: settings.palateNotes,
      prompt: tasteProfileText(s, settings),
    });
  });
  /** Reset preferences: every section back to the built-in tags, all off (asked first in the app). */
  r.post("/prefs/reset", (req, res) => {
    res.json(setSettings(db, uidOf(req), { prefs: loadTasteDefaults().prefs, dismissedSuggestions: [] }));
  });
  r.post("/suggestions/:id", (req, res) => {
    const id = req.params.id;
    const s = getSettings(db, uidOf(req));
    const [section, tagId] = id.split(":");
    const tag = (PREF_SECTIONS as readonly string[]).includes(section) ? s.prefs[section as (typeof PREF_SECTIONS)[number]].exclude.find((t) => t.id === tagId) : undefined;
    if (!tag) return bad(res, "Unknown suggestion", 404);
    if (req.body?.accept) {
      const prefs = structuredClone(s.prefs);
      prefs[section as (typeof PREF_SECTIONS)[number]].exclude.find((t) => t.id === tagId)!.on = true;
      setSettings(db, uidOf(req), { prefs });
    }
    else setSettings(db, uidOf(req), { dismissedSuggestions: [...new Set([...s.dismissedSuggestions, id])] });
    res.json({ ok: true });
  });

  /** Dry run of the matching rules (no publish) — used by the UI to preview. */
  r.post("/rules/check", (req, res) => {
    const p = CandidateSchema.safeParse(req.body);
    if (!p.success) return bad(res, firstError(p.error));
    res.json(applyMatchingRules([p.data], ruleContext(db, uidOf(req))));
  });

  return r;
}
