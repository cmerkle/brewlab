import { accessoriesKey, accessoryWords, type Accessories } from "../../shared/accessories";
import { asksPrep, prepKey, prepWords, type PuckPrep } from "../../shared/puckprep";
import { basketKey, basketOn, basketWords, mergeBaskets, usedBasket, type BasketUsed } from "../../shared/basket";
import { sizeLabel, type GrindSize } from "../../shared/grindsize";
import { BLADE_GRINDER, isBlade } from "../../shared/blade";
import { usualSize } from "./GrindFields";
import { asksDrink, drinkWords } from "../../shared/drinks";

const CLEARS = "what only an espresso has would be cleared";
import { DECAFFEINATION_METHODS, type Decaffeination } from "../../shared/decaffeination";
import { blendWords } from "../../shared/composition";
import { Fragment, useEffect, useRef, useState } from "react";
import { localDateTime, storageTimestamp } from "../when";
import { api, opId, type Bag, type Gear, type Recipe } from "../api";
import { ErrorBox, FullScreen, Glyph, confirmDiscard, fmtDate, useData, useTemp, useElevation, useMoney } from "../ui";
import { localDay } from "../../shared/filters";
import type { Method } from "../../shared/grind";
import { hasUnscaledQuantities, scaleSteps, validateBrewPlan, type Step } from "../../shared/brew";
import { CATEGORY_LABELS, type LibGear } from "../GearLibrary";
import { BrewForm, type AssistantBrewDraft } from "./BrewLog";
import { RecipeEditor } from "./Recipes";
import { AccessoryEditor } from "./Accessories";
import { GearEditor, type AssistantGearDraft } from "./Gear";
import { BagForm, type AssistantBagDraft } from "./Stash";
import { FilterEditor, useFilterCatalog, type AssistantFilterDraft } from "./Filters";
import { COLOR_LABELS, MATERIAL_LABELS, filterFitsBrewer, filtersKey, filtersWords, type FiltersUsed } from "../../shared/coffeefilter";
import { WaterEditor, type AssistantWaterDraft } from "./Water";
import { ScaleDialog, type BrewPlan } from "./ScaleDialog";
import { InsideAssistant, type AskFocus } from "./askAssistant";
import { ACTION_TTL_MS, forgetConversation, loadConversation, loadPhotos, saveConversation, savePhotos, type ChatPhoto } from "./assistantStore";
import { ChatPhotos, readChatPhoto, sentPhotoFile } from "./ChatPhotos";
import { MAX_BREW_PHOTOS, MAX_CHAT_PHOTOS } from "../../shared/brew-photos";
import { useMe } from "../Auth";
import { httpUrl } from "../../shared/url";
import { PagePhotoChoices, findPagePhotos, pagePhotoFile, uploadPhoto } from "./PagePhotos";
import { Photo, RemovablePhoto } from "./BrewPhotos";
import { plainText } from "../../shared/assistant";
import { grindFor, methodOf } from "../grindui";
import { AIDEN_PROFILES, type AidenProfile } from "../../shared/aiden";
import { fellowsOwn } from "../../shared/aidensync";
import { useBrewVocab } from "./Advice";
import { stepWord } from "../../shared/suggest";

type RecipeDraft = { waterId?: number | null; name: string | null; brewerId: string | null; grinderId: string | null; inventoryId: number | null; method: Method | null; roastLevel: string | null; doseG: number | null; waterG: number | null; tempC: number | null; grindSetting: number | null; preGround?: boolean | null; grindSize?: GrindSize | null; grindTimeSec?: number | null; targetSec?: number | null; drink?: string | null; milkG?: number | null; milkType?: string | null; filters?: FiltersUsed; basket?: BasketUsed; puckPrep?: PuckPrep; accessories?: Accessories; notes: string | null; steps: Step[]; aidenProfile?: AidenProfile | null };
/** Every draft can be new (editId null) or the changes for an existing item (null/empty = unchanged). */
type Drafts = {
  brews: (AssistantBrewDraft & { editId: number | null })[];
  recipes: (RecipeDraft & { editId: number | null })[];
  gear: (AssistantGearDraft & { editId: string | null })[];
  bags: (AssistantBagDraft & { editId: number | null })[];
  waters: (AssistantWaterDraft & { editId: number | null })[];
  filters: (AssistantFilterDraft & { editId: number | null })[];
};
type Kind = keyof Drafts;
const KINDS: Kind[] = ["brews", "recipes", "gear", "bags", "waters", "filters"];
/** `opId` is given when the reply arrives: one per proposed action, reused only for a retry of that action. */
type Action = { type: "use_coffee" | "set_remaining" | "finish_bag" | "open_bag" | "unopen_bag" | "unfinish_bag" | "freeze_bag" | "thaw_bag" | "add_caffeine"; bagId: number | null; grams: number | null; /** For caffeine. */ name?: string | null; mg?: number | null; /** For caffeine and Use coffee, when not now. */ date?: string | null; time?: string | null; opId?: string };
/** When caffeine was had or coffee used: the day and time given, else now; noon on another day without a time; never in the future. */
const hadAt = (a: Action) => {
  const now = new Date(), at = a.date || a.time ? storageTimestamp(`${a.date ?? localDateTime(now.toISOString()).slice(0, 10)}T${a.time ?? (!a.date || a.date === localDateTime(now.toISOString()).slice(0, 10) ? localDateTime(now.toISOString()).slice(11, 16) : "12:00")}`) : null;
  return at && Date.parse(at) < +now ? at : now.toISOString();
};
const whenWords = (a: Action) => (a.date || a.time ? ` (${[a.date && fmtDate(a.date), a.time && new Date(hadAt(a)).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })].filter(Boolean).join(", ")})` : "");
const caffeineWords = (a: Action) => `${a.name} · ${Math.round(a.mg ?? 0).toLocaleString()} mg${whenWords(a)}`;
const forModel = ({ opId: _, ...a }: Action) => a;
type Done = { label: string; value: unknown };
type Source = { title: string; url: string };
/** `at`: when a reply arrived (its action buttons are dropped from a kept conversation after `ACTION_TTL_MS`). */
type Message = { role: "user" | "assistant"; text: string; /** Sent with it (previews; the pictures are in `pictures`). */ photos?: ChatPhoto[]; /** Brew photos the reply looked at. */ viewed?: { photo: string; brewId: number }[]; at?: number; drafts?: Drafts; actions?: Action[]; warnings?: string[]; sources?: Source[]; lookups?: string[]; done?: Record<string, Done> };
type Reply = Partial<Drafts> & { answer: string; photos?: { photo: string; brewId: number }[]; warnings?: string[]; sources?: Source[]; lookups?: string[]; actions?: Action[] };
/** `template`: a gear draft opened as the library entry it names (its cited ranges filled in), saved from the library. */
type Editing = { kind: Kind; index: number; item: number; template?: Gear };
const NOUN: Record<Kind, string> = { brews: "brew", recipes: "recipe", gear: "gear", bags: "coffee", waters: "water", filters: "filter" };
const SAVED: Record<Kind, string> = { brews: "Brew saved", recipes: "Recipe saved", gear: "Gear saved", bags: "Coffee saved", waters: "Water saved", filters: "Filter saved" };
const APPLIED: Record<Kind, string> = { brews: "Brew changed", recipes: "Recipe changed", gear: "Gear changed", bags: "Coffee changed", waters: "Water changed", filters: "Filter changed" };
/** What a change to each kind reloads. */
const RELOADS: Record<Kind, Parameters<ReturnType<typeof useData>["reload"]>[0]> = { brews: ["brews", "bags", "water"], recipes: ["recipes", "water"], gear: ["gear", "recipes", "brews"], bags: ["bags", "recipes", "brews"], waters: ["water", "recipes", "brews"], filters: ["filters", "recipes", "brews"] };
const EXAMPLES = ["Log a brew", "Create a recipe", "Add coffee to my Stash", "How's my latte art?", "Why was my last brew sour?"];
/** Enter sends only with a hardware keyboard; on a touch keyboard Enter is a new line and Send is the button. */
const enterSends = () => typeof matchMedia === "function" && matchMedia("(hover: hover) and (pointer: fine)").matches;
const keyOf = (kind: Kind | "action", item: number) => `${kind}:${item}`;
const hasValue = (v: unknown) => v != null && v !== "" && !(Array.isArray(v) && !v.length);
/** The fields a change draft sets (null/empty ones are left as they are). */
const only = (d: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.filter((k) => hasValue(d[k])).map((k) => [k, d[k]]));

/** The fields a change summary names, per kind, with how to show each value. */
const FIELDS: Record<Kind, [key: string, label: string, unit?: "size" | "kind" | "g" | "temp" | "money" | "date" | "gear" | "time" | "yesno" | "text" | "blend" | "elev" | "decaf" | "filters" | "basket" | "baskets" | "prep" | "accessories" | "material" | "color"][]> = {
  brews: [["coffee", "Coffee"], ["recipeName", "Recipe"], ["brewerName", "Brewer"], ["grinderName", "Grinder"], ["grindSetting", "Grind"], ["preGround", "Pre-ground", "yesno"], ["grindSize", "Grind size", "size"], ["grindTimeSec", "Grind time", "time"], ["basket", "Basket", "basket"], ["puckPrep", "Puck prep", "prep"], ["accessories", "Accessories", "accessories"], ["filters", "Filter", "filters"], ["doseG", "Coffee", "g"], ["waterG", "Water", "g"], ["waterName", "Water recipe"],
    ["tempC", "Temperature", "temp"], ["totalTimeSec", "Total time", "time"], ["rating", "Rating"], ["tasteTags", "Tasted"], ["processTags", "Went"], ["drink", "Drink"], ["milkG", "Milk", "g"], ["milkType", "Milk type"], ["drankMl", "You drank (ml)"], ["notes", "Notes", "text"]],
  recipes: [["name", "Name"], ["coffee", "Coffee"], ["brewerName", "Brewer"], ["grinderName", "Grinder"], ["method", "Grind category"], ["roastLevel", "Roast"], ["grindSetting", "Grind"], ["preGround", "Pre-ground", "yesno"], ["grindSize", "Grind size", "size"], ["grindTimeSec", "Grind time", "time"], ["basket", "Basket", "basket"], ["puckPrep", "Puck prep", "prep"], ["accessories", "Accessories", "accessories"], ["filters", "Filter", "filters"],
    ["doseG", "Coffee", "g"], ["waterG", "Water", "g"], ["waterName", "Water recipe"], ["tempC", "Temperature", "temp"], ["targetSec", "Target time", "time"], ["drink", "Drink"], ["milkG", "Milk", "g"], ["milkType", "Milk type"], ["notes", "Notes", "text"]],
  gear: [["name", "Name"], ["type", "Type", "gear"], ["kind", "Type"], ["acquiredDate", "Date acquired", "date"], ["price", "Price", "money"], ["retiredDate", "No longer used", "date"], ["url", "Link", "text"], ["category", "Kind", "kind"], ["brand", "Brand"], ["details", "Details", "text"], ["units", "Units"], ["burrs", "Burrs"], ["variants", "Version or sizes"], ["baskets", "Baskets", "baskets"], ["defaultMethod", "Grind category"], ["automatic", "Brews by itself", "yesno"]],
  bags: [["name", "Name"], ["roaster", "Roaster"], ["origin", "Origin"], ["processMethod", "Process"], ["decaffeination", "Decaffeination", "decaf"], ["variety", "Variety"], ["producer", "Producer"], ["elevationLow", "Elevation", "elev"], ["elevationHigh", "Elevation (top of the range)", "elev"], ["species", "Species"], ["components", "Blend", "blend"], ["roastLevel", "Roast"], ["preGround", "Pre-ground", "yesno"], ["grindSize", "Grind size", "size"], ["roastDate", "Roasted"], ["purchaseDate", "Bought"],
    ["tastingNotes", "Tasting notes"], ["amountG", "Bag size", "g"], ["price", "Price", "money"], ["url", "Link", "text"], ["notes", "Notes", "text"]],
  waters: [["name", "Name"], ["volume", "Volume"], ["volumeUnit", "Volume unit"], ["notes", "Notes", "text"]],
  filters: [["name", "Name"], ["brand", "Brand"], ["material", "Material", "material"], ["color", "Color", "color"], ["size", "Size"], ["packSize", "Filters in a pack"], ["acquiredDate", "Date acquired", "date"], ["price", "Price", "money"], ["notes", "Notes", "text"]],
};
/** A draft's photo from its product page: what was found, and the one picked (the first until another is tapped). */
type Found = { state: "loading" | "ready" | "none"; photos: string[]; picked: string | null; /** Pages not read yet. */ rest: string[]; message?: string; /** Looking again may work: a shop was only busy, or the web can be searched. */ again?: boolean; /** What it's doing now, in words. */ doing?: string };
/** Drafts a new one of which is looked up on the web when its pages gave no photo (or, for gear and filters, no price). */
const LOOKED_UP: Kind[] = ["gear", "bags", "filters"];
/** Photos are looked up by themselves for replies this fresh; an older card asks with a button, so reopening the assistant doesn't visit every shop again. */
const FRESH_MS = 60 * 60_000;
/** Photos of the conversation sent with a message (the server takes as many). */
const CHAT_PHOTOS_SENT = 6;
/** Pages read at once, to go easy on the shops. */
const PAGES_AT_ONCE = 2;
let reading = 0;
const queue: (() => void)[] = [];
const inTurn = async <T,>(job: () => Promise<T>): Promise<T> => {
  if (reading >= PAGES_AT_ONCE) await new Promise<void>((go) => queue.push(go)); else reading++;
  try { return await job(); } finally { const next = queue.shift(); if (next) next(); else reading--; }
};
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null) || ((a == null || a === "") && (b == null || b === ""));

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const NO_GEAR_DRAFT: AssistantGearDraft = { name: null, type: null, brand: null, details: null, units: null, burrs: null, defaultMethod: null };

/** The library entry a gear draft names, if any: the exact name (with or without the brand) first, then a containing one. */
export function libraryMatch(draft: AssistantGearDraft, items: LibGear[]): LibGear | null {
  const name = norm(draft.name ?? ""), full = norm(`${draft.brand ?? ""} ${draft.name ?? ""}`);
  if (name.length < 3) return null;
  const typed = items.filter((g) => !draft.type || draft.type === "other" || g.type === draft.type);
  // A grinder's stated version is part of the library's name ("Fellow Ode" + "Gen 2").
  const version = draft.type === "grinder" && draft.variants?.length === 1 ? norm(draft.variants[0]) : "";
  const versioned = version ? typed.find((g) => [`${name} ${version}`, `${full} ${version}`].includes(norm(g.name))) : undefined;
  if (versioned) return versioned;
  const exact = typed.find((g) => [name, full].includes(norm(g.name)) || [name, full].includes(norm(`${g.brand ?? ""} ${g.name}`)));
  if (exact) return exact;
  const close = typed.filter((g) => { const n = norm(g.name); return n.length >= 4 && (full.includes(n) || n.includes(full)); });
  return close.length === 1 ? close[0] : null;
}

/** What a message carries back to the model: its text plus drafts and actions still open, and what was saved or done. */
function contextOf(m: Message): string {
  const open = m.drafts ? Object.fromEntries(KINDS.map((k) => [k, m.drafts![k].filter((_, i) => !m.done?.[keyOf(k, i)])]).filter(([, v]) => (v as unknown[]).length)) : {};
  const actions = (m.actions ?? []).filter((_, i) => !m.done?.[keyOf("action", i)]).map(forModel);
  const parts = [m.text.trim() || (m.photos?.length ? "(a photo, no text)" : "(no text)")];
  if (Object.keys(open).length || actions.length) parts.push(`Drafts for context: ${JSON.stringify({ ...open, ...(actions.length ? { actions } : {}) })}`);
  for (const d of Object.values(m.done ?? {})) parts.push(`Done in Brewlab (${d.label}): ${JSON.stringify(d.value)}`);
  if (m.sources?.length) parts.push(`Sources: ${m.sources.map((x) => x.url).join(" ")}`);
  return parts.join("\n").slice(0, 4000);
}

/** A draft's photo on its card: the one it would get, beside the item's own when it has one, and the page's others to pick from. */
function DraftPhoto({ name, old, photo, gone, page, disabled, onFind, onPick, onNone }: { name: string; old: string | null; photo: string | null; /** A photo sent in a visit that's over: only its preview is left. */ gone: boolean; page?: Found; disabled: boolean; onFind: () => void; onPick: (token: string) => void; onNone: () => void }) {
  if (gone) return <p className="muted small" data-testid="assistant-photo-gone">Send the photo again to use it.</p>;
  if (!photo && !page) return <div><button type="button" className="small-btn" onClick={onFind} data-testid="assistant-find-photo">Show photos</button></div>;
  if (!photo && page!.state === "loading") return <p className="muted small" role="status">{page!.doing ?? "Finding photos…"}</p>;
  if (!photo && page!.state === "none") return <div className="draft-photo"><p className="muted small" data-testid="assistant-no-photo">{page!.message}</p>
    {page!.again && <div><button type="button" className="small-btn" onClick={onFind} data-testid="assistant-photo-again">Search again</button></div>}</div>;
  return <div className="draft-photo" data-testid="assistant-photo">
    {old && old !== photo && <figure><Photo src={old} alt={`Photo of ${name} now`} /><figcaption className="muted small">Now</figcaption></figure>}
    {photo ? <figure><Photo src={photo} alt={`New photo of ${name}`} />{old && old !== photo && <figcaption className="muted small">New</figcaption>}</figure>
      : <PagePhotoChoices photos={page!.photos} picked={page!.picked} onPick={onPick} disabled={disabled} onNone={onNone} />}
    {page?.doing && <p className="muted small" role="status">{page.doing}</p>}
  </div>;
}

/** Conversation remains in memory; every draft opens the normal editor and every action is a button the person taps. */
/** `search`: web search is available (provider supports it and the setting is on); `about`: what it was opened from. */
export function Assistant({ onClose, search = false, about = null }: { onClose: () => void; search?: boolean; about?: AskFocus | null }) {
  const { reload, act, toast, brews, recipes, gear, bags, water, filters, settings } = useData();
  const filterCat = useFilterCatalog();
  const temp = useTemp(), elev = useElevation(), money = useMoney(), brewVocab = useBrewVocab();
  // The last conversation continues (kept on this device for `assistantKeepDays`; 0 = only while open).
  const uid = useMe()?.me.user?.id ?? 1;
  const keepDays = settings.assistantKeepDays ?? 7;
  const [stored] = useState(() => {
    if (keepDays <= 0) { forgetConversation(uid); return null; }
    const c = loadConversation<Message, AskFocus>(uid, keepDays);
    if (!c) return null;
    let messages = c.messages, text = c.text ?? "", attached = c.attached ?? [];
    // A message sent just before the app closed, with no reply: back into the box to send again.
    if (messages.at(-1)?.role === "user") { text = text || messages.at(-1)!.text; attached = attached.length ? attached : messages.at(-1)!.photos ?? []; messages = messages.slice(0, -1); }
    // Kept by an older version: kinds of draft added since are empty.
    messages = messages.map((m) => (m.drafts ? { ...m, drafts: Object.fromEntries(KINDS.map((k) => [k, m.drafts![k] ?? []])) as Drafts } : m));
    // Action buttons only while a retry can't apply them twice.
    messages = messages.map((m) => (m.actions?.length && Date.now() - (m.at ?? 0) > ACTION_TTL_MS ? { ...m, actions: [] } : m));
    // A photo whose picture is gone (the app was closed) can't be sent any more.
    const here = loadPhotos(uid);
    return { ...c, messages, text, attached: attached.filter((p) => here[p.id]) };
  });
  const [continuedFrom] = useState(() => (stored?.messages.length ? stored.savedAt : null));
  const [messages, setMessages] = useState<Message[]>(() => stored?.messages ?? []);
  const [text, setText] = useState(() => stored?.text ?? "");
  // Photos: what's added to the message, and the pictures themselves by id (this visit only).
  const [attached, setAttached] = useState<ChatPhoto[]>(() => stored?.attached ?? []);
  const [pictures, setPictures] = useState<Record<string, string>>(() => loadPhotos(uid));
  const [adding, setAdding] = useState(false);
  const photoInput = useRef<HTMLInputElement>(null);
  useEffect(() => { savePhotos(uid, pictures); }, [pictures, uid]);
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
  const [brewMode, setBrewMode] = useState<"timer" | "log">("timer");
  const [library, setLibrary] = useState<LibGear[] | null>(null);
  const pending = useRef<AbortController | null>(null);
  // What was typed into each draft's editor ("<message>:<kind>:<item>"), so reopening it keeps those edits.
  const edits = useRef<Record<string, Record<string, any>>>(stored?.edits ?? {});
  /** Bumped when a draft's editor reports edits, so they're kept with the conversation. */
  const [editsChanged, setEditsChanged] = useState(0);
  useEffect(() => {
    if (keepDays <= 0) return;
    const t = setTimeout(() => saveConversation(uid, { messages, edits: edits.current, focus, text, attached }), 300);
    return () => clearTimeout(t);
  }, [messages, focus, text, attached, editsChanged, keepDays, uid]);
  /** Action buttons being run (no second tap), and each one's operation id, kept for a retry. */
  const [running, setRunning] = useState<Record<string, boolean>>({});
  const libraryOpening = useRef(false);
  const before = useRef<{ messages: Message[]; text: string; attached: ChatPhoto[] } | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [messages, busy, status]);
  // The library is only needed once a new gear draft arrives (to offer the cited entry instead of custom gear).
  const wantsLibrary = messages.some((m) => m.drafts?.gear.some((g) => g.editId == null));
  useEffect(() => { if (wantsLibrary && !library) api.get<{ gear: LibGear[] }>("/api/catalog").then((c) => setLibrary(c.gear), () => setLibrary([])); }, [wantsLibrary, library]);

  const addPhotos = async (files: Iterable<File>) => {
    const list = [...files].filter((f) => f.type.startsWith("image/") || /\.hei[cf]$/i.test(f.name)).slice(0, MAX_CHAT_PHOTOS - attached.length);
    if (!list.length || busy || adding) return;
    setAdding(true); setError(null);
    try {
      for (const f of list) {
        const p = await readChatPhoto(f);
        setPictures((all) => ({ ...all, [p.id]: p.data })); setAttached((all) => [...all, { id: p.id, thumb: p.thumb }]);
      }
    } catch (e: any) { setError(e.message); }
    finally { setAdding(false); }
  };
  /** The messages as they're sent: the newest photos go with theirs, older ones are only named. */
  const withPictures = (list: Message[]) => {
    const sending = new Set(list.flatMap((m) => m.photos ?? []).filter((p) => pictures[p.id]).slice(-CHAT_PHOTOS_SENT).map((p) => p.id));
    return list.map((m) => {
      const photos = (m.photos ?? []).filter((p) => sending.has(p.id)).map((p) => ({ id: p.id, data: pictures[p.id] })), gone = (m.photos?.length ?? 0) - photos.length;
      return { role: m.role, text: `${contextOf(m)}${gone ? `\n(${gone} earlier photo${gone === 1 ? "" : "s"} no longer attached)` : ""}`.slice(0, 4000), ...(photos.length ? { photos } : {}) };
    });
  };
  const send = async () => {
    const content = text.trim();
    if ((!content && !attached.length) || busy || adding) return;
    // Only photos still here go along: after the app was closed just their previews are left.
    const photos = attached.filter((p) => pictures[p.id]);
    const next: Message[] = [...messages, { role: "user", text: content, ...(photos.length ? { photos } : {}) }];
    before.current = { messages, text: content, attached };
    setMessages(next); setText(""); setAttached([]); setBusy(true); setStatus(null); setError(null);
    const controller = new AbortController(); pending.current = controller;
    try {
      const { label: _l, ...about } = focus ?? ({} as AskFocus);
      const result = await api.stream<Reply>("/api/assistant", { messages: withPictures(next.slice(-20)), page: location.hash.slice(0, 200), focus: focus ? about : null },
        (e) => { if (e.type === "lookup" && !controller.signal.aborted) setStatus(`Looking at ${e.label}…`); }, controller.signal);
      const drafts = Object.fromEntries(KINDS.map((k) => [k, result[k] ?? []])) as Drafts;
      if (!controller.signal.aborted) setMessages((current) => [...current, { role: "assistant", text: plainText(result.answer), at: Date.now(), warnings: result.warnings ?? [], sources: result.sources ?? [], viewed: result.photos ?? [], lookups: result.lookups ?? [], drafts, actions: (result.actions ?? []).map((a) => ({ ...a, opId: opId() })) }]);
    } catch (e: any) { if (!controller.signal.aborted) { setError(e.message); setMessages(messages); setText(content); setAttached(photos); } }
    finally { if (pending.current === controller) pending.current = null; if (!controller.signal.aborted) { setBusy(false); setStatus(null); } }
  };
  /** Stop waiting: the provider call is cancelled and the message goes back into the box, the thread kept. */
  const stop = () => {
    pending.current?.abort(); pending.current = null;
    if (before.current) { setMessages(before.current.messages); setText(before.current.text); setAttached(before.current.attached); }
    setBusy(false); setStatus(null);
    input.current?.focus();
  };
  /** Clear the thread (asks first): the drafts in it go too, saved ones are already in Brewlab. */
  const startOver = () => {
    if (!confirmDiscard(true, "Start a new conversation? This one will be cleared.")) return;
    setMessages([]); setError(null); setText(""); setAttached([]); setPictures({}); setFocus(null); edits.current = {}; forgetConversation(uid);
    input.current?.focus();
  };
  const close = () => {
    // Kept: closing loses nothing, so it doesn't ask. Not kept (setting off): ask as before.
    if (keepDays <= 0 && !confirmDiscard(messages.length > 0 || text.trim() !== "" || attached.length > 0, messages.length ? "Close the assistant? This conversation isn't kept." : "Close the assistant? Your message hasn't been sent.")) return;
    if (keepDays > 0) saveConversation(uid, { messages, edits: edits.current, focus, text, attached });
    else savePhotos(uid, {});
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
      await runBagAction(a, op);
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
  const brewDay = (id: number) => { const b = brews.find((x) => x.id === id); return b ? new Date(b.brewedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : undefined; };
  const bagName = (id: number | null | undefined) => bags.find((b) => b.id === id)?.name;
  const gearName = (id: string | null | undefined) => gear.find((g) => g.id === id)?.name;
  /** The existing item a change draft is for (null for a new one; undefined when it isn't loaded here). */
  const target = (kind: Kind, d: { editId: number | string | null }) => {
    if (d.editId == null) return null;
    const list: { id: number | string }[] = kind === "brews" ? brews : kind === "recipes" ? recipes : kind === "gear" ? gear : kind === "bags" ? bags : kind === "filters" ? filters : water;
    return list.find((x) => x.id === d.editId);
  };
  const draftLabel = (kind: Kind, d: any, many: boolean) => {
    const t: any = target(kind, d);
    if (t === undefined) return null;
    if (t) return `Review changes to ${kind === "brews" ? `brew of ${new Date(t.brewedAt).toLocaleDateString()}` : t.name}`;
    const name = kind === "brews" ? d.coffee ?? bagName(d.inventoryId) : d.name;
    return `Review ${NOUN[kind]}${many && name ? `: ${name}` : ""}`;
  };
  /** What an action does, through the same API as the Stash's own buttons. */
  const runBagAction = async (a: Action, op: string) => {
    if (a.type === "add_caffeine") return api.post("/api/caffeine-drinks", { name: a.name, mg: a.mg, drankAt: hadAt(a), opId: op });
    const id = a.bagId;
    if (a.type === "use_coffee") return api.post(`/api/inventory/${id}/use`, { grams: a.grams, opId: op, ...(a.date || a.time ? { usedAt: hadAt(a) } : {}) });
    // The rest from the bag as it is now, not as it was when the reply came (a kept conversation keeps its buttons for a
    // day): a button that no longer fits says so instead of re-dating or undoing something.
    const bag = await api.get<Bag>(`/api/inventory/${id}`);
    const finished = bag.finishedDate != null;
    if (a.type === "unfinish_bag") {
      if (!finished) throw new Error(`${bag.name} is already in your Stash.`);
      return api.put(`/api/inventory/${id}`, { finishedDate: null });
    }
    if (finished) throw new Error(`${bag.name} is finished now.`);
    if (a.type === "set_remaining") return api.post(`/api/inventory/${id}/remaining`, { remainingG: a.grams });
    if (a.type === "finish_bag") return api.post(`/api/inventory/${id}/finish`, {});
    if (a.type === "open_bag") {
      if (bag.openedDate) throw new Error(`${bag.name} is already open (since ${fmtDate(bag.openedDate)}).`);
      return api.post(`/api/inventory/${id}/open`, {});
    }
    if (a.type === "unopen_bag") {
      if (!bag.openedDate) throw new Error(`${bag.name} isn't open.`);
      return api.put(`/api/inventory/${id}`, { openedDate: null });
    }
    const periods = bag.frozenPeriods ?? [], open = periods.findIndex((p) => !p.to), now = new Date().toISOString();
    if (a.type === "freeze_bag") {
      if (open >= 0) throw new Error(`${bag.name} is already frozen.`);
      return api.put(`/api/inventory/${id}`, { frozenPeriods: [...periods, { from: now, to: null }] });
    }
    if (open < 0) throw new Error(`${bag.name} isn't frozen.`);
    return api.put(`/api/inventory/${id}`, { frozenPeriods: periods.map((p, i) => i === open ? { ...p, to: now } : p) });
  };
  const actionLabel = (a: Action) => {
    const name = bagName(a.bagId) ?? "the bag";
    const size = bags.find((b) => b.id === a.bagId)?.amountG;
    return { use_coffee: `Use ${a.grams} g of ${name}${whenWords(a)}`, set_remaining: a.grams === size ? `Set ${name} back to full (${a.grams} g left)` : `Set ${name} to ${a.grams} g left`, finish_bag: `Mark ${name} finished`, open_bag: `Mark ${name} opened`, unopen_bag: `Mark ${name} unopened`,
      unfinish_bag: `Put ${name} back in your Stash`, freeze_bag: `Freeze ${name}`, thaw_bag: `Thaw ${name}`, add_caffeine: `Add caffeine: ${caffeineWords(a)}` }[a.type];
  };
  const actionDone = (a: Action) => {
    const name = bagName(a.bagId) ?? "The bag";
    return { use_coffee: `Used ${a.grams} g of ${bagName(a.bagId) ?? "the bag"}${whenWords(a)}`, set_remaining: `${name} has ${a.grams} g left`, finish_bag: `${name} marked finished`, open_bag: `${name} marked opened`, unopen_bag: `${name} marked unopened`,
      unfinish_bag: `${name} is back in your Stash`, freeze_bag: `${name} frozen`, thaw_bag: `${name} thawed`, add_caffeine: `Caffeine added: ${caffeineWords(a)}` }[a.type];
  };
  /**
   * Another grinder in a change: the item's old dial number means nothing on it. Like the recipe editor's own grinder
   * switch, a setting the draft doesn't give is converted from the old grinder when it can be, else left empty, and the
   * old grinder's secondary adjustment goes.
   */
  const switchGrinder = (f: Record<string, any>, d: any, was: any) => {
    if (d.preGround) { Object.assign(f, { grinderId: null, grinderName: null, grindSetting: null, grindSecondary: "", ...(was?.grindTimeSec != null ? { grindTimeSec: null } : {}) }); return; }
    if (d.grinderId == null || !was || d.grinderId === was.grinderId) return;
    f.grindSecondary = "";
    const grinders = gear.filter((g) => g.type === "grinder");
    // To a blade grinder: the size given, else the usual one, and a time only when given. From one: neither goes along.
    const blade = isBlade(grinders.find((g) => g.id === d.grinderId)), method = d.method ?? was.method ?? gear.find((g) => g.id === (d.brewerId ?? was.brewerId))?.defaultMethod ?? null;
    if (blade || was.grindSize || was.grindTimeSec != null) { f.grindSize = blade ? d.grindSize ?? usualSize(brewVocab, method) : null; f.grindTimeSec = blade ? d.grindTimeSec ?? null : null; }
    if (blade) { f.grindSetting = null; return; }
    if (d.grindSetting != null) return;
    f.grindSetting = grindFor({ grinderId: was.grinderId, grinderName: was.grinderName, grindSetting: was.grindSetting, grindSize: was.grindSize, grindTimeSec: was.grindTimeSec, method: d.method ?? was.method ?? null, brewerId: d.brewerId ?? was.brewerId }, d.grinderId, grinders, gear).setting;
  };
  /** A change draft as the editor's starting state (the item itself plus the changes). */
  const changes = (kind: Kind, d: any, was: any): Record<string, any> => {
    if (kind === "brews") {
      const f = only(d, ["coffee", "inventoryId", "recipeId", "waterId", "brewerId", "grinderId", "doseG", "waterG", "tempC", "grindSetting", "preGround", "grindSize", "grindTimeSec", "rating", "notes", "totalTimeSec", "tasteTags", "processTags", "drink", "milkG", "milkType", "drankMl"]);
      const noCup = was?.brewerDrank === false; // you didn't drink it (perhaps changed since the reply): nothing of yours to rate
      if (noCup) for (const k of ["rating", "tasteTags", "drankMl"]) delete f[k];
      switchGrinder(f, d, was);
      if (d.inventoryId != null && d.coffee == null) f.coffee = bagName(d.inventoryId) ?? "";
      if (d.recipeId != null) f.recipeName = recipes.find((r) => r.id === d.recipeId)?.name ?? "";
      if (d.brewerId != null) f.brewerName = gearName(d.brewerId) ?? null;
      if (d.grinderId != null) f.grinderName = gearName(d.grinderId) ?? null;
      if (d.waterId != null) f.waterName = water.find((w) => w.id === d.waterId)?.name ?? null;
      if (d.filters != null) f.filters = d.filters;
      // Another brewer has its own baskets: one by the same name, else none.
      if (d.puckPrep) f.puckPrep = d.puckPrep;
      if (d.accessories) f.accessories = d.accessories;
      if (d.basket) f.basket = d.basket;
      else if (d.brewerId != null && d.brewerId !== was.brewerId && was.basket) { const own = basketOn(gear.find((g) => g.id === d.brewerId)?.baskets, { name: was.basket.name }); f.basket = own ? usedBasket(own) : null; }
      if (d.photo && !was?.photos?.includes(d.photo)) f.photos = [...(was?.photos ?? []), d.photo].slice(0, MAX_BREW_PHOTOS);
      if (d.scales?.length && !noCup) f.sliders = { ...(was?.sliders ?? {}), ...Object.fromEntries(d.scales.map((x: any) => [x.id, x.stop])) };
      return { f, ...(d.brewedOn ? { brewedOn: d.brewedOn } : {}) };
    }
    if (kind === "recipes") {
      const f = only(d, ["name", "brewerId", "grinderId", "inventoryId", "waterId", "method", "roastLevel", "doseG", "waterG", "tempC", "grindSetting", "preGround", "grindSize", "grindTimeSec", "targetSec", "drink", "milkG", "milkType", "notes"]);
      switchGrinder(f, d, was);
      if (d.inventoryId != null) f.coffee = bagName(d.inventoryId) ?? "";
      else if (d.coffee) { f.coffee = d.coffee; f.inventoryId = null; }
      if (d.brewerId != null) f.brewerName = gearName(d.brewerId) ?? null;
      if (d.grinderId != null) f.grinderName = gearName(d.grinderId) ?? null;
      if (d.waterId != null) f.waterName = water.find((w) => w.id === d.waterId)?.name ?? null;
      if (d.filters != null) f.filters = d.filters;
      // Another brewer has its own baskets: one by the same name, else none.
      if (d.puckPrep) f.puckPrep = d.puckPrep;
      if (d.accessories) f.accessories = d.accessories;
      if (d.basket) f.basket = d.basket;
      else if (d.brewerId != null && d.brewerId !== was.brewerId && was.basket) { const own = basketOn(gear.find((g) => g.id === d.brewerId)?.baskets, { name: was.basket.name }); f.basket = own ? usedBasket(own) : null; }
      if (d.steps?.length) f.steps = d.steps.map((s: any) => ({ ...s, detail: s.detail ?? "" }));
      // How the Aiden brews it rides alongside the form (the recipe editor's own fields for an Aiden).
      return { f, ...(d.aidenProfile ? { aiden: d.aidenProfile } : {}) };
    }
    if (kind === "gear") return { f: { ...only(d, ["name", "type", "kind", "url", "acquiredDate", "price", "retiredDate", "brand", "details", "units", "burrs", "variants", "defaultMethod", "automatic", "photo"]), ...(d.blade && !isBlade(was) ? { category: BLADE_GRINDER } : {}), ...(d.baskets?.length ? { baskets: mergeBaskets(was?.baskets, d.baskets) } : {}) } };
    if (kind === "bags") return { f: only(d, ["name", "roaster", "origin", "processMethod", "decaffeination", "variety", "producer", "elevationLow", "elevationHigh", "species", "components", "roastLevel", "preGround", "grindSize", "roastDate", "purchaseDate", "tastingNotes", "amountG", "price", "url", "notes", "photo"]) };
    if (kind === "filters") return { f: only(d, ["name", "brand", "material", "color", "size", "shape", "packSize", "acquiredDate", "price", "notes", "photo"]) };
    return { f: only(d, ["name", "baseId", "volume", "volumeUnit", "notes"]), ...(d.additives?.length ? { lines: d.additives.map((l: any) => ({ ...l, concentrateId: l.concentrateId ?? null })) } : {}) };
  };

  /**
   * What a change draft changes, as "Coffee: 15 g → 18 g" lines, from the editor's starting state (so a grind converted
   * for a new grinder shows as converted). Long text is named, not quoted; a replaced step or mineral list says so.
   */
  const shapeName = (id: string | null | undefined) => (id ? filterCat?.shapes.find((s) => s.id === id)?.label ?? id : "—");
  /** What a new item is, in a few words under its name: enough to check a cart's worth without opening each. */
  const gist = (kind: Kind, d: any): string => {
    const grams = (v: unknown) => (v == null ? null : `${v} g`), amounts = d.doseG != null && d.waterG != null ? `${d.doseG} → ${d.waterG} g` : grams(d.doseG);
    const price = d.price != null ? money.fmt(Number(d.price)) : null;
    const said: Record<Kind, unknown[]> = {
      gear: [d.type === "other" ? d.kind : d.type, d.brand, price], filters: [d.brand, d.packSize ? `${d.packSize} in a pack` : null, price], bags: [d.roaster, grams(d.amountG), price],
      recipes: [d.brewerName ?? gear.find((g) => g.id === d.brewerId)?.name, amounts], brews: [amounts, d.rating != null ? `${d.rating}★` : null], waters: [],
    };
    return said[kind].filter((x) => x && String(x).toLowerCase() !== NOUN[kind]).join(" · ");
  };
  const summary = (kind: Kind, d: any, was: any): string[] => {
    if (!was) return [];
    const start = changes(kind, d, was), f = start.f as Record<string, any>;
    const show = (v: any, unit?: string) => {
      if (unit === "blend") return blendWords({ components: v }) ?? "single origin";
      if (unit === "filters") return filtersWords(v) ?? "—";
      if (unit === "prep") return prepWords(v) ?? "—";
      if (unit === "accessories") return accessoryWords(v) ?? "—";
      if (unit === "basket") return basketWords(v) ?? "—";
      if (unit === "baskets") return v?.length ? v.map((x: any) => basketWords(x)).join(", ") : "—";
      if (v == null || v === "" || (Array.isArray(v) && !v.length)) return "—";
      if (Array.isArray(v)) return v.join(", ");
      if (unit === "g") return `${v} g`;
      if (unit === "temp") return temp.fmt(v);
      if (unit === "elev") return elev.fmt({ elevationLow: v, elevationHigh: null }) ?? "—";
      if (unit === "decaf") return DECAFFEINATION_METHODS[v as Decaffeination] ?? "—";
      if (unit === "material") return MATERIAL_LABELS[v as keyof typeof MATERIAL_LABELS] ?? String(v);
      if (unit === "color") return COLOR_LABELS[v as keyof typeof COLOR_LABELS] ?? String(v);
      if (unit === "size") return sizeLabel(v) ?? "—";
      if (unit === "kind") return CATEGORY_LABELS[v as string]?.replace(/s$/, "") ?? String(v);
      if (unit === "yesno") return v ? "yes" : "no";
      if (unit === "date") return fmtDate(v);
      if (unit === "gear") return v === "other" ? "accessory" : String(v);
      if (unit === "money") return money.fmt(Number(v));
      if (unit === "time") return `${Math.floor(v / 60)}:${String(Math.round(v % 60)).padStart(2, "0")}`;
      return String(v);
    };
    const lines = FIELDS[kind].filter(([k, , unit]) => k in f && (unit === "filters" ? filtersKey(f[k]) !== filtersKey(was[k]) : unit === "prep" ? prepKey(f[k]) !== prepKey(was[k]) : unit === "accessories" ? accessoriesKey(f[k]) !== accessoriesKey(was[k]) : unit === "basket" ? basketKey(f[k]) !== basketKey(was[k]) : !same(f[k], was[k]))).map(([k, label, unit]) => unit === "text" ? `${label} changed` : `${label}: ${show(was[k], unit)} → ${show(f[k], unit)}`);
    if (kind === "brews" && start.brewedOn && start.brewedOn !== localDay(was.brewedAt)) lines.push(`Brewed on: ${localDay(was.brewedAt)} → ${start.brewedOn}`);
    if (kind === "brews" && f.sliders) for (const s of brewVocab?.sliders ?? []) {
      const a = was.sliders?.[s.id], b = f.sliders[s.id];
      if (b != null && a !== b) lines.push(`${s.label}: ${a == null ? "—" : stepWord(s, a)} → ${stepWord(s, b)}`);
    }
    // A blend's components: what changed in each, field by field (the blend line alone reads the same when only, say, a producer moved).
    if (kind === "bags" && "components" in f && !same(f.components, was.components)) {
      const before: any[] = was.components ?? [], after: any[] = f.components ?? [];
      const PART: [string, string, string?][] = [["name", "Name"], ["origin", "Origin"], ["processMethod", "Process"], ["decaffeination", "Decaffeination", "decaf"], ["species", "Species"], ["variety", "Variety"], ["producer", "Producer"], ["elevationLow", "Elevation", "elev"], ["elevationHigh", "Elevation top", "elev"], ["pct", "Share"]];
      if (before.length >= 2 && after.length >= 2) {
        const i = lines.findIndex((l) => l.startsWith("Blend:"));
        const detail: string[] = [];
        for (let n = 0; n < Math.max(before.length, after.length); n++) {
          const a0 = before[n], b0 = after[n], who = `Component ${n + 1}${(b0 ?? a0)?.origin || (b0 ?? a0)?.name ? ` (${(b0 ?? a0).origin ?? (b0 ?? a0).name})` : ""}`;
          if (!a0) { detail.push(`${who}: added`); continue; }
          if (!b0) { detail.push(`${who}: removed`); continue; }
          for (const [k, label, unit] of PART) if (!same(a0[k] ?? null, b0[k] ?? null)) detail.push(`${who} · ${label}: ${k === "pct" ? (a0[k] == null ? "—" : `${a0[k]}%`) : show(a0[k], unit)} → ${k === "pct" ? (b0[k] == null ? "—" : `${b0[k]}%`) : show(b0[k], unit)}`);
        }
        if (detail.length) lines.splice(i >= 0 ? i : lines.length, i >= 0 ? 1 : 0, ...detail);
      }
    }
    if (kind === "recipes" && f.steps) lines.push(`Steps: ${was.steps?.length ?? 0} replaced with ${f.steps.length}`);
    else if (kind === "recipes" && stepsFollowWater(f, was)) lines.push("Steps: water targets scaled to the new water");
    if (kind === "recipes" && start.aiden) lines.push("Fellow Aiden: new bloom, pulses and temperatures");
    if (kind === "brews" && f.photos) lines.push("Photo added");
    if (f.photo && f.photo !== was.photo) lines.push(was.photo ? "New photo" : "Photo added");
    if (kind === "filters" && f.shape && f.shape !== was.fits?.[0]) lines.push(`Shape: ${shapeName(was.fits?.[0])} → ${shapeName(f.shape)}`);
    if (kind === "waters" && start.lines) lines.push(`Minerals: ${was.lines?.length ?? was.additives?.length ?? 0} replaced with ${start.lines.length}`);
    if (kind === "waters" && f.baseId && f.baseId !== was.baseId) lines.push("Base water changed");
    return lines;
  };

  /** A change of brewer or method that leaves the recorded filter on something it doesn't fit (null: nothing to check). */
  const filterLeftOver = (kind: Kind, d: any, was: any): string | null => {
    if (!was || (kind !== "brews" && kind !== "recipes") || !was.filters?.length || d.filters != null || (d.brewerId == null && d.method == null)) return null;
    const brewer = gear.find((g) => g.id === (d.brewerId ?? was.brewerId)), method = d.method ?? (d.brewerId != null ? brewer?.defaultMethod : was.method) ?? null;
    const odd = brewer && (was.filters as NonNullable<FiltersUsed>).some((x) => { const own = filters.find((y) => y.id === x.id); return own && filterFitsBrewer(own.fits, brewer, method) === false; });
    return odd ? `Open it to check: the filter is still ${filtersWords(was.filters)}, which isn't a shape ${brewer.name} takes.` : null;
  };
  /** A recipe change with new water but not new steps: the steps' targets follow it, as in the recipe editor. */
  const stepsFollowWater = (f: Record<string, any>, was: any) => !f.steps && f.waterG != null && was.waterG && f.waterG !== was.waterG && (was.steps ?? []).some((s: Step) => s.targetWaterG != null);
  /** What a new method or brewer would clear on saving (the drink, the puck prep), which the summary doesn't list. */
  const cleared = (kind: Kind, d: any, was: any): string[] => {
    if (!was || !brewVocab || (kind !== "brews" && kind !== "recipes")) return [];
    const f = changes(kind, d, was).f as Record<string, any>;
    if (!("method" in f || "brewerId" in f)) return [];
    const method = f.method ?? was.method ?? methodOf({ method: null, brewerId: f.brewerId ?? was.brewerId ?? null }, gear);
    return [
      ...((was.drink || was.milkG != null || was.milkType) && !asksDrink(method, brewVocab) ? [drinkWords(was) || "the drink"] : []),
      ...(was.puckPrep?.length && method != null && !asksPrep(method, brewVocab) ? [`its puck prep (${prepWords(was.puckPrep)})`] : []),
    ];
  };
  /**
   * Why a change has to be reviewed in its editor instead of applied with one tap (null: Apply is offered). Apply saves
   * exactly the before → after lines shown, so anything the editor would ask the person to look at goes to the editor.
   */
  const needsReview = (kind: Kind, d: any, was: any, photo = false): string | null => {
    if (!was || (!photo && !summary(kind, d, was).length)) return "nothing to apply";
    const f = changes(kind, d, was).f as Record<string, any>;
    if (kind === "gear" && f.type && f.type !== was.type) return "another kind of gear";
    // A drink for a brew or recipe that isn't espresso or moka would be dropped on saving: the editor shows why.
    const method = f.method ?? was.method ?? methodOf({ method: null, brewerId: f.brewerId ?? was.brewerId ?? null }, gear);
    if ((kind === "brews" || kind === "recipes") && (f.drink || f.milkG != null || f.milkType) && brewVocab && !asksDrink(method, brewVocab)) return "a drink for a method that isn't espresso or moka";
    if (cleared(kind, d, was).length) return CLEARS;
    if (filterLeftOver(kind, d, was)) return "a filter that doesn't fit";
    // Another material can end the count of what's left: its editor shows that.
    if (kind === "filters" && f.material && f.material !== was.material && was.left != null) return "a counted filter's material";
    // How it's brewed on an Aiden has to be something the Aiden takes: the editor makes it so, and shows it.
    if (kind === "recipes" && (d.aidenProfile || ["doseG", "waterG", "tempC", "steps", "method", "brewerId"].some((k) => k in f)) && gear.some((g) => g.id === (f.brewerId ?? was.brewerId) && g.profiles === AIDEN_PROFILES)) return "how it's brewed on the Aiden";
    if (kind === "recipes" && f.name && fellowsOwn(was.aidenProfile)) return "one of Fellow's own";
    if (kind === "recipes" && f.steps) return validateBrewPlan(f.name ?? was.name, f.doseG ?? was.doseG, f.waterG ?? was.waterG, f.steps);
    if (kind === "recipes" && stepsFollowWater(f, was) && hasUnscaledQuantities(was.steps ?? [])) return "steps with written quantities";
    return null;
  };
  /** One tap: the change saved through the same API its editor uses, with nothing but what the summary lists. */
  const applyChange = async (index: number, item: number, kind: Kind, d: any, was: any, quiet = false): Promise<boolean> => {
    const key = `apply:${index}:${item}:${kind}`;
    if (running[key]) return false;
    setRunning((r) => ({ ...r, [key]: true }));
    return act(async () => {
      const start = changes(kind, await withPhoto(index, item, kind, d), was), f: Record<string, any> = { ...start.f };
      for (const k of ["coffee", "notes", "recipeName", "url"]) if (k in f) f[k] = f[k] || null;
      if (kind === "bags") await api.put(`/api/inventory/${was.id}`, f);
      else if (kind === "brews") {
        // As in the brew editor: another day is noon local time on it (today: now), the same day keeps the time.
        const day = start.brewedOn && start.brewedOn !== localDay(was.brewedAt) ? start.brewedOn : null;
        const [y, m, dd] = (day ?? "").split("-").map(Number);
        await api.put(`/api/brews/${was.id}`, { ...f, ...(day ? { brewedAt: (day === localDay(new Date().toISOString()) ? new Date() : new Date(y, m - 1, dd, 12)).toISOString() } : {}) });
      } else if (kind === "recipes") {
        const steps: Step[] = f.steps ?? (stepsFollowWater(f, was) ? scaleSteps(was.steps, was.waterG, f.waterG) : was.steps ?? []);
        const body = { ...was, ...f, coffee: (f.coffee ?? was.coffee) || null, notes: (f.notes ?? was.notes) || null, steps: steps.map((s) => ({ ...s, detail: s.detail || null })) };
        await api.put(`/api/recipes/${was.id}`, body);
      } else if (kind === "gear") await api.put(`/api/gear/${was.id}`, { ...was, ...f });
      else if (kind === "filters") {
        // The count isn't sent, so it stays as it is.
        const { shape, ...rest } = f;
        await api.put(`/api/filters/${was.id}`, { name: was.name, brand: was.brand, material: was.material, color: was.color, size: was.size, packSize: was.packSize, notes: was.notes, source: was.source, fits: shape ? [shape] : was.fits, ...rest });
      } else {
        // As in the water editor: a library base brings its own hardness, so a custom base's name and numbers go.
        const body = { ...was, ...f, ...(start.lines ? { additives: start.lines } : {}) };
        if (body.baseId) Object.assign(body, { baseName: null, baseGh: null, baseKh: null });
        await api.put(`/api/water/${was.id}`, body);
      }
      markDone(index, keyOf(kind, item), { label: APPLIED[kind], value: f });
      await reload(RELOADS[kind]).catch(() => {});
    }, quiet ? undefined : APPLIED[kind]).finally(() => setRunning((r) => { const { [key]: _, ...rest } = r; return rest; }));
  };

  /** The change drafts of a reply that one tap can save, each to another item. */
  const applicable = (index: number, m: Message) => {
    const seen = new Set<string>();
    return !m.drafts ? [] : KINDS.flatMap((kind) => (m.drafts![kind] as any[]).flatMap((d, item) => {
      const was = target(kind, d), id = `${kind}:${was?.id}`;
      if (!was || m.done?.[keyOf(kind, item)] || seen.has(id) || edits.current[editKey({ kind, index, item })] || needsReview(kind, d, was, photoReady(index, item, kind, d))) return [];
      seen.add(id);
      return [{ kind, item, d, was }];
    }));
  };
  /* ---------- a draft's photo, from its product page ---------- */
  const [found, setFound] = useState<Record<string, Found>>({});
  const asked = useRef(new Set<string>());
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  /** By the reply's own time, not its place in the chat: a new conversation's cards never get an earlier one's photos. */
  const photoKey = (index: number, kind: Kind, item: number) => `${messages[index]?.at}:${kind}:${item}`;
  /** A new gear or filter draft without a price yet, not opened in its editor: one found on the web is filled in. */
  const wantsPrice = (d: any, key: Editing) => d.editId == null && (key.kind === "gear" || key.kind === "filters") && d.price == null && !edits.current[editKey(key)];
  /** Looked up by itself: a new one short of a photo or a price, once (`looked` stays with the kept conversation). */
  const wantsLookup = (d: any, key: Editing) => search && !d.looked && d.editId == null && LOOKED_UP.includes(key.kind) && Boolean(d.name) && ((!d.photo && !d.photoId) || wantsPrice(d, key));
  /**
   * A draft's photo and price: its pages in turn until one has photos, then a search of its own for other shops when there's still no photo
   * (or no price for a new one). `again`: asked for with the button, so it searches whatever was tried before.
   */
  const findPhotos = (at: Editing, d: any, pages: string[], again = false) => {
    const key = photoKey(at.index, at.kind, at.item), reply = messages[at.index]?.at;
    if (asked.current.has(key) && !again) return;
    asked.current.add(key);
    const hasPhoto = Boolean(d.photo || d.photoId), was = target(at.kind, d) as any, name = d.name ?? was?.name, brand = d.brand ?? d.roaster ?? was?.brand ?? was?.roaster ?? null;
    const canSearch = search && LOOKED_UP.includes(at.kind) && Boolean(name);
    let state: Found = { state: "loading", photos: [], picked: null, rest: [] }, price = wantsPrice(d, at);
    // A photo tapped meanwhile stays the picked one.
    const put = (f: Partial<Found>) => { state = { ...state, ...f }; const now = state; if (alive.current) setFound((all) => ({ ...all, [key]: { ...now, picked: now.state === "ready" && all[key]?.picked && now.photos.includes(all[key].picked!) ? all[key].picked : now.picked } })); };
    // By the reply's time, so a new conversation's cards never get it.
    const patch = (change: (x: any) => any) => { if (alive.current) setMessages((all) => all.map((m) => (m.role === "assistant" && m.at === reply && m.drafts ? { ...m, drafts: { ...m.drafts, [at.kind]: (m.drafts[at.kind] as any[]).map((x, n) => (n === at.item ? change(x) : x)) } } : m))); };
    const takePrice = (found?: number | null, notes: string[] = []) => {
      if (!price || found == null) return;
      price = false;
      patch((x) => (x.price != null || edits.current[editKey(at)] ? x : { ...x, price: found, warnings: [...new Set([...(x.warnings ?? []), ...notes])] }));
    };
    if (!hasPhoto) put({ doing: undefined });
    void inTurn(async () => {
      const failed: { site: string; message: string; busy: boolean }[] = [], site = (url: string) => new URL(url).hostname.replace(/^www\./, "");
      const missing = () => !hasPhoto && state.state !== "ready";
      const read = async (list: string[]) => {
        for (const [i, url] of list.entries()) {
          // The first with photos gives the photo; the rest are only read while a price is still wanted.
          if (!alive.current || (!missing() && !price)) return;
          try { const r = await findPagePhotos(url); if (missing()) put({ state: "ready", photos: r.photos, picked: r.photos[0], rest: list.slice(i + 1), doing: undefined }); takePrice(r.price, r.notes); }
          catch (e: any) { failed.push({ site: site(url), message: e instanceof Error ? e.message : "No photo was found.", busy: e?.body?.busy === true }); }
        }
      };
      await read(pages);
      // By itself once: a new one short of either, or a photo asked for that none of its pages had.
      if (alive.current && canSearch && (again ? missing() : !d.looked && (missing() || price))) {
        put({ doing: missing() ? "Looking in more shops…" : "Looking for a price…" });
        patch((x) => ({ ...x, looked: true }));
        try {
          const r = await api.post<{ pages: string[]; price: number | null; notes: string[] }>("/api/assistant/product", { kind: at.kind, name, brand, tried: [...new Set([...(d.photoPages ?? []).map(site), ...failed.map((x) => x.site)])].slice(0, 20) });
          takePrice(r.price, r.notes);
          if (missing() || price) await read(r.pages);
        } catch { /* the pages tried are named below */ }
      }
      if (hasPhoto || state.state === "ready") return put({ doing: undefined });
      put({ state: "none", doing: undefined, message: failed.length === 1 && !canSearch ? failed[0].message : failed.length || !pages.length ? "No photo was found in the shops tried." : "The photos found couldn't be loaded.", again: canSearch || failed.some((x) => x.busy) });
    });
  };
  useEffect(() => {
    messages.forEach((m, index) => {
      if (!m.drafts || Date.now() - (m.at ?? 0) > FRESH_MS) return;
      for (const kind of KINDS) (m.drafts[kind] as any[]).forEach((d, item) => {
        if (m.done?.[keyOf(kind, item)] || target(kind, d) === undefined) return;
        const at = { kind, index, item };
        if ((d.photoPages?.length && !d.photo && !d.photoId) || wantsLookup(d, at)) findPhotos(at, d, d.photoPages ?? []);
      });
    });
  }, [messages]); // eslint-disable-line react-hooks/exhaustive-deps
  /** The draft with its picked photo copied to Brewlab: kept on the draft, so it's copied once. */
  const withPhoto = async (index: number, item: number, kind: Kind, d: any): Promise<any> => {
    const picked = found[photoKey(index, kind, item)]?.picked;
    const sent = d.photoId ? pictures[d.photoId] : undefined;
    if (d.photo || (!picked && !sent)) return d;
    const photo = await uploadPhoto(sent ? sentPhotoFile(sent) : await pagePhotoFile(picked!), kind === "bags" ? "bag" : kind === "brews" ? "brew" : "gear"), next = { ...d, photo };
    setMessages((all) => all.map((m, i) => (i === index && m.drafts ? { ...m, drafts: { ...m.drafts, [kind]: (m.drafts[kind] as any[]).map((x, j) => (j === item ? next : x)) } } : m)));
    return next;
  };
  /** A photo to save with this draft: copied already, or picked on its card. */
  const photoReady = (index: number, item: number, kind: Kind, d: any) => Boolean(d.photo || (d.photoId && pictures[d.photoId]) || found[photoKey(index, kind, item)]?.picked);
  /** Opens a draft's editor, its photo filled in. A photo that can't be copied doesn't keep the editor shut. */
  const review = async (key: Editing, open: () => unknown) => {
    const d: any = messages[key.index]?.drafts?.[key.kind][key.item], k = `photo:${key.index}:${key.kind}:${key.item}`;
    if (running[k]) return;
    if (d && !edits.current[editKey(key)] && !d.photo && photoReady(key.index, key.item, key.kind, d)) {
      setRunning((r) => ({ ...r, [k]: true }));
      try { await withPhoto(key.index, key.item, key.kind, d); } catch (e: any) { toast(e.message); }
      finally { setRunning(({ [k]: _, ...rest }) => rest); }
    }
    if (alive.current) open();
  };
  const [applyingAll, setApplyingAll] = useState(false);
  const applyAll = async (index: number, m: Message) => {
    if (applyingAll) return;
    setApplyingAll(true);
    let ok = 0;
    for (const x of applicable(index, m)) if (await applyChange(index, x.item, x.kind, x.d, x.was, true)) ok++;
    setApplyingAll(false);
    if (ok) toast(`${ok} change${ok === 1 ? "" : "s"} saved`);
  };

  const cur = editing ? messages[editing.index]?.drafts?.[editing.kind][editing.item] as any : null;
  const was: any = editing && cur ? target(editing.kind, cur) : null;
  // What each draft was saved as, so its editor reopened by "Start over from the suggestion" saves to the same item.
  const savedAs = useRef<Record<string, number>>({});
  const saved = (id?: number) => { if (editing && typeof id === "number") savedAs.current[editKey(editing)] = id; if (editing) markDone(editing.index, keyOf(editing.kind, editing.item), { label: SAVED[editing.kind], value: edits.current[editKey(editing)]?.f ?? cur }); };
  const asOpened = useRef<{ id: string; json: string } | null>(null);
  const draftProps = editing ? {
    resume: edits.current[editKey(editing)] ?? (was ? changes(editing.kind, cur, was) : undefined),
    onEdit: (state: Record<string, any>) => {
      // Only opened and looked at isn't edited: the card keeps its photo and Apply.
      const key = editKey(editing), id = `${key}#${restarts}`, json = JSON.stringify(state);
      if (asOpened.current?.id !== id) asOpened.current = { id, json };
      if (!edits.current[key] && asOpened.current.json === json) return;
      edits.current[key] = state; setEditsChanged((n) => n + 1);
    },
    onDiscard: () => { delete edits.current[editKey(editing)]; setRestarts((n) => n + 1); setEditsChanged((n) => n + 1); },
    warnings: cur?.warnings ?? [], aiEdit: Boolean(was), changes: summary(editing.kind, cur, was), onSaved: saved, onClose: () => { asOpened.current = null; setEditing(null); },
    savedId: savedAs.current[editKey(editing)] ?? null,
  } : null;
  const initial: Partial<Recipe> | undefined = editing?.kind === "recipes" && !was && cur ? { name: cur.name ?? "", brewerId: cur.brewerId, grinderId: cur.grinderId, inventoryId: cur.inventoryId, waterId: cur.waterId ?? null, coffee: cur.inventoryId != null ? bagName(cur.inventoryId) ?? null : cur.coffee ?? null, method: cur.method, roastLevel: cur.roastLevel, doseG: cur.doseG ?? undefined, waterG: cur.waterG ?? undefined, tempC: cur.tempC, grindSetting: cur.grindSetting, preGround: cur.preGround ?? null, grindSize: cur.grindSize ?? null, grindTimeSec: cur.grindTimeSec ?? null, targetSec: cur.targetSec ?? null, drink: cur.drink ?? null, milkG: cur.milkG ?? null, milkType: cur.milkType ?? null, basket: cur.basket ?? null, puckPrep: cur.puckPrep ?? null, accessories: cur.accessories ?? null, filters: cur.filters ?? null, notes: cur.notes, steps: cur.steps } : undefined;

  const privacy = <details className="assistant-privacy small"><summary>What gets sent?</summary><p>Your last 20 messages and a short summary go to your AI provider: your gear (with dates and what you paid) and coffee filters, the bags in your Stash, your recipe names, your 5 latest brews and your Brew setup settings, plus the bag, recipe or brew you asked about. The assistant looks up anything else it needs (only what you can see in Brewlab) and each reply says what it looked at. With web search on, a new item with no photo or price found gets one more search with just its name and brand. Photos you add go with your messages (the latest six); photos on your own brews go only when you ask about how they look. It can't change anything: drafts are saved only when you choose Save, changes only when you tap Apply or Save, and actions only when you tap them. {keepDays > 0 ? `This conversation is kept on this device for ${keepDays === 1 ? "a day" : `${keepDays} days`} (Settings → AI & Discover), never on the server.` : "Conversations last only while open."} {search ? "When your records don't cover something, the assistant may search the web; pages it used are listed under its answer." : "The assistant does not search the web."}</p></details>;
  return <InsideAssistant.Provider value={true}>
    <FullScreen title="Brewlab assistant" onClose={close} footer={<div className="assistant-foot">
      {attached.length > 0 && <ul className="plain chat-attached" aria-label="Photos to send" data-testid="assistant-attached">{attached.map((p, i) => <li key={p.id}><RemovablePhoto src={p.thumb} alt={`Photo ${i + 1} to send`} label={`Remove photo ${i + 1}`} disabled={busy} onRemove={() => { setAttached((all) => all.filter((x) => x.id !== p.id)); setPictures(({ [p.id]: _, ...rest }) => rest); }} /></li>)}</ul>}
      <div className="assistant-compose"><button type="button" className="icon-action" aria-label="Add photos" title="Add photos" disabled={busy || adding || attached.length >= MAX_CHAT_PHOTOS} onClick={() => photoInput.current?.click()} data-testid="assistant-add-photo"><Glyph name="camera" /></button>
      <input ref={photoInput} type="file" accept="image/*" multiple hidden aria-label="Photos to send" data-testid="assistant-photo-input" onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; void addPhotos(files); }} />
      <label className="sr-only" htmlFor="assistant-message">Message</label><textarea ref={input} id="assistant-message" rows={2} maxLength={4000} disabled={busy} enterKeyHint={enterSends() ? "send" : "enter"} value={text} onChange={(e) => setText(e.target.value)} onPaste={(e) => { const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/")); if (files.length) { e.preventDefault(); void addPhotos(files); } }} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && enterSends()) { e.preventDefault(); void send(); } }} placeholder={focus ? `Ask about ${focus.label}…` : "Ask anything about your coffee…"} />{busy ? <button type="button" onClick={stop}>Stop</button> : <button type="button" className="primary" disabled={(!text.trim() && !attached.length) || adding} onClick={send}>Send</button>}</div></div>}>
      <div className="assistant-chat" data-testid="assistant" role="log" aria-live="polite" aria-label="Conversation">
        {continuedFrom != null && messages.length > 0 && <div className="assistant-continued small" data-testid="assistant-continued"><span className="muted">Continuing your conversation from {new Date(continuedFrom).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}.</span> <button type="button" className="link small" disabled={busy} onClick={startOver}>New conversation</button></div>}
        {focus && <div className="assistant-about small" data-testid="assistant-about"><span className="muted">About</span> <strong>{focus.label}</strong><button type="button" className="link small" onClick={() => setFocus(null)} aria-label={`Stop asking about ${focus.label}`}>Clear</button></div>}
        {!messages.length && <div className="assistant-welcome"><h3>{focus ? `What would you like to know about ${focus.label}?` : "What would you like to brew?"}</h3><p className="muted">Ask about your coffee, or have it draft a change for you to review.</p>{!focus && <div className="chips">{EXAMPLES.map((s) => <button className="chip" type="button" key={s} onClick={() => pick(s)}>{s}</button>)}</div>}{privacy}</div>}
        {messages.map((m, i) => {
          const count = m.drafts ? KINDS.reduce((n, k) => n + m.drafts![k].length, 0) : 0;
          return <div className={`assistant-message ${m.role}`} key={i}><span className="assistant-speaker">{m.role === "user" ? "You" : "Brewlab"}</span><div className="assistant-bubble">
            {!!m.photos?.length && <ChatPhotos label="Photos you sent" photos={m.photos.map((p) => ({ key: p.id, thumb: p.thumb, full: pictures[p.id] ? `data:image/jpeg;base64,${pictures[p.id]}` : p.thumb }))} />}
            {m.text && <div className="as-written">{m.text}</div>}
            {!!m.viewed?.length && <ChatPhotos label="Brew photos it looked at" testId="assistant-viewed" photos={m.viewed.map((p) => ({ key: p.photo, thumb: p.photo, full: p.photo, caption: brewDay(p.brewId) }))} />}
            {!!m.lookups?.length && <p className="assistant-lookups muted small" data-testid="assistant-lookups">Looked at {m.lookups.join(", ")}</p>}
            {!!m.sources?.length && <div className="assistant-sources small"><span className="muted">Sources</span><ul>{m.sources.map((x, j) => { const url = httpUrl(x.url); return url ? <li key={j}><a href={url} target="_blank" rel="noopener noreferrer">{x.title}</a></li> : null; })}</ul></div>}
            {!!m.warnings?.length && <ul className="assistant-warnings muted small">{m.warnings.map((w, j) => <li key={j}>{w}</li>)}</ul>}
          </div>
          {(count > 0 || !!m.actions?.length) && <ul className="assistant-offers" data-testid="assistant-offers">
            {m.drafts && KINDS.flatMap((k) => m.drafts![k].map((d: any, j) => {
              const done = m.done?.[keyOf(k, j)];
              if (done) return <li key={`${k}${j}`} className="assistant-saved small" role="status">✓ {done.label}{count > 1 && (d.name || d.coffee || (k !== "brews" && target(k, d))) ? `: ${d.name ?? d.coffee ?? (target(k, d) as any).name}` : ""}</li>;
              const label = draftLabel(k, d, count > 1);
              if (!label) return <li key={`${k}${j}`} className="muted small">That {NOUN[k]} isn't loaded here, so the change can't be opened.</li>;
              const was: any = target(k, d), key = { kind: k, index: i, item: j }, lines = summary(k, d, was);
              const match = k === "gear" && d.editId == null && library ? libraryMatch(d, library) : null;
              const title = was ? (k === "brews" ? `Brew of ${new Date(was.brewedAt).toLocaleDateString()}` : was.name) : (k === "brews" ? d.coffee ?? bagName(d.inventoryId) : match?.name ?? d.name) || `New ${NOUN[k]}`;
              const gone = cleared(k, d, was);
              const why = gone.length ? <>Open it to check: {gone.join(" and ")} would be cleared, since the new method doesn't have {gone.length > 1 ? "them" : "it"}.</> : filterLeftOver(k, d, was);
              // Edited in its editor already: those edits are saved there, not replaced by the suggestion.
              const apply = was && !edits.current[editKey(key)] && !needsReview(k, d, was, photoReady(i, j, k, d));
              const pageKey = photoKey(i, k, j), page = found[pageKey], opening = !!running[`photo:${i}:${k}:${j}`];
              // Nothing but a photo to change, and none found: the editor is where one is added.
              const noPhoto = was && !lines.length && !apply && !d.photo && !d.photoId && (!d.photoPages?.length || page?.state === "none") && !edits.current[editKey(key)];
              const name = k === "brews" ? null : was?.name;
              return <li key={`${k}${j}`}>
                <div className="assistant-offer">
                  <div className="assistant-offer-text"><strong>{title}</strong>
                    {!was && title !== `New ${NOUN[k]}` && <span className="muted small">New {NOUN[k]}{gist(k, d) && ` · ${gist(k, d)}`}{match ? " · from the library" : ""}{k === "recipes" && d.aidenProfile ? <span data-testid="assistant-aiden"> · for the Fellow Aiden</span> : ""}</span>}
                    {lines.length > 0 && <ul className="assistant-changes small" data-testid="assistant-changes">{lines.map((l, n) => <li key={n}>{l}</li>)}</ul>}
                    {(d.photoPages?.length > 0 || d.photo || d.photoId || page) && !edits.current[editKey(key)] && <DraftPhoto name={title} old={was?.photo ?? null} photo={d.photo ?? (d.photoId && pictures[d.photoId] ? `data:image/jpeg;base64,${pictures[d.photoId]}` : null)} gone={Boolean(d.photoId && !d.photo && !pictures[d.photoId])} page={page} disabled={opening || !!running[`apply:${i}:${j}:${k}`]}
                      onFind={() => findPhotos(key, d, d.photoPages ?? [], true)} onPick={(picked) => setFound((all) => ({ ...all, [pageKey]: { ...all[pageKey], picked } }))}
                      onNone={() => findPhotos(key, d, page?.rest ?? [], true)} />}
                    {noPhoto && !d.photoPages?.length && !d.warnings?.length && <p className="muted small">No page with its photo was found.</p>}
                    {why && <p className="muted small" data-testid="assistant-review-why">{why}</p>}
                    {!!d.warnings?.length && <ul className="assistant-warnings muted small">{d.warnings.map((w: string, n: number) => <li key={n}>{w}</li>)}</ul>}
                  </div>
                  <div className="assistant-offer-buttons">
                    {match && <button aria-label="Review as custom gear" disabled={opening} onClick={() => void review(key, () => setEditing(key))}>As custom</button>}
                    {match ? <button className="primary" aria-label={`Review ${match.name} from the library`} disabled={opening} onClick={() => void review(key, () => fromLibrary(i, j, match))}>Review</button>
                      : <button className={apply || count > 1 ? "" : "primary"} aria-label={noPhoto ? `Add photo to ${title}` : label} disabled={opening} onClick={() => void review(key, () => setEditing(key))}>{noPhoto ? "Add photo" : "Review"}</button>}
                    {apply && <button className={applicable(i, m).length > 1 ? "" : "primary"} data-testid="assistant-apply" aria-label={`Apply ${lines.length > 1 ? "these changes" : "this change"}${count > 1 && name ? ` to ${name}` : ""}`}
                      disabled={!!running[`apply:${i}:${j}:${k}`]} onClick={() => applyChange(i, j, k, d, was)}>Apply</button>}
                  </div>
                </div>
              </li>;
            }))}
            {m.actions?.map((a, j) => {
              const done = m.done?.[keyOf("action", j)], label = actionLabel(a);
              return done ? <li key={`a${j}`} className="assistant-saved small" role="status">✓ {done.label}</li>
                : <li key={`a${j}`} className="assistant-offer"><div className="assistant-offer-text"><strong>{label}</strong></div>
                  <div className="assistant-offer-buttons"><button className="primary" data-testid="assistant-action" aria-label={`Confirm: ${label}`} disabled={!!running[a.opId ?? `${i}:${j}`]} onClick={() => runAction(i, j, a, actionDone(a))}>Confirm</button></div></li>;
            })}
            {applicable(i, m).length > 1 && <li className="assistant-offer-all"><button className="primary" data-testid="assistant-apply-all" disabled={applyingAll} onClick={() => void applyAll(i, m)}>Apply all {applicable(i, m).length} changes</button></li>}
          </ul>}</div>;
        })}
        {busy && <div className="assistant-thinking" data-testid="assistant-status">{status ?? "Thinking…"}{search && !status ? " A web search can take a minute." : ""}</div>}
        {messages.length > 0 && <div className="row wrap assistant-tools">{privacy}<button type="button" className="link small" disabled={busy} onClick={startOver} data-testid="assistant-new">New conversation</button></div>}
        <ErrorBox error={error} /><div ref={end} />
      </div>
    </FullScreen>
    {editing && cur && draftProps && <Fragment key={`${editKey(editing)}#${restarts}`}>
      {editing.kind === "brews" && <BrewForm brew={was ?? null} draft={was ? undefined : cur} {...draftProps} />}
      {editing.kind === "recipes" && (was ? <RecipeEditor recipe={was} {...draftProps} /> : initial && <RecipeEditor recipe={null} initial={initial} aidenDraft={cur.aidenProfile ?? null} onBrew={(plan, mode) => { setEditing(null); setBrewMode(mode ?? "timer"); setBrewing(plan); }} {...draftProps} />)}
      {editing.kind === "gear" && ((cur.type ?? was?.type) === "other" && !editing.template) && <AccessoryEditor item={was ?? null} draft={was ? undefined : cur} {...draftProps} />}
      {editing.kind === "gear" && ((cur.type ?? was?.type) !== "other" || editing.template) && <GearEditor item={was ?? null} template={was ? undefined : editing.template} draft={was ? undefined : editing.template ? { ...NO_GEAR_DRAFT, photo: cur.photo, acquiredDate: cur.acquiredDate, price: cur.price, retiredDate: cur.retiredDate } : cur} {...draftProps} />}
      {editing.kind === "bags" && <BagForm bag={was ?? null} draft={was ? undefined : cur} {...draftProps} />}
      {editing.kind === "waters" && <WaterEditor water={was ?? null} draft={was ? undefined : cur} {...draftProps} />}
      {editing.kind === "filters" && <FilterEditor item={was ?? null} draft={was ? undefined : cur} {...draftProps} onSaved={(f) => { saved(f.id); setEditing(null); }} />}
    </Fragment>}
    {brewing && <ScaleDialog plan={brewing} startAtTimer={brewMode === "timer"} startAtLog={brewMode === "log"} onClose={() => setBrewing(null)} />}
  </InsideAssistant.Provider>;
}
