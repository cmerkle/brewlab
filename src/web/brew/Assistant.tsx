import { Fragment, useEffect, useRef, useState } from "react";
import { api, opId, type Gear, type Recipe } from "../api";
import { ErrorBox, FullScreen, confirmDiscard, useData, useTemp } from "../ui";
import { localDay } from "../../shared/filters";
import type { Method } from "../../shared/grind";
import type { Step } from "../../shared/brew";
import type { LibGear } from "../GearLibrary";
import { BrewForm, type AssistantBrewDraft } from "./BrewLog";
import { RecipeEditor } from "./Recipes";
import { GearEditor, type AssistantGearDraft } from "./Gear";
import { BagForm, type AssistantBagDraft } from "./Stash";
import { WaterEditor, type AssistantWaterDraft } from "./Water";
import { ScaleDialog, type BrewPlan } from "./ScaleDialog";
import { InsideAssistant, type AskFocus } from "./askAssistant";
import { ACTION_TTL_MS, forgetConversation, loadConversation, saveConversation } from "./assistantStore";
import { useMe } from "../Auth";
import { httpUrl } from "../../shared/url";
import { plainText } from "../../shared/assistant";
import { grindFor } from "../grindui";

type RecipeDraft = { name: string | null; brewerId: string | null; grinderId: string | null; inventoryId: number | null; method: Method | null; roastLevel: string | null; doseG: number | null; waterG: number | null; tempC: number | null; grindSetting: number | null; notes: string | null; steps: Step[] };
/** Every draft can be new (editId null) or the changes for an existing item (null/empty = unchanged). */
type Drafts = {
  brews: (AssistantBrewDraft & { editId: number | null })[];
  recipes: (RecipeDraft & { editId: number | null })[];
  gear: (AssistantGearDraft & { editId: string | null })[];
  bags: (AssistantBagDraft & { editId: number | null })[];
  waters: (AssistantWaterDraft & { editId: number | null })[];
};
type Kind = keyof Drafts;
const KINDS: Kind[] = ["brews", "recipes", "gear", "bags", "waters"];
/** `opId` is given when the reply arrives: one per proposed action, reused only for a retry of that action. */
type Action = { type: "use_coffee" | "finish_bag"; bagId: number; grams: number | null; opId?: string };
const forModel = ({ opId: _, ...a }: Action) => a;
type Done = { label: string; value: unknown };
type Source = { title: string; url: string };
/** `at`: when a reply arrived (its action buttons are dropped from a kept conversation after `ACTION_TTL_MS`). */
type Message = { role: "user" | "assistant"; text: string; at?: number; drafts?: Drafts; actions?: Action[]; warnings?: string[]; sources?: Source[]; lookups?: string[]; done?: Record<string, Done> };
type Reply = Partial<Drafts> & { answer: string; warnings?: string[]; sources?: Source[]; lookups?: string[]; actions?: Action[] };
/** `template`: a gear draft opened as the library entry it names (its cited ranges filled in), saved from the library. */
type Editing = { kind: Kind; index: number; item: number; template?: Gear };
const NOUN: Record<Kind, string> = { brews: "brew", recipes: "recipe", gear: "gear", bags: "coffee", waters: "water" };
const SAVED: Record<Kind, string> = { brews: "Brew saved", recipes: "Recipe saved", gear: "Gear saved", bags: "Coffee saved", waters: "Water saved" };
const EXAMPLES = ["Log a brew", "Create a recipe", "Add coffee to my Stash", "Why was my last brew sour?"];
/** Enter sends only with a hardware keyboard; on a touch keyboard Enter is a new line and Send is the button. */
const enterSends = () => typeof matchMedia === "function" && matchMedia("(hover: hover) and (pointer: fine)").matches;
const keyOf = (kind: Kind | "action", item: number) => `${kind}:${item}`;
const hasValue = (v: unknown) => v != null && v !== "" && !(Array.isArray(v) && !v.length);
/** The fields a change draft sets (null/empty ones are left as they are). */
const only = (d: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.filter((k) => hasValue(d[k])).map((k) => [k, d[k]]));

/** The fields a change summary names, per kind, with how to show each value. */
const FIELDS: Record<Kind, [key: string, label: string, unit?: "g" | "temp" | "usd" | "time" | "text"][]> = {
  brews: [["coffee", "Coffee"], ["recipeName", "Recipe"], ["brewerName", "Brewer"], ["grinderName", "Grinder"], ["grindSetting", "Grind"], ["doseG", "Coffee", "g"], ["waterG", "Water", "g"],
    ["tempC", "Temperature", "temp"], ["totalTimeSec", "Total time", "time"], ["rating", "Rating"], ["tasteTags", "Tasted"], ["processTags", "Went"], ["notes", "Notes", "text"]],
  recipes: [["name", "Name"], ["coffee", "Coffee"], ["brewerName", "Brewer"], ["grinderName", "Grinder"], ["method", "Grind category"], ["roastLevel", "Roast"], ["grindSetting", "Grind"],
    ["doseG", "Coffee", "g"], ["waterG", "Water", "g"], ["tempC", "Temperature", "temp"], ["notes", "Notes", "text"]],
  gear: [["name", "Name"], ["type", "Type"], ["brand", "Brand"], ["details", "Details", "text"], ["units", "Units"], ["burrs", "Burrs"], ["defaultMethod", "Grind category"]],
  bags: [["name", "Name"], ["roaster", "Roaster"], ["origin", "Origin"], ["processMethod", "Process"], ["roastLevel", "Roast"], ["roastDate", "Roasted"], ["purchaseDate", "Bought"],
    ["tastingNotes", "Tasting notes"], ["amountG", "Bag size", "g"], ["price", "Price", "usd"], ["url", "Link", "text"], ["notes", "Notes", "text"]],
  waters: [["name", "Name"], ["volume", "Volume"], ["volumeUnit", "Volume unit"], ["notes", "Notes", "text"]],
};
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null) || ((a == null || a === "") && (b == null || b === ""));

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

/** What a message carries back to the model: its text plus drafts and actions still open, and what was saved or done. */
function contextOf(m: Message): string {
  const open = m.drafts ? Object.fromEntries(KINDS.map((k) => [k, m.drafts![k].filter((_, i) => !m.done?.[keyOf(k, i)])]).filter(([, v]) => (v as unknown[]).length)) : {};
  const actions = (m.actions ?? []).filter((_, i) => !m.done?.[keyOf("action", i)]).map(forModel);
  const parts = [m.text.trim() || "(no text)"];
  if (Object.keys(open).length || actions.length) parts.push(`Drafts for context: ${JSON.stringify({ ...open, ...(actions.length ? { actions } : {}) })}`);
  for (const d of Object.values(m.done ?? {})) parts.push(`Done in Brewlab (${d.label}): ${JSON.stringify(d.value)}`);
  if (m.sources?.length) parts.push(`Sources: ${m.sources.map((x) => x.url).join(" ")}`);
  return parts.join("\n").slice(0, 4000);
}

/** Conversation remains in memory; every draft opens the normal editor and every action is a button the person taps. */
/** `search`: web search is available (provider supports it and the setting is on); `about`: what it was opened from. */
export function Assistant({ onClose, search = false, about = null }: { onClose: () => void; search?: boolean; about?: AskFocus | null }) {
  const { reload, act, brews, recipes, gear, bags, water, settings } = useData();
  const temp = useTemp();
  // The last conversation continues (kept on this device for `assistantKeepDays`; 0 = only while open).
  const uid = useMe()?.me.user?.id ?? 1;
  const keepDays = settings.assistantKeepDays ?? 7;
  const [stored] = useState(() => {
    if (keepDays <= 0) { forgetConversation(uid); return null; }
    const c = loadConversation<Message, AskFocus>(uid, keepDays);
    if (!c) return null;
    let messages = c.messages, text = c.text ?? "";
    // A message sent just before the app closed, with no reply: back into the box to send again.
    if (messages.at(-1)?.role === "user") { text = text || messages.at(-1)!.text; messages = messages.slice(0, -1); }
    // Action buttons only while a retry can't apply them twice.
    messages = messages.map((m) => (m.actions?.length && Date.now() - (m.at ?? 0) > ACTION_TTL_MS ? { ...m, actions: [] } : m));
    return { ...c, messages, text };
  });
  const [continuedFrom] = useState(() => (stored?.messages.length ? stored.savedAt : null));
  const [messages, setMessages] = useState<Message[]>(() => stored?.messages ?? []);
  const [text, setText] = useState(() => stored?.text ?? "");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [focus, setFocus] = useState<AskFocus | null>(() => about ?? stored?.focus ?? null);
  // Asked about something else while open: that becomes the focus.
  const firstAbout = useRef(about);
  useEffect(() => { if (about !== firstAbout.current) { firstAbout.current = about; if (about) setFocus(about); } }, [about]);
  const [editing, setEditing] = useState<Editing | null>(null);
  /** Bumped by "Start over from the suggestion": the editor opens again from the draft itself. */
  const [restarts, setRestarts] = useState(0);
  const [brewing, setBrewing] = useState<BrewPlan | null>(null);
  const [library, setLibrary] = useState<LibGear[] | null>(null);
  const pending = useRef<AbortController | null>(null);
  // What was typed into each draft's editor ("<message>:<kind>:<item>"), so reopening it keeps those edits.
  const edits = useRef<Record<string, Record<string, any>>>(stored?.edits ?? {});
  /** Bumped when a draft's editor reports edits, so they're kept with the conversation. */
  const [editsChanged, setEditsChanged] = useState(0);
  useEffect(() => {
    if (keepDays <= 0) return;
    const t = setTimeout(() => saveConversation(uid, { messages, edits: edits.current, focus, text }), 300);
    return () => clearTimeout(t);
  }, [messages, focus, text, editsChanged, keepDays, uid]);
  /** Action buttons being run (no second tap), and each one's operation id, kept for a retry. */
  const [running, setRunning] = useState<Record<string, boolean>>({});
  const libraryOpening = useRef(false);
  const before = useRef<{ messages: Message[]; text: string } | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [messages, busy, status]);
  // The library is only needed once a new gear draft arrives (to offer the cited entry instead of custom gear).
  const wantsLibrary = messages.some((m) => m.drafts?.gear.some((g) => g.editId == null));
  useEffect(() => { if (wantsLibrary && !library) api.get<{ gear: LibGear[] }>("/api/catalog").then((c) => setLibrary(c.gear), () => setLibrary([])); }, [wantsLibrary, library]);

  const send = async () => {
    const content = text.trim();
    if (!content || busy) return;
    const next: Message[] = [...messages, { role: "user", text: content }];
    before.current = { messages, text: content };
    setMessages(next); setText(""); setBusy(true); setStatus(null); setError(null);
    const controller = new AbortController(); pending.current = controller;
    try {
      const { label: _l, ...about } = focus ?? ({} as AskFocus);
      const result = await api.stream<Reply>("/api/assistant", { messages: next.slice(-20).map((m) => ({ role: m.role, text: contextOf(m) })), page: location.hash.slice(0, 200), focus: focus ? about : null },
        (e) => { if (e.type === "lookup" && !controller.signal.aborted) setStatus(`Looking at ${e.label}…`); }, controller.signal);
      const drafts = Object.fromEntries(KINDS.map((k) => [k, result[k] ?? []])) as Drafts;
      if (!controller.signal.aborted) setMessages((current) => [...current, { role: "assistant", text: plainText(result.answer), at: Date.now(), warnings: result.warnings ?? [], sources: result.sources ?? [], lookups: result.lookups ?? [], drafts, actions: (result.actions ?? []).map((a) => ({ ...a, opId: opId() })) }]);
    } catch (e: any) { if (!controller.signal.aborted) { setError(e.message); setMessages(messages); setText(content); } }
    finally { if (pending.current === controller) pending.current = null; if (!controller.signal.aborted) { setBusy(false); setStatus(null); } }
  };
  /** Stop waiting: the provider call is cancelled and the message goes back into the box, the thread kept. */
  const stop = () => {
    pending.current?.abort(); pending.current = null;
    if (before.current) { setMessages(before.current.messages); setText(before.current.text); }
    setBusy(false); setStatus(null);
    input.current?.focus();
  };
  /** Clear the thread (asks first): the drafts in it go too, saved ones are already in Brewlab. */
  const startOver = () => {
    if (!confirmDiscard(true, "Start a new conversation? This one will be cleared.")) return;
    setMessages([]); setError(null); setText(""); setFocus(null); edits.current = {}; forgetConversation(uid);
    input.current?.focus();
  };
  const close = () => {
    // Kept: closing loses nothing, so it doesn't ask. Not kept (setting off): ask as before.
    if (keepDays <= 0 && !confirmDiscard(messages.length > 0 || text.trim() !== "", messages.length ? "Close the assistant? This conversation isn't kept." : "Close the assistant? Your message hasn't been sent.")) return;
    if (keepDays > 0) saveConversation(uid, { messages, edits: edits.current, focus, text });
    pending.current?.abort(); onClose();
  };
  const markDone = (index: number, key: string, done: Done) =>
    setMessages((all) => all.map((m, i) => (i === index ? { ...m, done: { ...m.done, [key]: done } } : m)));
  const editKey = (e: Editing) => `${e.index}:${e.kind}:${e.item}${e.template ? ":library" : ""}`;
  /** Opens the gear editor with the library entry filled in; nothing is added until Save there. */
  const fromLibrary = (index: number, item: number, entry: LibGear) => {
    if (libraryOpening.current) return;
    libraryOpening.current = true;
    return act(async () => {
      const template = await api.get<Gear>(`/api/catalog/gear/${encodeURIComponent(entry.id)}`);
      setEditing({ kind: "gear", index, item, template });
    }).finally(() => { libraryOpening.current = false; });
  };
  const runAction = (index: number, item: number, a: Action, label: string) => {
    const key = a.opId ?? `${index}:${item}`;
    if (running[key]) return;
    setRunning((r) => ({ ...r, [key]: true }));
    const op = a.opId ?? opId();
    return act(async () => {
      if (a.type === "use_coffee") await api.post(`/api/inventory/${a.bagId}/use`, { grams: a.grams, opId: op });
      else await api.post(`/api/inventory/${a.bagId}/finish`, {});
      // Done once the server has it: a failed reload must not leave the button there to take the grams again.
      markDone(index, keyOf("action", item), { label, value: forModel(a) });
      await reload(["bags"]).catch(() => {});
    }, label).finally(() => setRunning((r) => { const { [key]: _, ...rest } = r; return rest; }));
  };
  const pick = (example: string) => {
    setText(example);
    requestAnimationFrame(() => { const el = input.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } });
  };

  /* ---------- what each draft is, and how its editor opens ---------- */
  const bagName = (id: number | null | undefined) => bags.find((b) => b.id === id)?.name;
  const gearName = (id: string | null | undefined) => gear.find((g) => g.id === id)?.name;
  /** The existing item a change draft is for (null for a new one; undefined when it isn't loaded here). */
  const target = (kind: Kind, d: { editId: number | string | null }) => {
    if (d.editId == null) return null;
    const list: { id: number | string }[] = kind === "brews" ? brews : kind === "recipes" ? recipes : kind === "gear" ? gear : kind === "bags" ? bags : water;
    return list.find((x) => x.id === d.editId);
  };
  const draftLabel = (kind: Kind, d: any, many: boolean) => {
    const t: any = target(kind, d);
    if (t === undefined) return null;
    if (t) return `Review changes to ${kind === "brews" ? `brew of ${new Date(t.brewedAt).toLocaleDateString()}` : t.name}`;
    const name = kind === "brews" ? d.coffee ?? bagName(d.inventoryId) : d.name;
    return `Review ${NOUN[kind]}${many && name ? `: ${name}` : ""}`;
  };
  const actionLabel = (a: Action) => {
    const name = bagName(a.bagId) ?? "the bag";
    return a.type === "use_coffee" ? `Use ${a.grams} g of ${name}` : `Mark ${name} finished`;
  };
  /**
   * Another grinder in a change: the item's old dial number means nothing on it. Like the recipe editor's own grinder
   * switch, a setting the draft doesn't give is converted from the old grinder when it can be, else left empty, and the
   * old grinder's secondary adjustment goes.
   */
  const switchGrinder = (f: Record<string, any>, d: any, was: any) => {
    if (d.grinderId == null || !was || d.grinderId === was.grinderId) return;
    f.grindSecondary = "";
    if (d.grindSetting != null) return;
    const grinders = gear.filter((g) => g.type === "grinder");
    f.grindSetting = grindFor({ grinderId: was.grinderId, grinderName: was.grinderName, grindSetting: was.grindSetting, method: d.method ?? was.method ?? null, brewerId: d.brewerId ?? was.brewerId }, d.grinderId, grinders, gear).setting;
  };
  /** A change draft as the editor's starting state (the item itself plus the changes). */
  const changes = (kind: Kind, d: any, was: any): Record<string, any> => {
    if (kind === "brews") {
      const f = only(d, ["coffee", "inventoryId", "recipeId", "brewerId", "grinderId", "doseG", "waterG", "tempC", "grindSetting", "rating", "notes", "totalTimeSec", "tasteTags", "processTags"]);
      switchGrinder(f, d, was);
      if (d.inventoryId != null && d.coffee == null) f.coffee = bagName(d.inventoryId) ?? "";
      if (d.recipeId != null) f.recipeName = recipes.find((r) => r.id === d.recipeId)?.name ?? "";
      if (d.brewerId != null) f.brewerName = gearName(d.brewerId) ?? null;
      if (d.grinderId != null) f.grinderName = gearName(d.grinderId) ?? null;
      return { f, ...(d.brewedOn ? { brewedOn: d.brewedOn } : {}) };
    }
    if (kind === "recipes") {
      const f = only(d, ["name", "brewerId", "grinderId", "inventoryId", "method", "roastLevel", "doseG", "waterG", "tempC", "grindSetting", "notes"]);
      switchGrinder(f, d, was);
      if (d.inventoryId != null) f.coffee = bagName(d.inventoryId) ?? "";
      else if (d.coffee) { f.coffee = d.coffee; f.inventoryId = null; }
      if (d.brewerId != null) f.brewerName = gearName(d.brewerId) ?? null;
      if (d.grinderId != null) f.grinderName = gearName(d.grinderId) ?? null;
      if (d.steps?.length) f.steps = d.steps.map((s: any) => ({ ...s, detail: s.detail ?? "" }));
      return { f };
    }
    if (kind === "gear") return { f: only(d, ["name", "type", "brand", "details", "units", "burrs", "defaultMethod"]) };
    if (kind === "bags") return { f: only(d, ["name", "roaster", "origin", "processMethod", "roastLevel", "roastDate", "purchaseDate", "tastingNotes", "amountG", "price", "url", "notes"]) };
    return { f: only(d, ["name", "baseId", "volume", "volumeUnit", "notes"]), ...(d.additives?.length ? { lines: d.additives.map((l: any) => ({ ...l, concentrateId: l.concentrateId ?? null })) } : {}) };
  };

  /**
   * What a change draft changes, as "Coffee: 15 g → 18 g" lines, from the editor's starting state (so a grind converted
   * for a new grinder shows as converted). Long text is named, not quoted; a replaced step or mineral list says so.
   */
  const summary = (kind: Kind, d: any, was: any): string[] => {
    if (!was) return [];
    const start = changes(kind, d, was), f = start.f as Record<string, any>;
    const show = (v: any, unit?: string) => {
      if (v == null || v === "" || (Array.isArray(v) && !v.length)) return "—";
      if (Array.isArray(v)) return v.join(", ");
      if (unit === "g") return `${v} g`;
      if (unit === "temp") return temp.fmt(v);
      if (unit === "usd") return `$${Number(v).toFixed(2)}`;
      if (unit === "time") return `${Math.floor(v / 60)}:${String(Math.round(v % 60)).padStart(2, "0")}`;
      return String(v);
    };
    const lines = FIELDS[kind].filter(([k]) => k in f && !same(f[k], was[k])).map(([k, label, unit]) => unit === "text" ? `${label} changed` : `${label}: ${show(was[k], unit)} → ${show(f[k], unit)}`);
    if (kind === "brews" && start.brewedOn && start.brewedOn !== localDay(was.brewedAt)) lines.push(`Brewed on: ${localDay(was.brewedAt)} → ${start.brewedOn}`);
    if (kind === "recipes" && f.steps) lines.push(`Steps: ${was.steps?.length ?? 0} replaced with ${f.steps.length}`);
    if (kind === "waters" && start.lines) lines.push(`Minerals: ${was.lines?.length ?? was.additives?.length ?? 0} replaced with ${start.lines.length}`);
    if (kind === "waters" && f.baseId && f.baseId !== was.baseId) lines.push("Base water changed");
    return lines;
  };

  const cur = editing ? messages[editing.index]?.drafts?.[editing.kind][editing.item] as any : null;
  const was: any = editing && cur ? target(editing.kind, cur) : null;
  // What each draft was saved as, so its editor reopened by "Start over from the suggestion" saves to the same item.
  const savedAs = useRef<Record<string, number>>({});
  const saved = (id?: number) => { if (editing && typeof id === "number") savedAs.current[editKey(editing)] = id; if (editing) markDone(editing.index, keyOf(editing.kind, editing.item), { label: SAVED[editing.kind], value: edits.current[editKey(editing)]?.f ?? cur }); };
  const draftProps = editing ? {
    resume: edits.current[editKey(editing)] ?? (was ? changes(editing.kind, cur, was) : undefined),
    onEdit: (state: Record<string, any>) => { edits.current[editKey(editing)] = state; setEditsChanged((n) => n + 1); },
    onDiscard: () => { delete edits.current[editKey(editing)]; setRestarts((n) => n + 1); setEditsChanged((n) => n + 1); },
    warnings: cur?.warnings ?? [], aiEdit: Boolean(was), changes: summary(editing.kind, cur, was), onSaved: saved, onClose: () => setEditing(null),
    savedId: savedAs.current[editKey(editing)] ?? null,
  } : null;
  const initial: Partial<Recipe> | undefined = editing?.kind === "recipes" && !was && cur ? { name: cur.name ?? "", brewerId: cur.brewerId, grinderId: cur.grinderId, inventoryId: cur.inventoryId, coffee: cur.inventoryId != null ? bagName(cur.inventoryId) ?? null : cur.coffee ?? null, method: cur.method, roastLevel: cur.roastLevel, doseG: cur.doseG ?? undefined, waterG: cur.waterG ?? undefined, tempC: cur.tempC, grindSetting: cur.grindSetting, notes: cur.notes, steps: cur.steps } : undefined;

  const privacy = <details className="assistant-privacy small"><summary>What gets sent?</summary><p>Your last 20 messages and a short summary go to your AI provider: your gear, the bags in your Stash, your recipe names, your 5 latest brews and your Brew setup settings, plus the bag, recipe or brew you asked about. The assistant looks up anything else it needs (only what you can see in Brewlab) and each reply says what it looked at. It can't change anything: drafts are saved only when you choose Save, and actions only happen when you tap them. {keepDays > 0 ? `This conversation is kept on this device for ${keepDays === 1 ? "a day" : `${keepDays} days`} (Settings → Discover & AI), never on the server.` : "Conversations last only while open."} {search ? "When your records don't cover something, the assistant may search the web; pages it used are listed under its answer." : "The assistant does not search the web."}</p></details>;
  return <InsideAssistant.Provider value={true}>
    <FullScreen title="Brewlab assistant" onClose={close} footer={<div className="assistant-compose"><label className="sr-only" htmlFor="assistant-message">Message</label><textarea ref={input} id="assistant-message" rows={2} maxLength={4000} disabled={busy} enterKeyHint={enterSends() ? "send" : "enter"} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && enterSends()) { e.preventDefault(); void send(); } }} placeholder={focus ? `Ask about ${focus.label}…` : "Ask anything about your coffee…"} />{busy ? <button type="button" onClick={stop}>Stop</button> : <button type="button" className="primary" disabled={!text.trim()} onClick={send}>Send</button>}</div>}>
      <div className="assistant-chat" data-testid="assistant" role="log" aria-live="polite" aria-label="Conversation">
        {continuedFrom != null && messages.length > 0 && <div className="assistant-continued small" data-testid="assistant-continued"><span className="muted">Continuing your conversation from {new Date(continuedFrom).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}.</span> <button type="button" className="link small" disabled={busy} onClick={startOver}>New conversation</button></div>}
        {focus && <div className="assistant-about small" data-testid="assistant-about"><span className="muted">About</span> <strong>{focus.label}</strong><button type="button" className="link small" onClick={() => setFocus(null)} aria-label={`Stop asking about ${focus.label}`}>Clear</button></div>}
        {!messages.length && <div className="assistant-welcome"><h3>{focus ? `What would you like to know about ${focus.label}?` : "What would you like to brew?"}</h3><p className="muted">Ask about your coffee, or ask it to add or change something for you to review. Your messages and relevant Brewlab data go to your configured AI provider.</p>{!focus && <div className="chips">{EXAMPLES.map((s) => <button className="chip" type="button" key={s} onClick={() => pick(s)}>{s}</button>)}</div>}{privacy}</div>}
        {messages.map((m, i) => {
          const count = m.drafts ? KINDS.reduce((n, k) => n + m.drafts![k].length, 0) : 0;
          return <div className={`assistant-message ${m.role}`} key={i}><span className="assistant-speaker">{m.role === "user" ? "You" : "Brewlab"}</span><div className="assistant-bubble">
            <div style={{ whiteSpace: "pre-wrap" }}>{m.text}</div>
            {!!m.lookups?.length && <p className="assistant-lookups muted small" data-testid="assistant-lookups">Looked at {m.lookups.join(", ")}</p>}
            {!!m.sources?.length && <div className="assistant-sources small"><span className="muted">Sources</span><ul>{m.sources.map((x, j) => { const url = httpUrl(x.url); return url ? <li key={j}><a href={url} target="_blank" rel="noopener noreferrer">{x.title}</a></li> : null; })}</ul></div>}
            {!!m.warnings?.length && <ul className="assistant-warnings muted small">{m.warnings.map((w, j) => <li key={j}>{w}</li>)}</ul>}
            {m.drafts && KINDS.flatMap((k) => m.drafts![k].map((d: any, j) => {
              const done = m.done?.[keyOf(k, j)];
              if (done) return <p key={`${k}${j}`} className="assistant-saved small" role="status">✓ {done.label}{count > 1 && (d.name || d.coffee) ? `: ${d.name ?? d.coffee}` : ""}</p>;
              const label = draftLabel(k, d, count > 1);
              if (!label) return <p key={`${k}${j}`} className="muted small">That {NOUN[k]} isn't loaded here, so the change can't be opened.</p>;
              const match = k === "gear" && d.editId == null && library ? libraryMatch(d, library) : null;
              return <div key={`${k}${j}`} className="assistant-draft">
                {match && <button className="assistant-review primary" onClick={() => fromLibrary(i, j, match)}>Review {match.name} from the library →</button>}
                <button className="assistant-review" onClick={() => setEditing({ kind: k, index: i, item: j })}>{match ? "Review as custom gear" : label} →</button>
                {(() => { const lines = summary(k, d, target(k, d)); return lines.length ? <ul className="assistant-changes small" data-testid="assistant-changes">{lines.map((l, n) => <li key={n}>{l}</li>)}</ul> : null; })()}
                {!!d.warnings?.length && <ul className="assistant-warnings muted small">{d.warnings.map((w: string, n: number) => <li key={n}>{w}</li>)}</ul>}
              </div>;
            }))}
            {m.actions?.map((a, j) => {
              const done = m.done?.[keyOf("action", j)], label = actionLabel(a);
              return done ? <p key={`a${j}`} className="assistant-saved small" role="status">✓ {done.label}</p>
                : <button key={`a${j}`} className="assistant-review primary" data-testid="assistant-action" disabled={!!running[a.opId ?? `${i}:${j}`]} onClick={() => runAction(i, j, a, a.type === "use_coffee" ? `Used ${a.grams} g of ${bagName(a.bagId) ?? "the bag"}` : `${bagName(a.bagId) ?? "Bag"} marked finished`)}>{label}</button>;
            })}
          </div></div>;
        })}
        {busy && <div className="assistant-thinking" data-testid="assistant-status">{status ?? "Thinking…"}{search && !status ? " A web search can take a minute." : ""}</div>}
        {messages.length > 0 && <div className="row wrap assistant-tools">{privacy}<button type="button" className="link small" disabled={busy} onClick={startOver} data-testid="assistant-new">New conversation</button></div>}
        <ErrorBox error={error} /><div ref={end} />
      </div>
    </FullScreen>
    {editing && cur && draftProps && <Fragment key={`${editKey(editing)}#${restarts}`}>
      {editing.kind === "brews" && <BrewForm brew={was ?? null} draft={was ? undefined : cur} {...draftProps} />}
      {editing.kind === "recipes" && (was ? <RecipeEditor recipe={was} {...draftProps} /> : initial && <RecipeEditor recipe={null} initial={initial} onBrew={(plan) => { setEditing(null); setBrewing(plan); }} {...draftProps} />)}
      {editing.kind === "gear" && <GearEditor item={was ?? null} template={was ? undefined : editing.template} draft={was || editing.template ? undefined : cur} {...draftProps} />}
      {editing.kind === "bags" && <BagForm bag={was ?? null} draft={was ? undefined : cur} {...draftProps} />}
      {editing.kind === "waters" && <WaterEditor water={was ?? null} draft={was ? undefined : cur} {...draftProps} />}
    </Fragment>}
    {brewing && <ScaleDialog plan={brewing} startAtTimer onClose={() => setBrewing(null)} />}
  </InsideAssistant.Provider>;
}
