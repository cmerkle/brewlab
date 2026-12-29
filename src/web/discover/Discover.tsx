import { currencyDecimals, fmtMoney } from "../../shared/money";
import { httpUrl } from "../../shared/url";
import { splitTags, statedText } from "../../shared/stash";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readElevation, type Elevation } from "../../shared/elevation";
import { blendWords, varietySuggestions, type Component } from "../../shared/composition";
import { decafWords, separateDecaffeination, type Decaffeination } from "../../shared/decaffeination";
import { BlendFields, DecaffeinationField, EMPTY_PART, formPart, type FormPart } from "../brew/Stash";
import { api, ApiError, type Avoid, type Edition, type Pick, type Tasting } from "../api";
import { useData, useDemo, useVocab, useElevation, ElevationInput, TagInput, ListTextInput, useUsedValues, asSuggestions, Field, ChoiceField, FullScreen, ErrorBox, UnitInput, fmtDate, confirmDiscard, CardHead, Info, Menu, useMoney, foundPriceNote } from "../ui";
import { Taste } from "./Taste";

interface Board {
  latestEdition: Edition | null;
  pastEditions: Edition[];
  refresh: { lastRunAt: string | null; lastStatus: string | null; lastNote: string | null };
  llm: { provider: string; model: string | null; enabled: boolean; researchSupported: boolean; problem: string | null };
  candidates: (Record<string, any> & { id: number })[];
}

const VERDICTS = [
  { id: "loved", label: "Loved" },
  { id: "liked", label: "Liked" },
  { id: "not_for_me", label: "Not for me" },
  { id: "disliked", label: "Disliked" },
];

export function Discover({ tab, at }: { tab: string; at?: string }) {
  const [board, setBoard] = useState<Board | null>(null);
  const load = useCallback(async () => setBoard(await api.get<Board>("/api/discover/board")), []);
  useEffect(() => {
    load();
  }, [load]);
  if (!board) return <p className="muted">Loading…</p>;
  if (tab === "tastings") return <Tastings />;
  // The avoid list lives on Taste ("Coffees to leave out"); old #/discover/avoid links land there too.
  if (tab === "taste" || tab === "avoid") return <Taste avoids={<Avoids scrollTo={at === "avoid"} />} />;
  if (tab === "refresh") return <Refresh board={board} reload={load} />;
  if (tab === "archive")
    return (
      <div className="stack">
        {board.pastEditions.length === 0 && <p className="muted">No past editions yet — they appear here once a newer board is published.</p>}
        {board.pastEditions.map((e) => <EditionView key={e.id} e={e} reload={load} past />)}
      </div>
    );
  return (
    <div className="stack">
      <RefreshStatus r={board.refresh} />
      {board.latestEdition ? <EditionView e={board.latestEdition} reload={load} /> : <NoBoard />}
    </div>
  );
}

/** Before the first board: when it comes and what shapes it. */
function NoBoard() {
  const { settings } = useData();
  return (
    <section className="card stack" data-testid="no-board">
      <h2>No board yet</h2>
      {settings.discoverEnabled ? (
        <p className="muted small">A new board arrives every Monday morning. It starts with popular picks and follows your taste once you've rated a few coffees in your stash and brew log.</p>
      ) : (
        <p className="muted small">The weekly board is off for you. Turn it on in Settings → AI &amp; Discover to get a new board every Monday morning.</p>
      )}
      <div className="row wrap">
        <a className="button primary" href="#/discover/refresh">Refresh now</a>
        <a className="button" href="#/discover/taste">Your taste</a>
      </div>
    </section>
  );
}

/** AI-written text: Markdown links become real links (http(s) only), a "([site](url))" citation becomes "(site)". */
export function LinkedText({ text }: { text: string }) {
  const out: (string | JSX.Element)[] = [];
  const re = /\[([^\]]+)\]\((\S+?)\)/g;
  let last = 0, m: RegExpExecArray | null, k = 0;
  while ((m = re.exec(text))) {
    out.push(text.slice(last, m.index));
    const href = httpUrl(m[2]);
    out.push(href ? <a key={k++} href={href} target="_blank" rel="noopener noreferrer">{m[1]}</a> : m[1]);
    last = m.index + m[0].length;
  }
  out.push(text.slice(last));
  return <>{out}</>;
}

function RefreshStatus({ r }: { r: Board["refresh"] }) {
  if (!r.lastRunAt) return null;
  return (
    <div className="refresh-status small inline-info" data-testid="refresh-status">
      <span>Refreshed {new Date(r.lastRunAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}{r.lastStatus && r.lastStatus !== "published" ? ` · ${r.lastStatus}` : ""}</span>
      {r.lastNote ? <Info about="the last refresh">{r.lastNote}</Info> : null}
    </div>
  );
}

function EditionView({ e, reload, past }: { e: Edition; reload: () => void; past?: boolean }) {
  return (
    <section className="edition" data-testid={`edition-${e.id}`}>
      <h2>{e.weekLabel}</h2>
      {e.seasonNote && <p className="season"><LinkedText text={e.seasonNote} /></p>}
      <div className="cards">
        {e.picks.map((p) => <PickCard key={p.id} p={p} reload={reload} compact={past} />)}
      </div>
    </section>
  );
}

/** On the one-line summary a "Not stated…" value reads as nonsense without its label, so it's left out,
 *  and a roast says it's a roast. */
const stated = statedText;
const roastText = (v: string | null | undefined) => { const r = stated(v); return r && !/roast/i.test(r) ? `${r} roast` : r; };

/** Species, variety, producer and elevation in one line ("Arabica · Gesha · Example Farm · 1,900–2,100 m"), or null. */
const coffeeLine = (c: { species?: string | null; variety?: string | null; producer?: string | null; elevationLow?: number | null; elevationHigh?: number | null; components?: Component[] | null }, fmt: (e: Elevation) => string | null) =>
  [blendWords(c), c.species, c.variety, c.producer, fmt({ elevationLow: c.elevationLow ?? null, elevationHigh: c.elevationHigh ?? null })].filter(Boolean).join(" · ") || null;

/** A listed price in its own currency, which is named when it isn't the household's ("CA$24"). */
const pickPrice = (n: number, currency: string | null | undefined, home: string) => fmtMoney(n, currency ?? home, { whole: true, named: currency != null && currency !== home });

function PickCard({ p, reload, compact }: { p: Pick; reload: () => void; compact?: boolean }) {
  const elev = useElevation(), money = useMoney();
  const { reload: reloadData, toast } = useData();
  const [inv, setInv] = useState(p.inventoryState);
  const [invMsg, setInvMsg] = useState<string | null>(null);
  const [trying, setTrying] = useState(false);
  const [verdict, setVerdict] = useState("");
  const [notes, setNotes] = useState("");
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => setInv(p.inventoryState), [p.inventoryState]);

  const add = async () => {
    setInv("adding");
    setInvMsg(null);
    try {
      const r = await api.post<{ added: boolean }>(`/api/discover/picks/${p.id}/add-to-inventory`);
      setInv("added");
      const msg = r.added ? "Added to your Stash as an unopened bag." : "Already in your Stash.";
      setInvMsg(msg);
      toast(msg);
      await reloadData(["bags"]);
      reload();
    } catch (e: any) {
      setInv("not_added"); // back to the button so it can be retried
      setInvMsg(`Couldn't add: ${e.message}`);
    }
  };
  const status = async (s: Pick["status"], extra: Record<string, unknown> = {}) => {
    setErr(null);
    try {
      await api.patch(`/api/discover/picks/${p.id}`, { status: s, ...extra });
      if (s === "tried") toast("Added to the tasting log");
      setTrying(false);
      reload();
    } catch (e: any) {
      setErr(e.message);
    }
  };
  return (
    <article className={`card pick ${p.kind}`} data-testid={`pick-${p.id}`}>
      <header>
        <span className="rank">#{p.rank}</span>
        <h3>{p.name}</h3>
        {p.kind === "wildcard" && <span className="tag wild">wildcard</span>}
        {p.status !== "new" && <span className={`tag st-${p.status}`}>{p.status}</span>}
      </header>
      <div className="muted">{[p.roaster, p.origin, stated(p.processMethod), decafWords(p.decaffeination), roastText(p.roastLevel), p.priceAmount != null ? pickPrice(p.priceAmount, p.priceCurrency, money.code) : null].filter(Boolean).join(" · ")}</div>
      {coffeeLine(p, elev.fmt) && <div className="muted small" data-testid="pick-coffee">{coffeeLine(p, elev.fmt)}</div>}
      {p.tastingNotes && <p className="pick-notes">{p.tastingNotes}</p>}
      {!compact && p.whyFit && <p className="small muted"><LinkedText text={p.whyFit} /></p>}
      {httpUrl(p.url) && <a className="small" href={httpUrl(p.url)!} target="_blank" rel="noreferrer noopener">Roaster page ↗</a>}
      <div className="row wrap card-actions">
        {inv === "added" ? (
          <span className="tag in-inv" data-testid="in-inventory">In your Stash</span>
        ) : (
          <button className="primary" disabled={inv === "adding"} onClick={add} data-testid="add-to-inventory">
            {inv === "adding" ? "Adding…" : "Add to Stash"}
          </button>
        )}
        {!compact && (
          <>
            {p.status !== "tried" && <button onClick={() => setTrying(true)}>Tried it</button>}
            <Menu label={`More actions for ${p.name}`} items={[
              ...(p.status !== "saved" ? [{ label: "Save for later", onClick: () => status("saved") }] : []),
              ...(p.status !== "passed" ? [{ label: "Pass", onClick: () => status("passed") }] : []),
              ...(p.status !== "new" ? [{ label: "Clear", onClick: () => status("new") }] : []),
            ]} />
          </>
        )}
      </div>
      {invMsg && <div className="small" role="status" data-testid="inv-msg">{invMsg}</div>}
      {trying && (
        <div className="tried-form">
          <Field label="Verdict" htmlFor={`v-${p.id}`}>
            <select id={`v-${p.id}`} value={verdict} onChange={(e) => setVerdict(e.target.value)}>
              <option value="">Choose…</option>
              {VERDICTS.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
            </select>
          </Field>
          <Field label="Notes" htmlFor={`n-${p.id}`}><textarea id={`n-${p.id}`} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          <div className="row"><button onClick={() => setTrying(false)}>Cancel</button><button className="primary" onClick={() => status("tried", { verdict, notes })}>Save to tasting log</button></div>
        </div>
      )}
      <ErrorBox error={err} />
    </article>
  );
}

function Tastings() {
  const vocab = useVocab();
  const [list, setList] = useState<Tasting[]>([]);
  const [f, setF] = useState({ name: "", roaster: "", origin: "", processMethod: "", verdict: "", notes: "" });
  const used = useUsedValues();
  const [err, setErr] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<Tasting | null>(null);
  const initial = useRef(JSON.stringify(f));
  const openEdit = (entry: Tasting) => {
    const values = { name: entry.name ?? "", roaster: entry.roaster ?? "", origin: entry.origin ?? "", processMethod: entry.processMethod ?? "", verdict: entry.verdict ?? "", notes: entry.notes ?? "" };
    initial.current = JSON.stringify(values);
    setF(values); setEditing(entry); setErr(null); setAdding(true);
  };
  const load = useCallback(async () => setList(await api.get<Tasting[]>("/api/discover/tastings")), []);
  useEffect(() => {
    load();
  }, [load]);
  const add = async () => {
    if (saving) return;
    setErr(null);
    setSaving(true);
    try {
      if (editing) await api.put(`/api/discover/tastings/${editing.id}`, f);
      else await api.post("/api/discover/tastings", f);
      setF({ name: "", roaster: "", origin: "", processMethod: "", verdict: "", notes: "" });
      await load();
      setAdding(false);
      setEditing(null);
    } catch (e: any) {
      setErr(e.message);
    } finally { setSaving(false); }
  };
  const close = () => { if (saving || !confirmDiscard(JSON.stringify(f) !== initial.current)) return; setAdding(false); setEditing(null); setErr(null); setF({ name: "", roaster: "", origin: "", processMethod: "", verdict: "", notes: "" }); };
  return (
    <div className="stack">
      {list.length === 0 && <p className="muted small">No coffees in your tasting log yet.</p>}
      <ul className="cards card-list" data-testid="tasting-log">
        {list.map((t) => (
          <li key={t.id} className="card">
            <header><h3>{t.name}</h3><span className={`verdict ${t.verdict}`}>{VERDICTS.find((v) => v.id === t.verdict)?.label ?? t.verdict}</span></header>
            <div className="muted small">{[t.roaster, t.origin, t.processMethod].filter(Boolean).join(" · ")} · {fmtDate(t.createdAt)}</div>
            {t.notes && <p className="small">{t.notes}</p>}
            <div className="row wrap"><button className="small-btn" onClick={() => openEdit(t)}>Edit</button><button className="small-btn danger" onClick={async () => { if (confirm(`Remove ${t.name} from the tasting log?`)) { await api.del(`/api/discover/tastings/${t.id}`); load(); } }}>Remove</button></div>
          </li>
        ))}
      </ul>
      <button className="primary" onClick={() => { initial.current = JSON.stringify(f); setAdding(true); }}>Log a coffee</button>
      {adding && <FullScreen title={editing ? "Edit tasting" : "Log a coffee"} onClose={close} footer={<div className="row"><button onClick={close}>Cancel</button><button className="primary grow" onClick={add} disabled={saving}>{saving ? "Saving…" : editing ? "Save changes" : "Add to tasting log"}</button></div>}>
        <div className="stack grouped" data-testid="tasting-form">
        <div className="group">
          <Field label="Coffee" htmlFor="t-name"><ListTextInput single id="t-name" value={f.name} suggestions={asSuggestions(used?.coffees)} onChange={(v) => setF({ ...f, name: v })} /></Field>
          <Field label="Roaster" htmlFor="t-roaster"><ListTextInput single id="t-roaster" value={f.roaster} suggestions={asSuggestions(used?.roasters)} onChange={(v) => setF({ ...f, roaster: v })} /></Field>
          <ChoiceField id="t-origin" label="Origin" value={f.origin} options={vocab.origins} onChange={(v) => setF((x) => ({ ...x, origin: v }))} />
          <ChoiceField id="t-proc" label="Process" value={f.processMethod} options={vocab.processes} onChange={(v) => setF((x) => ({ ...x, processMethod: v }))} />
        </div>
        <div className="group">
        <Field label="Verdict" htmlFor="t-verdict">
          <select id="t-verdict" value={f.verdict} onChange={(e) => setF({ ...f, verdict: e.target.value })}>
            <option value="">Choose…</option>{VERDICTS.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
          </select>
        </Field>
        <Field label="Notes" htmlFor="t-notes"><textarea id="t-notes" rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        </div>
        <ErrorBox error={err} />
        </div>
      </FullScreen>}
    </div>
  );
}

function Avoids({ scrollTo }: { scrollTo?: boolean } = {}) {
  const vocab = useVocab();
  const [list, setList] = useState<Avoid[]>([]);
  const [f, setF] = useState({ name: "", roaster: "", origin: "", processMethod: "", reason: "", url: "" });
  const used = useUsedValues();
  const [err, setErr] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<Avoid | null>(null);
  const initial = useRef(JSON.stringify(f));
  const openEdit = (entry: Avoid) => {
    const values = { name: entry.name ?? "", roaster: entry.roaster ?? "", origin: entry.origin ?? "", processMethod: entry.processMethod ?? "", reason: entry.reason ?? "", url: entry.url ?? "" };
    initial.current = JSON.stringify(values);
    setF(values); setEditing(entry); setErr(null); setAdding(true);
  };
  const load = useCallback(async () => setList(await api.get<Avoid[]>("/api/discover/avoids")), []);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    if (scrollTo) document.getElementById("avoid-heading")?.scrollIntoView({ block: "start" });
  }, [scrollTo]);
  const add = async () => {
    if (saving) return;
    setErr(null);
    setSaving(true);
    try {
      if (editing) await api.put(`/api/discover/avoids/${editing.id}`, f);
      else await api.post("/api/discover/avoids", f);
      setF({ name: "", roaster: "", origin: "", processMethod: "", reason: "", url: "" });
      await load();
      setAdding(false);
      setEditing(null);
    } catch (e: any) {
      setErr(e.message);
    } finally { setSaving(false); }
  };
  const close = () => { if (saving || !confirmDiscard(JSON.stringify(f) !== initial.current)) return; setAdding(false); setEditing(null); setErr(null); setF({ name: "", roaster: "", origin: "", processMethod: "", reason: "", url: "" }); };
  return (
    <section className="stack avoid-section" aria-labelledby="avoid-heading" data-testid="avoid-section">
      <h2 id="avoid-heading">Coffees to leave out</h2>
      <p className="muted small">Particular coffees the board never suggests again. To leave out a whole kind of coffee, use Do not include above.</p>
      {list.length === 0 && <p className="muted small">Your avoid list is empty.</p>}
      <ul className="cards card-list" data-testid="avoid-list">
        {list.map((a) => (
          <li key={a.id} className="card">
            {/* Edit and Remove in ⋯, like recipes and bags. */}
            <header><h3>{a.name}</h3>
              <Menu label={`More actions for ${a.name}`} items={[
                { label: "Edit", onClick: () => openEdit(a) },
                { label: "Remove", danger: true, onClick: async () => { if (confirm(`Remove ${a.name} from the avoid list?`)) { await api.del(`/api/discover/avoids/${a.id}`); load(); } } },
              ]} /></header>
            {(a.roaster || a.origin || a.processMethod) && <div className="muted small">{[a.roaster, a.origin, a.processMethod].filter(Boolean).join(" · ")}</div>}
            {a.reason && <p className="small">{a.reason}</p>}
            {httpUrl(a.url) && <a className="small" href={httpUrl(a.url)!} target="_blank" rel="noreferrer noopener">Link ↗</a>}
          </li>
        ))}
      </ul>
      <div className="row"><button onClick={() => { initial.current = JSON.stringify(f); setAdding(true); }}>Add to avoid list</button></div>
      {adding && <FullScreen title={editing ? "Edit avoid entry" : "Add to avoid list"} onClose={close} footer={<div className="row"><button onClick={close}>Cancel</button><button className="primary grow" onClick={add} disabled={saving}>{saving ? "Saving…" : editing ? "Save changes" : "Add to avoid list"}</button></div>}>
        <div className="stack grouped" data-testid="avoid-form">
        <div className="group">
          <Field label="Coffee" htmlFor="a-name"><ListTextInput single id="a-name" value={f.name} suggestions={asSuggestions(used?.coffees)} onChange={(v) => setF({ ...f, name: v })} /></Field>
          <Field label="Roaster" htmlFor="a-roaster"><ListTextInput single id="a-roaster" value={f.roaster} suggestions={asSuggestions(used?.roasters)} onChange={(v) => setF({ ...f, roaster: v })} /></Field>
          <ChoiceField id="a-origin" label="Origin" value={f.origin} options={vocab.origins} onChange={(v) => setF((x) => ({ ...x, origin: v }))} />
          <ChoiceField id="a-proc" label="Process" value={f.processMethod} options={vocab.processes} onChange={(v) => setF((x) => ({ ...x, processMethod: v }))} />
        </div>
        <div className="group">
        <Field label="Reason" htmlFor="a-reason"><textarea id="a-reason" rows={2} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
        <Field label="Link" htmlFor="a-url"><input id="a-url" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} /></Field>
        </div>
        <ErrorBox error={err} />
        </div>
      </FullScreen>}
    </section>
  );
}

const EMPTY_CAND = {
  kind: "pick", name: "", roaster: "", origin: "", processMethod: "", tastingNotes: "", roastLevel: "",
  decaffeination: null as Decaffeination | null,
  species: "", variety: "", producer: "", elevationLow: null as number | null, elevationHigh: null as number | null,
  priceAmount: null as number | null, /** Null = the household's. */ priceCurrency: null as string | null, url: "", whyFit: "",
  /** A blend's component cards, as typed (the bag editor's); empty = a single origin. */
  components: [] as FormPart[],
};

function Refresh({ board, reload }: { board: Board; reload: () => void }) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<(Record<string, any> & { id: number }) | null>(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<any>(null);
  const run = async () => {
    setRunning(true);
    setResult(null);
    try {
      setResult(await api.post("/api/discover/refresh"));
    } catch (e: any) {
      setResult(e instanceof ApiError && e.body?.status === "error" ? e.body : { status: "error", note: e.message, dropped: [], kept: [] });
    } finally {
      setRunning(false);
      reload();
    }
  };
  return (
    <div className="stack">
      <RefreshStatus r={board.refresh} />
      <section className="card">
        <CardHead title="Weekly refresh" level={3} sub="Runs automatically on Mondays around 8 a.m." info={<>{board.llm.researchSupported
            ? `Research runs on ${board.llm.provider} (${board.llm.model}): it checks roasters' own pages, considers your suggested coffees alongside its own discoveries, then applies the matching rules and publishes.`
            : `${board.llm.problem ? `LLM setup problem: ${board.llm.problem} ` : board.llm.enabled ? `The ${board.llm.provider} provider has no web search, so research is manual. ` : "No AI provider is connected (More → Settings → AI provider), so research is manual. "}Enter candidates below; the refresh drops anything tried, on the avoid list, already in the stash, or matching a switched-on "Do not include" tag (Your taste), ranks the rest by your ratings and publishes them.`}
        </>} />
        {board.llm.problem && <p className="note">LLM setup problem: {board.llm.problem}</p>}
        <button className="primary" onClick={run} disabled={running}>{running ? "Refreshing…" : "Run refresh now"}</button>
        {result && (
          <div className={result.status === "published" ? "ok-box" : result.status === "error" ? "error" : "note"} role="status" data-testid="refresh-result">
            <strong>{result.status}</strong> — {result.note}
            {result.suggestions?.length > 0 && <ul className="small">{result.suggestions.map((s: any, i: number) => <li key={i}><strong>{s.name}</strong> ({s.roaster}): {s.reason}</li>)}</ul>}
            {result.dropped?.length > 0 && (
              <ul className="small">{result.dropped.map((d: any, i: number) => <li key={i}>Dropped <strong>{d.candidate.name}</strong> ({d.candidate.roaster}): {d.reason}</li>)}</ul>
            )}
          </div>
        )}
      </section>
      <section className="stack" aria-label="Candidates waiting for the next refresh">
        <h3>Suggested coffees for the next refresh ({board.candidates.length})</h3>
        <p className="muted small">{board.llm.researchSupported ? "Research considers these as leads; adding one doesn't guarantee it will appear on the board. Suggestions not added stay here." : "Without AI web search, these are the candidates for your next refresh. Those not added stay here."}</p>
        {board.candidates.length === 0 ? <p className="muted small">No candidates waiting yet.</p> : (
          <div className="cards" data-testid="candidates">
            {board.candidates.map((c) => <CandidateCard key={c.id} candidate={c} reload={reload} onEdit={() => setEditing(c)} />)}
          </div>
        )}
        <button className="primary" onClick={() => setAdding(true)}>Add candidate</button>
      </section>
      {adding && <CandidateForm onClose={() => setAdding(false)} onSaved={async () => { await reload(); setAdding(false); }} />}
      {editing && <CandidateForm candidate={editing} onClose={() => setEditing(null)} onSaved={async () => { await reload(); setEditing(null); }} />}
    </div>
  );
}


/** A queued candidate is not yet a ranked pick, but uses the same visual language. */
function CandidateCard({ candidate: c, reload, onEdit }: { candidate: Record<string, any> & { id: number }; reload: () => void; onEdit: () => void }) {
  const { act } = useData();
  const elev = useElevation(), money = useMoney();
  return <article className={`card pick ${c.kind}`} data-testid={`candidate-${c.id}`}>
    <header><h3>{c.name}</h3>{c.kind === "wildcard" && <span className="tag wild">wildcard</span>}</header>
    <div className="muted">{c.roaster}{c.origin ? ` · ${c.origin}` : ""}</div>
    <dl className="facts"><div><dt>Process</dt><dd>{c.processMethod || "—"}</dd></div>{decafWords(c.decaffeination) && <div><dt>Decaffeination</dt><dd>{decafWords(c.decaffeination)}</dd></div>}<div><dt>Roast</dt><dd>{c.roastLevel || "—"}</dd></div><div><dt>Price</dt><dd>{c.priceAmount != null ? pickPrice(c.priceAmount, c.priceCurrency, money.code) : "—"}</dd></div></dl>
    {coffeeLine(c as Pick, elev.fmt) && <div className="muted small">{coffeeLine(c as Pick, elev.fmt)}</div>}
    {c.tastingNotes && <p><strong>Notes:</strong> {c.tastingNotes}</p>}
    {c.whyFit && <p className="small"><strong>Why it fits:</strong> <LinkedText text={c.whyFit} /></p>}
    {httpUrl(c.url) && <a className="small" href={httpUrl(c.url)!} target="_blank" rel="noreferrer noopener">Roaster page ↗</a>}
    <div className="row wrap"><button className="small-btn" onClick={onEdit}>Edit</button><button className="small-btn danger" onClick={() => act(async () => { await api.del(`/api/discover/candidates/${c.id}`); reload(); }, "Candidate removed")}>Remove</button></div>
  </article>;
}

function CandidateForm({ candidate, onClose, onSaved }: { candidate?: Record<string, any> & { id: number }; onClose: () => void; onSaved: () => Promise<void> }) {
  const vocab = useVocab();
  const used = useUsedValues();
  const { bags } = useData();
  const money = useMoney();
  const varieties = useMemo(() => varietySuggestions(bags, vocab.varieties), [bags, vocab.varieties]);
  const noteSuggestions = useMemo(() => [...new Set([...bags.flatMap((b) => b.tastingNotes ?? []), ...vocab.tastingNotes])], [bags, vocab.tastingNotes]);
  const [f, setF] = useState(() => {
    if (!candidate) return EMPTY_CAND;
    const processing = separateDecaffeination(candidate.processMethod, candidate.decaffeination);
    return { ...EMPTY_CAND, ...Object.fromEntries(Object.keys(EMPTY_CAND).map((k) => [k, candidate[k] ?? (EMPTY_CAND as any)[k]])),
      decaffeination: processing.decaffeination, processMethod: processing.processMethod ?? "",
      components: Array.isArray(candidate.components) ? (candidate.components as Component[]).map(formPart) : [] };
  });
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof EMPTY_CAND, v: any) => setF((x) => ({ ...x, [k]: v }));
  const [link, setLink] = useState("");
  const currentLink = useRef(link);
  currentLink.current = link;
  const [fetching, setFetching] = useState(false);
  const [linkMsg, setLinkMsg] = useState<{ ok: boolean; text: string; aiFields?: string[] } | null>(null);
  const [rateLimited, setRateLimited] = useState(false);
  const [productText, setProductText] = useState("");
  const initial = useRef(JSON.stringify(f));
  const close = () => { if (!saving && confirmDiscard(JSON.stringify(f) !== initial.current || Boolean(link || productText))) onClose(); };
  const demo = useDemo(); // the online demo doesn't fetch other sites
  const fromLink = async (fromText = false) => {
    const before = f;
    const requestedLink = link;
    setFetching(true);
    setLinkMsg(null);
    try {
      const r = await api.post<{ found: boolean; message: string; rateLimited?: boolean; aiFields?: string[]; draft?: Record<string, any> }>(fromText ? "/api/import/text" : "/api/import/link", fromText ? { text: productText } : { url: requestedLink });
      if (currentLink.current !== requestedLink) { setLinkMsg({ ok: false, text: "The link changed while fetching. Fetch the new link to fill its details." }); return; }
      if (!fromText) setRateLimited(Boolean(r.rateLimited));
      setF((x) => {
        const n = { ...x }, d = r.found ? r.draft : undefined;
        for (const k of ["name", "roaster", "origin", "tastingNotes", "roastLevel", "species", "variety", "producer"] as const)
          if (d?.[k] != null && x[k] === before[k]) n[k] = String(d[k]);
        const processing = separateDecaffeination(d?.processMethod, d?.decaffeination);
        if (processing.processMethod && x.processMethod === before.processMethod) n.processMethod = processing.processMethod;
        if (processing.decaffeination && x.decaffeination === before.decaffeination) n.decaffeination = processing.decaffeination;
        // The importer gives elevation as the page's text ("1,900 masl"): read as metres, like the bag editor (only a plain number).
        const e = d?.elevation != null ? readElevation(String(d.elevation)) : null;
        if (e?.elevationLow != null && x.elevationLow === before.elevationLow && x.elevationHigh === before.elevationHigh) { n.elevationLow = e.elevationLow; n.elevationHigh = e.elevationHigh; }
        if (d?.price != null && d.priceCurrency === money.code && x.priceAmount === before.priceAmount) { n.priceAmount = d.price; n.priceCurrency = money.code; }
        if (x.url === before.url && httpUrl(d?.url ?? requestedLink)) n.url = d?.url ?? requestedLink;
        return n;
      });
      // A candidate has no notes: wording the page used for elevation that isn't a plain number is shown, not lost silently.
      const elevWords = r.found && r.draft?.elevation != null ? readElevation(String(r.draft.elevation)) : null;
      const elevLine = elevWords?.note ? ` The page says the elevation is "${String(r.draft!.elevation).trim()}"${elevWords.elevationLow != null ? ", filled in as a number" : ", which isn't a plain number, so it isn't filled in"}.` : "";
      setLinkMsg({ ok: r.found, text: r.message + elevLine + (r.found && foundPriceNote(r.draft, money.code) ? ` ${foundPriceNote(r.draft, money.code)}` : ""), aiFields: r.aiFields });
    } catch (e: any) {
      setLinkMsg({ ok: false, text: e.message });
    } finally {
      setFetching(false);
    }
  };
  const addCand = async () => {
    if (saving) return;
    setErr(null);
    setSaving(true);
    try {
      // A blend's cards as components (a blend's own origin, process … are worked out from them by the server).
      const body = { ...f, components: f.components.length >= 2 ? f.components : null };
      if (candidate) await api.put(`/api/discover/candidates/${candidate.id}`, { ...candidate, ...body });
      else await api.post("/api/discover/candidates", body);
      await onSaved();
    } catch (e: any) {
      setErr(e.message);
    } finally { setSaving(false); }
  };
  const t = (k: keyof typeof EMPTY_CAND, label: string, area = false) => (
    <Field label={label} htmlFor={`c-${k}`}>
      {area ? <textarea id={`c-${k}`} rows={2} value={(f as any)[k]} onChange={(e) => set(k, e.target.value)} />
        : <input id={`c-${k}`} value={(f as any)[k]} onChange={(e) => set(k, e.target.value)} />}
    </Field>
  );
  return <FullScreen title={candidate ? "Edit candidate" : "Add candidate"} onClose={close}
    footer={<div className="row"><button onClick={close}>Cancel</button><button className="primary grow" onClick={addCand} disabled={saving}>{saving ? "Saving…" : candidate ? "Save candidate" : "Add candidate"}</button></div>}>
      <div className="stack form grouped" data-testid="candidate-form">
        {!demo && <div className="field panel">
          <label htmlFor="c-link">Fill from a roaster product link</label>
          <div className="row import-link-row">
            <input id="c-link" type="url" placeholder="https://roaster.example/products/coffee" value={link} onChange={(e) => setLink(e.target.value)} />
            <button onClick={() => fromLink()} disabled={!link || fetching}>{fetching ? "Fetching…" : "Fetch"}</button>
          </div>
          {linkMsg && <div className={linkMsg.ok ? "ok-box small" : "note"} role="status" data-testid="cand-link-result">{linkMsg.text}{linkMsg.aiFields?.length ? <p>AI web search reported: {linkMsg.aiFields.map((k) => ({ processMethod: "process", roastLevel: "roast level", tastingNotes: "tasting notes", amountG: "bag size", price: "USD price" } as Record<string, string>)[k] ?? k).join(", ")}. Changes you made while fetching were kept. Verify AI details against the product page{linkMsg.aiFields.includes("price") ? ", including currency and bag size" : ""}.</p> : null}{linkMsg.ok ? " Add why it fits yourself." : ""}</div>}
          {rateLimited && <><Field label="Product details copied from the page" htmlFor="c-product-text"><textarea id="c-product-text" rows={4} value={productText} onChange={(e) => setProductText(e.target.value)} maxLength={50000} /></Field><button type="button" onClick={() => fromLink(true)} disabled={!productText.trim() || fetching}>Fill from pasted details</button></>}
        </div>}
        <div className="group">
          <Field label="Coffee" htmlFor="c-name"><ListTextInput single id="c-name" value={f.name} maxLength={200} suggestions={asSuggestions(used?.coffees)} onChange={(v) => set("name", v)} /></Field>
          <Field label="Roaster" htmlFor="c-roaster"><ListTextInput single id="c-roaster" value={f.roaster} maxLength={200} suggestions={asSuggestions(used?.roasters)} onChange={(v) => set("roaster", v)} /></Field>
          <Field label="Roast level" htmlFor="c-roastLevel"><select id="c-roastLevel" value={f.roastLevel} onChange={(e) => set("roastLevel", e.target.value)}><option value="">Not set</option>{vocab.roastLevels.map((l) => <option key={l.id} value={l.label}>{l.label}</option>)}{f.roastLevel && !vocab.roastLevels.some((l) => l.label === f.roastLevel) && <option value={f.roastLevel}>{f.roastLevel}</option>}</select></Field>
        </div>
        {/* The coffee itself, like the bag editor's card (a blend's component cards too): carried to the board pick and into the Stash when it's added. */}
        {f.components.length >= 2 ? <><BlendFields prefix="c" parts={f.components} onChange={(c) => set("components", c)} varieties={varieties} producers={asSuggestions(used?.producers)}
          onSingle={(c) => setF((x) => ({ ...x, components: [], origin: c.origin, processMethod: c.processMethod, decaffeination: c.decaffeination ?? x.decaffeination, variety: c.variety, species: c.species, producer: c.producer, elevationLow: c.elevationLow, elevationHigh: c.elevationHigh }))} />
          <div className="group"><DecaffeinationField id="c-decaffeination" label="Decaffeination (whole blend)" value={f.decaffeination} onChange={(v) => set("decaffeination", v)} /></div></>
        : <><div className="group">
          <ChoiceField id="c-origin" label="Origin" value={f.origin} options={vocab.origins} onChange={(v) => set("origin", v)} />
          <ChoiceField id="c-processMethod" label="Process" value={f.processMethod} options={vocab.processes.filter((process) => !separateDecaffeination(process).decaffeination)} onChange={(v) => set("processMethod", v)} />
          <DecaffeinationField id="c-decaffeination" value={f.decaffeination} onChange={(v) => set("decaffeination", v)} />
          <ChoiceField id="c-species" label="Species" value={f.species} options={vocab.species} onChange={(v) => set("species", v)} />
          <Field label="Variety" htmlFor="c-variety"><ListTextInput id="c-variety" value={f.variety} maxLength={200} placeholder="e.g. Caturra, Castillo" suggestions={varieties} onChange={(v) => set("variety", v)} /></Field>
          <Field label="Producer" htmlFor="c-producer"><ListTextInput single id="c-producer" value={f.producer} maxLength={200} placeholder="Farm or person" suggestions={asSuggestions(used?.producers)} onChange={(v) => set("producer", v)} /></Field>
          <Field label="Elevation" htmlFor="c-elevationLow"><ElevationInput id="c-elevation" low={f.elevationLow} high={f.elevationHigh} onChange={(lo, hi) => setF((x) => ({ ...x, elevationLow: lo, elevationHigh: hi }))} /></Field>
        </div>
        <button type="button" className="blend-add" data-testid="c-make-blend" onClick={() => setF((x) => ({ ...x, decaffeination: null, components: [{ ...EMPTY_PART, origin: x.origin, processMethod: x.processMethod, decaffeination: x.decaffeination, variety: x.variety, species: x.species, producer: x.producer, elevationLow: x.elevationLow, elevationHigh: x.elevationHigh }, { ...EMPTY_PART }] }))}>Make it a blend (several origins)</button></>}
        <div className="group">
          <TagInput id="c-tastingNotes" label="Tasting notes" tags={splitTags(f.tastingNotes)} onChange={(t) => set("tastingNotes", t.join(", "))}
            suggestions={noteSuggestions} placeholder="e.g. strawberry, then Enter" />
        </div>
        <div className="group">
          <Field label="Price" htmlFor="c-price"><UnitInput unit={f.priceCurrency ?? money.code} id="c-price" value={f.priceAmount} onChange={(n) => set("priceAmount", n)} decimals={currencyDecimals(f.priceCurrency ?? money.code)} /></Field>
          {t("url", "Product link")}
        </div>
        <div className="group">
          {t("whyFit", "Why it fits", true)}
          <Field label="Kind" htmlFor="c-kind" info="Ranked picks appear first; at most one wildcard appears last. AI research considers your choice but may choose differently.">
            <select id="c-kind" value={f.kind} onChange={(e) => set("kind", e.target.value)}><option value="pick">Ranked pick</option><option value="wildcard">Wildcard</option></select>
          </Field>
        </div>
        <ErrorBox error={err} />
      </div>
    </FullScreen>;
}
