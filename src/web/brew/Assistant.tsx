import { useEffect, useRef, useState } from "react";
import { api, type Recipe } from "../api";
import { ErrorBox, FullScreen, confirmDiscard, useData } from "../ui";
import type { Method } from "../../shared/grind";
import type { Step } from "../../shared/brew";
import type { LibGear } from "../GearLibrary";
import { BrewForm, type AssistantBrewDraft } from "./BrewLog";
import { RecipeEditor } from "./Recipes";
import { GearEditor, type AssistantGearDraft } from "./Gear";
import { BagForm, type AssistantBagDraft } from "./Stash";
import { ScaleDialog, type BrewPlan } from "./ScaleDialog";
import { httpUrl } from "../../shared/url";
import { plainText } from "../../shared/assistant";

type RecipeDraft = { name: string | null; brewerId: string | null; grinderId: string | null; inventoryId: number | null; method: Method | null; roastLevel: string | null; doseG: number | null; waterG: number | null; tempC: number | null; grindSetting: number | null; notes: string | null; steps: Step[] };
type Actions = { draft: AssistantBrewDraft | null; recipeDraft: RecipeDraft | null; gearDraft: AssistantGearDraft | null; bagDraft: AssistantBagDraft | null };
type ActionKey = keyof Actions;
type Saved = { key: ActionKey; label: string; value: unknown };
type Source = { title: string; url: string };
type Message = { role: "user" | "assistant"; text: string; actions?: Actions; warnings?: string[]; sources?: Source[]; saved?: Saved };
type Editing = { [K in ActionKey]: { action: K; index: number; value: NonNullable<Actions[K]> } }[ActionKey];
const LABELS: Record<ActionKey, string> = { draft: "Review brew", recipeDraft: "Review recipe", gearDraft: "Review gear", bagDraft: "Review coffee" };
const SAVED: Record<ActionKey, string> = { draft: "Brew saved", recipeDraft: "Recipe saved", gearDraft: "Gear saved", bagDraft: "Coffee saved" };
const EXAMPLES = ["Log a brew", "Create a recipe", "Add coffee to my Stash", "Add a grinder"];
/** Enter sends only with a hardware keyboard; on a touch keyboard Enter is a new line and Send is the button. */
const enterSends = () => typeof matchMedia === "function" && matchMedia("(hover: hover) and (pointer: fine)").matches;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** The library entry a gear draft names, if any: the exact name (with or without the brand) first, then a containing one. */
export function libraryMatch(draft: AssistantGearDraft, items: LibGear[]): LibGear | null {
  const name = norm(draft.name ?? ""), full = norm(`${draft.brand ?? ""} ${draft.name ?? ""}`);
  if (name.length < 3) return null;
  const typed = items.filter((g) => !draft.type || draft.type === "other" || g.type === draft.type);
  const exact = typed.find((g) => [name, full].includes(norm(g.name)) || [name, full].includes(norm(`${g.brand ?? ""} ${g.name}`)));
  if (exact) return exact;
  const close = typed.filter((g) => { const n = norm(g.name); return n.length >= 4 && (full.includes(n) || n.includes(full)); });
  return close.length === 1 ? close[0] : null;
}

/** What a message carries back to the model: its text plus any draft, marked once saved so it isn't proposed again. */
function contextOf(m: Message): string {
  const open = m.actions && Object.values(m.actions).some(Boolean) ? `\nDraft for context: ${JSON.stringify(m.actions)}` : "";
  const saved = m.saved ? `\nSaved to Brewlab (${m.saved.label}): ${JSON.stringify(m.saved.value)}` : "";
  return `${m.text}${open}${saved}`.slice(0, 4000);
}

/** Conversation remains in memory; every proposed action opens the normal editor. */
/** `search`: web search is available (provider supports it and the setting is on). */
export function Assistant({ onClose, search = false }: { onClose: () => void; search?: boolean }) {
  const { reload, act } = useData();
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [brewing, setBrewing] = useState<BrewPlan | null>(null);
  const [library, setLibrary] = useState<LibGear[] | null>(null);
  const pending = useRef<AbortController | null>(null);
  // What was typed into each draft's editor ("<message>:<draft>"), so reopening it keeps those edits.
  const edits = useRef<Record<string, Record<string, any>>>({});
  const before = useRef<{ messages: Message[]; text: string } | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [messages, busy]);
  // The library is only needed once a gear draft arrives (to offer the cited entry instead of custom gear).
  const wantsLibrary = messages.some((m) => m.actions?.gearDraft);
  useEffect(() => { if (wantsLibrary && !library) api.get<{ gear: LibGear[] }>("/api/catalog").then((c) => setLibrary(c.gear), () => setLibrary([])); }, [wantsLibrary, library]);

  const send = async () => {
    const content = text.trim();
    if (!content || busy) return;
    const next: Message[] = [...messages, { role: "user", text: content }];
    before.current = { messages, text: content };
    setMessages(next); setText(""); setBusy(true); setError(null);
    const controller = new AbortController(); pending.current = controller;
    try {
      const result = await api.post<{ answer: string; warnings?: string[]; sources?: Source[] } & Actions>("/api/assistant", { messages: next.slice(-20).map((m) => ({ role: m.role, text: contextOf(m) })) }, controller.signal);
      if (!controller.signal.aborted) setMessages((current) => [...current, { role: "assistant", text: plainText(result.answer), warnings: result.warnings ?? [], sources: result.sources ?? [], actions: { draft: result.draft, recipeDraft: result.recipeDraft, gearDraft: result.gearDraft, bagDraft: result.bagDraft } }]);
    } catch (e: any) { if (!controller.signal.aborted) { setError(e.message); setMessages(messages); setText(content); } }
    finally { if (pending.current === controller) pending.current = null; if (!controller.signal.aborted) setBusy(false); }
  };
  /** Stop waiting: the provider call is cancelled and the message goes back into the box, the thread kept. */
  const stop = () => {
    pending.current?.abort(); pending.current = null;
    if (before.current) { setMessages(before.current.messages); setText(before.current.text); }
    setBusy(false);
    input.current?.focus();
  };
  /** Clear the thread (asks first): the drafts in it go too, saved ones are already in Brewlab. */
  const startOver = () => {
    if (!confirmDiscard(true, "Start a new conversation? This one isn't kept.")) return;
    setMessages([]); setError(null); setText(""); edits.current = {};
    input.current?.focus();
  };
  const close = () => {
    if (!confirmDiscard(messages.length > 0, "Close the assistant? This conversation isn't kept.")) return;
    pending.current?.abort(); onClose();
  };
  const markSaved = (index: number, key: ActionKey, value: unknown) =>
    setMessages((all) => all.map((m, i) => i === index && m.actions ? { ...m, actions: { ...m.actions, [key]: null }, saved: { key, label: SAVED[key], value } } : m));
  const keyOf = (e: Editing) => `${e.index}:${e.action}`;
  // What goes back to the model as saved is the form as you saved it, not the draft as proposed.
  const consumed = () => { if (editing) markSaved(editing.index, editing.action, edits.current[keyOf(editing)]?.f ?? editing.value); };
  const draftProps = editing ? { resume: edits.current[keyOf(editing)], onEdit: (state: Record<string, any>) => { edits.current[keyOf(editing)] = state; }, warnings: messages[editing.index]?.warnings } : {};
  const fromLibrary = (index: number, entry: LibGear) => act(async () => {
    await api.post("/api/gear/from-catalog", { catalogId: entry.id });
    await reload(["gear"]);
    markSaved(index, "gearDraft", { name: entry.name, fromLibrary: true });
  }, `Added ${entry.name}`);
  const pick = (example: string) => {
    setText(example);
    requestAnimationFrame(() => { const el = input.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } });
  };

  const recipe = editing?.action === "recipeDraft" ? editing.value : null;
  const initial: Partial<Recipe> | undefined = recipe ? { name: recipe.name ?? "", brewerId: recipe.brewerId, grinderId: recipe.grinderId, inventoryId: recipe.inventoryId, method: recipe.method, roastLevel: recipe.roastLevel, doseG: recipe.doseG ?? undefined, waterG: recipe.waterG ?? undefined, tempC: recipe.tempC, grindSetting: recipe.grindSetting, notes: recipe.notes, steps: recipe.steps } : undefined;
  const privacy = <details className="assistant-privacy small"><summary>What gets sent?</summary><p>Your last 20 messages, up to 100 visible coffees (your Stash first), gear items and recipes, and 30 recent brews are sent to your AI provider. Drafts are saved only when you choose Save. Conversations last only while open. {search ? "When your records don't cover something, the assistant may search the web; pages it used are listed under its answer." : "The assistant does not search the web."}</p></details>;
  return <>
    <FullScreen title="Brewlab assistant" onClose={close} footer={<div className="assistant-compose"><label className="sr-only" htmlFor="assistant-message">Message</label><textarea ref={input} id="assistant-message" rows={2} maxLength={4000} disabled={busy} enterKeyHint={enterSends() ? "send" : "enter"} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && enterSends()) { e.preventDefault(); void send(); } }} placeholder="Ask anything about your coffee…" />{busy ? <button type="button" onClick={stop}>Stop</button> : <button type="button" className="primary" disabled={!text.trim()} onClick={send}>Send</button>}</div>}>
      <div className="assistant-chat" data-testid="assistant" role="log" aria-live="polite" aria-label="Conversation">
        {!messages.length && <div className="assistant-welcome"><h3>What would you like to brew?</h3><p className="muted">Ask about your coffee or create a draft to review. Your messages and relevant Brewlab data go to your configured AI provider.</p><div className="chips">{EXAMPLES.map((s) => <button className="chip" type="button" key={s} onClick={() => pick(s)}>{s}</button>)}</div>{privacy}</div>}
        {messages.map((m, i) => {
          const gear = m.actions?.gearDraft, match = gear && library ? libraryMatch(gear, library) : null;
          return <div className={`assistant-message ${m.role}`} key={i}><span className="assistant-speaker">{m.role === "user" ? "You" : "Brewlab"}</span><div className="assistant-bubble">
            <div style={{ whiteSpace: "pre-wrap" }}>{m.text}</div>
            {!!m.sources?.length && <div className="assistant-sources small"><span className="muted">Sources</span><ul>{m.sources.map((x, j) => { const url = httpUrl(x.url); return url ? <li key={j}><a href={url} target="_blank" rel="noopener noreferrer">{x.title}</a></li> : null; })}</ul></div>}
            {!!m.warnings?.length && <ul className="assistant-warnings muted small">{m.warnings.map((w, j) => <li key={j}>{w}</li>)}</ul>}
            {match && <button className="assistant-review primary" onClick={() => fromLibrary(i, match)}>Add {match.name} from the library</button>}
            {m.actions && (Object.keys(LABELS) as ActionKey[]).filter((k) => m.actions?.[k]).map((k) => <button key={k} className="assistant-review" onClick={() => setEditing({ action: k, index: i, value: m.actions![k] } as Editing)}>{k === "gearDraft" && match ? "Review as custom gear" : LABELS[k]} →</button>)}
            {m.saved && <p className="assistant-saved small" role="status">✓ {m.saved.label}</p>}
          </div></div>;
        })}
        {busy && <div className="assistant-thinking">Thinking…{search ? " A web search can take a minute." : ""}</div>}
        {messages.length > 0 && <div className="row wrap assistant-tools">{privacy}<button type="button" className="link small" disabled={busy} onClick={startOver}>New conversation</button></div>}
        <ErrorBox error={error} /><div ref={end} />
      </div>
    </FullScreen>
    {editing?.action === "draft" && <BrewForm brew={null} draft={editing.value} onSaved={consumed} onClose={() => setEditing(null)} {...draftProps} />}
    {editing?.action === "recipeDraft" && initial && <RecipeEditor recipe={null} initial={initial} onSaved={consumed} onClose={() => setEditing(null)} onBrew={(plan) => { setEditing(null); setBrewing(plan); }} {...draftProps} />}
    {editing?.action === "gearDraft" && <GearEditor item={null} draft={editing.value} onSaved={consumed} onClose={() => setEditing(null)} {...draftProps} />}
    {editing?.action === "bagDraft" && <BagForm bag={null} draft={editing.value} onSaved={consumed} onClose={() => setEditing(null)} {...draftProps} />}
    {brewing && <ScaleDialog plan={brewing} startAtTimer onClose={() => setBrewing(null)} />}
  </>;
}
