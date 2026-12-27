// CoffeeJSON (docs/COFFEEJSON.md): open what someone sent (a file or a share link) and share a recipe or a bag of yours.
// The server reads and writes the format (src/server/routes-coffeejson.ts). Opening shows what's in it: its coffees go to
// the Stash through the bag editor, its recipes open as unsaved drafts in the recipe editor (linked to the coffee's bag),
// and nothing is saved until the person saves it.
import { GRIND_SIZE_LABELS } from "../../shared/grindsize";
import { useEffect, useRef, useState } from "react";
import { api, type Bag, type Recipe } from "../api";
import { copyText, ErrorBox, Field, FullScreen, useData } from "../ui";
import type { ImportedDocument, ImportedRecipe } from "../../shared/coffeejson";
import { FILE_MAX_BYTES } from "../../shared/coffeejson";
import { localDay } from "../../shared/filters";
import { RecipeEditor } from "./Recipes";
import { BagForm } from "./Stash";
import { ScaleDialog, type BrewPlan } from "./ScaleDialog";
import { QrScanner } from "./QrScanner";

/** The recipe editor's starting values and notes for an opened recipe (linked to a bag when its coffee has one). */
export function importedDraft(x: ImportedRecipe, bag?: { id: number; name: string } | null): { initial: Partial<Recipe>; warnings: string[] } {
  const pick = x.grind.find((o) => o.grinderId === x.draft.grinderId);
  // The sender's setting is theirs; a converted one is Brewlab's own conversion and is labelled that way.
  const grindLine = pick?.how === "same" ? `Grind: ${x.statedGrind}, as the recipe says.`
    : pick?.how === "converted" ? `Grind: Brewlab's conversion for your ${pick.name} from the recipe's ${x.statedGrind} (not the recipe's own number${pick.note ? `; ${pick.note}` : ""}). Switching grinders converts it again.`
    // On a blade grinder: the recipe's size (it has no dial to convert a setting to).
    : x.draft.grindSize ? `Grind: ${GRIND_SIZE_LABELS[x.draft.grindSize].toLowerCase()}, as the recipe says. Your ${x.draft.grinderName} has no dial, so go by how it looks.`
    : null;
  // The bag the import flow resolved (a bag just added from the list wins over the match the reader found), else the reader's.
  const inventoryId = bag?.id ?? x.draft.inventoryId ?? null;
  return {
    // The editor takes empty numbers for an unsaved recipe (it asks for them before saving).
    initial: { ...x.draft, inventoryId, coffee: inventoryId != null ? null : x.draft.coffee, steps: x.draft.steps.map((s) => ({ ...s, detail: s.detail ?? "" })) } as unknown as Partial<Recipe>,
    warnings: [...(grindLine ? [grindLine] : []), ...x.warnings],
  };
}

/** Read a chosen file as text, refusing one that isn't UTF-8 (the format's "not UTF-8"). */
async function fileText(f: File): Promise<string> {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(await f.arrayBuffer()); }
  catch { throw new Error("That file isn't text (it isn't UTF-8), so it can't be CoffeeJSON."); }
}

/**
 * Open CoffeeJSON, start to finish: the sheet (a link or a file), then what's in it. A file with one recipe and no coffee
 * opens straight in the recipe editor; anything else lists its coffees (Add to Stash…) and recipes (Open).
 */
export function CoffeeJsonFlow({ onClose, onEditGrinder }: { onClose: () => void; onEditGrinder?: (id: string) => void }) {
  const [doc, setDoc] = useState<ImportedDocument | null>(null);
  const [direct, setDirect] = useState(false);
  const [openRecipe, setOpenRecipe] = useState<number | null>(null);
  const [addBean, setAddBean] = useState<number | null>(null);
  const [added, setAdded] = useState<Record<number, { id: number; name: string }>>({});
  const [brewing, setBrewing] = useState<{ plan: BrewPlan; log: boolean } | null>(null);

  const { bags } = useData();
  const opened = doc && openRecipe != null ? doc.recipes[openRecipe] : null;
  // The bag added from this file wins over a bag you already had by that name ("Add another bag"), under its name as saved.
  const savedBag = (b: { id: number; name: string }) => ({ id: b.id, name: bags.find((x) => x.id === b.id)?.name ?? b.name });
  const bagFor = (x: ImportedRecipe) => (x.bean == null ? null : added[x.bean] ? savedBag(added[x.bean]) : doc?.beans[x.bean].existing ?? null);
  const openedDraft = opened ? importedDraft(opened, bagFor(opened)) : null;
  const bean = doc && addBean != null ? doc.beans[addBean] : null;

  if (brewing) return <ScaleDialog plan={brewing.plan} startAtLog={brewing.log} onClose={onClose} onEditGrinder={onEditGrinder ? (id) => { onClose(); onEditGrinder(id); } : undefined} />;
  return (
    <>
      {!direct && <OpenCoffeeJson doc={doc} added={added} onClose={onClose} onBack={() => setDoc(null)}
        onRead={(d) => { setDoc(d); setAdded({}); if (d.recipes.length === 1 && !d.beans.length) { setDirect(true); setOpenRecipe(0); } }}
        onOpenRecipe={setOpenRecipe} onAddBean={setAddBean} />}
      {opened && openedDraft && (
        <RecipeEditor recipe={null} initial={openedDraft.initial} carried={opened.carried}
          warnings={[...(direct ? doc!.warnings : []), ...openedDraft.warnings, ...(opened.bean != null && !bagFor(opened) ? [`It's for ${doc!.beans[opened.bean].draft.name}: add that coffee to your Stash from the list first to link this recipe to its bag.`] : [])]}
          sourceNote="Opened from CoffeeJSON. Check it, then save it or brew it."
          onBrew={(plan, mode) => setBrewing({ plan, log: mode === "log" })} onClose={() => { if (direct) onClose(); else setOpenRecipe(null); }} />
      )}
      {bean && (
        <BagForm bag={null} draft={{ ...bean.draft, purchaseDate: null, amountG: null, price: null }} carried={bean.carried}
          sourceNote="From CoffeeJSON: the coffee as its roaster describes it. Add your bag's size, price and dates, then save."
          warnings={bean.warnings} onSaved={(id) => { if (id != null) setAdded((a) => ({ ...a, [addBean!]: { id, name: bean.draft.name } })); }} onClose={() => setAddBean(null)} />
      )}
    </>
  );
}

/** The sheet: paste a link or choose a file; then the coffees and recipes in it. */
function OpenCoffeeJson({ doc, added, onClose, onBack, onRead, onOpenRecipe, onAddBean }: {
  doc: ImportedDocument | null; added: Record<number, { id: number; name: string }>; onClose: () => void; onBack: () => void;
  onRead: (d: ImportedDocument) => void; onOpenRecipe: (i: number) => void; onAddBean: (i: number) => void;
}) {
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const [scanning, setScanning] = useState(false);
  const { bags } = useData();

  const read = async (text: string) => {
    setBusy(true); setError(null);
    try { onRead(await api.post<ImportedDocument>("/api/coffeejson/read", { text, langs: [...(navigator.languages ?? [navigator.language])].slice(0, 10), today: localDay(new Date().toISOString()) })); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };
  const fromFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      if (f.size > FILE_MAX_BYTES) throw new Error("That file is too big for Brewlab to open.");
      await read(await fileText(f));
    } catch (e: any) { setError(e.message); }
    if (file.current) file.current.value = "";
  };

  // A scanned code: a CoffeeJSON code is a link that carries the document (?d=), never a page Brewlab would have to fetch.
  const fromScan = (text: string) => {
    setScanning(false);
    const t = text.trim();
    if (t.startsWith("{")) { void read(t); return; }
    let u: URL | null = null;
    try { u = new URL(t); } catch { /* not a link */ }
    if (!u || (u.protocol !== "http:" && u.protocol !== "https:")) { setError("That QR code isn't a CoffeeJSON code."); return; }
    setLink(t);
    if (!u.searchParams.has("d")) {
      setError(`That code points to a page on ${u.host} instead of carrying the coffee or recipe itself, and Brewlab doesn't open links. Open it in your browser; if the page offers a CoffeeJSON file, save it and open the file here.`);
      return;
    }
    void read(t);
  };

  // The form gives way to what's in the file (and back): focus goes to the new content's first line, not to nowhere.
  const intro = useRef<HTMLParagraphElement>(null), shown = useRef(doc);
  useEffect(() => { if (shown.current !== doc) { shown.current = doc; intro.current?.focus(); } }, [doc]);

  const beanName = (i: number | null) => (i != null && doc ? doc.beans[i]?.draft.name : null);
  return (
    <FullScreen title="Open CoffeeJSON" onClose={onClose}>
      <div className="stack form grouped" data-testid="cj-import">
        {doc ? (<>
          <p className="muted small cj-intro" ref={intro} tabIndex={-1}>
            {doc.beans.length ? "Add the coffee to your Stash to brew it and link its recipes to the bag; open a recipe to check it, save it or brew it." : "Open a recipe to check it, then save it or brew it."}
            {doc.generator && <> Made with {doc.generator}.</>}
          </p>
          {doc.warnings.map((w, i) => <p key={i} className="muted small" data-testid="cj-doc-warning">{w}</p>)}
          {doc.beans.length > 0 && (<>
            <h3 className="group-title">{doc.beans.length === 1 ? "Coffee" : `Coffees (${doc.beans.length})`}</h3>
            <div className="group" role="group" aria-label="Coffees" data-testid="cj-beans">
              {doc.beans.map((b, i) => {
                const mine = added[i] ? { id: added[i].id, name: bags.find((x) => x.id === added[i].id)?.name ?? added[i].name } : null;
                const have = mine ?? b.existing ?? null;
                return (
                  <div key={i} className="cj-item" data-testid="cj-bean">
                    <div className="cj-item-text">
                      <strong>{b.draft.name}</strong>
                      <span className="muted small">{[b.draft.roaster, b.draft.origin, b.draft.processMethod, b.draft.roastLevel].filter(Boolean).join(" · ")}</span>
                      {have && <span className="small" data-testid="cj-bean-have">✓ {mine ? "Added to" : "In"} your Stash{have.name !== b.draft.name ? ` as ${have.name}` : ""}{doc.recipes.some((x) => x.bean === i) ? "; its recipes link to this bag" : ""}</span>}
                    </div>
                    <button type="button" className={have ? "" : "primary"} data-testid="cj-bean-add" aria-label={`${have ? "Add another bag…" : "Add to Stash…"} ${b.draft.name}`} onClick={() => onAddBean(i)}>{have ? "Add another bag…" : "Add to Stash…"}</button>
                  </div>
                );
              })}
            </div>
          </>)}
          {doc.recipes.length > 0 && (<>
            <h3 className="group-title">{doc.recipes.length === 1 ? "Recipe" : `Recipes (${doc.recipes.length})`}</h3>
            <div className="group" role="group" aria-label="Recipes" data-testid="cj-recipes">
              {doc.recipes.map((x, i) => (
                <div key={i} className="cj-item" data-testid="cj-pick-row">
                  <div className="cj-item-text">
                    <strong>{x.draft.name}</strong>
                    {x.recommended && <span className="tag" data-testid="cj-recommended">{doc.beans.length ? "Roaster's pick" : "Recommended"}</span>}
                    <span className="muted small">{[x.draft.brewerName, x.draft.doseG != null && x.draft.waterG != null ? `${x.draft.doseG} g : ${x.draft.waterG} g` : null, doc.beans.length > 1 && beanName(x.bean) ? `for ${beanName(x.bean)}` : null].filter(Boolean).join(" · ")}</span>
                  </div>
                  <button type="button" data-testid="cj-pick" aria-label={`Open ${x.draft.name}`} onClick={() => onOpenRecipe(i)}>Open</button>
                </div>
              ))}
            </div>
          </>)}
          <div className="row"><button type="button" className="link" onClick={onBack}>Open something else</button></div>
        </>) : (<>
          <p className="muted small cj-intro" ref={intro} tabIndex={-1}>
            CoffeeJSON is an open format for coffees and brew recipes that roasters, apps and sites use. Brewlab opens recipes in the recipe editor with your gear
            (converting the grind for your grinder when it can) and coffees as bags for your Stash. Nothing is saved until you save it.
          </p>
          <div className="group">
            <Field label="Link" htmlFor="cj-link" hint="A CoffeeJSON link carries the coffee or recipe itself, after ?d=. Brewlab reads it here without opening the link.">
              <input id="cj-link" type="url" inputMode="url" autoComplete="off" placeholder="https://coffeejson.org/r?d=…" value={link} onChange={(e) => setLink(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && link.trim() && !busy) read(link); }} />
            </Field>
            <div className="row"><button className="primary" disabled={busy || !link.trim()} onClick={() => read(link)} data-testid="cj-open-link">{busy ? "Opening…" : "Open link"}</button></div>
          </div>
          <div className="group">
            <Field label="QR code" hint="A CoffeeJSON code, on a bag or a screen. Brewlab reads it with your camera, or from a photo.">
              <button type="button" className="link" disabled={busy} onClick={() => { setError(null); setScanning(true); }} data-testid="cj-scan">Scan…</button>
            </Field>
          </div>
          <div className="group">
            <Field label="File" htmlFor="cj-file" hint="A .json or .coffeejson file someone sent you.">
              <input ref={file} id="cj-file" type="file" accept=".json,.coffeejson,application/json,application/vnd.coffeejson+json" disabled={busy} onChange={(e) => fromFile(e.target.files?.[0])} />
            </Field>
          </div>
        </>)}
        <ErrorBox error={error} />
      </div>
      {scanning && <QrScanner title="Scan a CoffeeJSON code" hint="Nothing is opened or fetched: the coffee or recipe is in the code." onCode={fromScan} onClose={() => setScanning(false)} />}
    </FullScreen>
  );
}

type ShareOut = { document: unknown; filename: string; link: string | null; fromCoffeeJson?: boolean; leftOut?: string[]; recipeCount?: number; hasNotes?: boolean;
  notesFromRoaster?: boolean; recipeNames?: string[]; recipesLeftOut?: string[]; recipesWithNotes?: string[] };

/** Share a recipe, or a bag (optionally with its recipes), as CoffeeJSON: copy or share its link, or save the file. */
export function ShareCoffeeJson({ recipe, bag, onClose }: { recipe?: Recipe; bag?: Bag; onClose: () => void }) {
  const { toast } = useData();
  const [out, setOut] = useState<ShareOut | null>(null);
  const [outUrl, setOutUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [manual, setManual] = useState<string | null>(null);
  // Both start off (owner's choice 2026-12-17): your own tasting tags mustn't go out as the roaster's, and recipes (with their
  // notes) go only when asked for. Notes that came from the roaster in CoffeeJSON, unchanged, start on.
  const [withRecipes, setWithRecipes] = useState(false);
  const [roasterNotes, setRoasterNotes] = useState(false);
  const notesTouched = useRef(false);
  const title = recipe?.name ?? bag?.name ?? "";
  const url = recipe ? `/api/recipes/${recipe.id}/coffeejson` : `/api/inventory/${bag!.id}/coffeejson?recipes=${withRecipes ? 1 : 0}&notes=${roasterNotes ? 1 : 0}`;
  useEffect(() => {
    let live = true;
    setManual(null); setError(null);
    api.get<ShareOut>(url).then((o) => {
      if (!live) return;
      setOut(o); setOutUrl(url);
      if (o.notesFromRoaster && !notesTouched.current) { notesTouched.current = true; setRoasterNotes(true); }
    }, (e) => live && setError(e.message));
    return () => { live = false; };
  }, [url]);
  // After an option changes, the old document must not go out: sharing waits for the one with the new options.
  const ready = out != null && outUrl === url;
  const json = out ? JSON.stringify(out.document, null, 2) + "\n" : "";
  const file = () => new File([json], out!.filename, { type: "application/json" });
  const canShareFile = () => { try { return !!navigator.canShare?.({ files: [file()] }); } catch { return false; } };

  const copyLink = async () => {
    if (await copyText(out!.link!)) { toast("Link copied"); setManual(null); } else setManual(out!.link!);
  };
  const shareLink = async () => { try { await navigator.share({ title, url: out!.link! }); } catch { /* cancelled */ } };
  const saveFile = async () => {
    if (canShareFile()) { try { await navigator.share({ files: [file()], title }); return; } catch (e: any) { if (e?.name === "AbortError") return; } }
    const href = URL.createObjectURL(file());
    const a = document.createElement("a");
    a.href = href; a.download = out!.filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 5000);
  };

  return (
    <FullScreen title="Share as CoffeeJSON" onClose={onClose}>
      <div className="stack form grouped" data-testid="cj-share">
        <p className="muted small">
          CoffeeJSON is an open format: the person you send it to can open it in Brewlab or another app that reads it.{" "}
          {recipe ? "Gear goes by name (and CoffeeJSON id), the grind as your grinder's setting. Your name and your coffee's details aren't included."
            : "It describes the coffee only: your bag's size, price, the dates you bought or opened it, ratings and notes are never included."}{" "}
          {out && (out.fromCoffeeJson ? <span data-testid="cj-share-carried">It was opened from CoffeeJSON, so it goes on as it came, with your changes.</span> : <span>Brewlab writes it from your {recipe ? "recipe" : "bag"}.</span>)}
        </p>
        {bag && out && (out.recipeCount || out.hasNotes) ? (
          <div className="group">
            {!!out.recipeCount && <label className="check"><input type="checkbox" checked={withRecipes} onChange={(e) => setWithRecipes(e.target.checked)} data-testid="cj-share-recipes" /> Include {out.recipeCount === 1 ? "its recipe" : `its ${out.recipeCount} recipes`}</label>}
            {!!out.recipeCount && withRecipes && <p className="muted small" data-testid="cj-share-recipe-list">
              {ready ? <>{out.recipeNames?.join(", ")}: each with its steps, gear by name and grind{out.recipesWithNotes?.length ? <>, and the notes of {out.recipesWithNotes.join(", ")}</> : ""}.
                {!!out.recipesLeftOut?.length && <> Left out: {out.recipesLeftOut.join(", ")}.</>}</> : "Updating…"}</p>}
            {out.hasNotes && <label className="check"><input type="checkbox" checked={roasterNotes} onChange={(e) => { notesTouched.current = true; setRoasterNotes(e.target.checked); }} data-testid="cj-share-notes" /> <span>Send the tasting notes as the roaster's
              <span className="muted small"> ({out.notesFromRoaster ? "they came from the roaster's CoffeeJSON" : "leave this off if they're your own"})</span></span></label>}
          </div>
        ) : null}
        {!out && !error && <p className="muted">Preparing…</p>}
        {out && (<>
          <div className="group">
            {out.link ? (<>
              <Field label="Link" htmlFor="cj-share-link" hint="It rides inside the link. Opening it in a browser shows it on coffeejson.org (what's in the link is sent there; nothing else about you).">
                <span className="row-actions">
                  <button type="button" className="link" id="cj-share-link" data-testid="cj-copy-link" onClick={copyLink} disabled={!ready}>Copy link</button>
                  {typeof navigator.share === "function" && <button type="button" className="link" onClick={shareLink} disabled={!ready}>Share…</button>}
                </span>
              </Field>
              {manual && <textarea readOnly rows={3} value={manual} aria-label="CoffeeJSON link" onFocus={(e) => e.currentTarget.select()} autoFocus />}
            </>) : <p className="muted small" data-testid="cj-no-link">This is too long for a link (CoffeeJSON links hold up to 8 KB). Send the file instead.</p>}
            <Field label="File" htmlFor="cj-share-file" hint={`${out.filename}: a file you send yourself. It stays on your device until you do.`}>
              <button type="button" className="link" id="cj-share-file" data-testid="cj-save-file" onClick={saveFile} disabled={!ready}>{canShareFile() ? "Share file…" : "Save file"}</button>
            </Field>
          </div>
          {!!out.leftOut?.length && <p className="muted small" data-testid="cj-left-out">Not included: {out.leftOut.join("; ")}.</p>}
          {/* Exactly what goes out, before it's sent (only once it matches the options picked). */}
          {ready && <details className="cj-preview" data-testid="cj-share-preview">
            <summary>See what's in it</summary>
            <pre tabIndex={0} aria-label="What will be shared">{json}</pre>
          </details>}
        </>)}
        <ErrorBox error={error} />
      </div>
    </FullScreen>
  );
}
