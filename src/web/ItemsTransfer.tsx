// Brewlab items files: export chosen recipes, bags, gear and water recipes as one file, and import such a file next to
// what's already here (src/shared/items.ts plans it; each item saves through the editors' own API, so the server checks
// it like any other save). Ways in: an item's ⋯ → Export Brewlab JSON… (`exportItem`), the title bar's + → Import from Brewlab
// JSON… (`importItems`), and Settings → Data (everything). `ItemsHost` (App) holds the file picker and the sheets.
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { useData, FullScreen, CardHead } from "./ui";
import { ITEM_KINDS, ITEM_LABELS, buildItemsFile, readItemsFile, planImport, runImport, linkedChoice, type ItemKind, type ItemsFile, type PlannedItem, type ImportOutcome } from "../shared/items";

const EVENT = "brewlab:items";
type Request = { import: true } | { export: { kind: ItemKind; id: number | string } | null };
/** Opens the file picker, then the import sheet. */
export const importItems = () => window.dispatchEvent(new CustomEvent<Request>(EVENT, { detail: { import: true } }));
/** Opens the export sheet for one item (with what it links to), or for everything. */
export const exportItem = (kind: ItemKind, id: number | string) => window.dispatchEvent(new CustomEvent<Request>(EVENT, { detail: { export: { kind, id } } }));
const exportAll = () => window.dispatchEvent(new CustomEvent<Request>(EVENT, { detail: { export: null } }));

export function ItemsHost() {
  const [exporting, setExporting] = useState<{ scope: { kind: ItemKind; id: number | string } | null } | null>(null);
  const [file, setFile] = useState<ItemsFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent<Request>).detail;
      if ("import" in d) { setError(null); input.current?.click(); } else setExporting({ scope: d.export });
    };
    window.addEventListener(EVENT, h);
    return () => window.removeEventListener(EVENT, h);
  }, []);
  const open = async (f: File | undefined) => {
    setError(null);
    if (!f) return;
    const r = readItemsFile(await f.text());
    if (r.ok) setFile(r.file); else setError(r.error);
    if (input.current) input.current.value = "";
  };
  return (
    <>
      <input ref={input} type="file" accept=".json,application/json" hidden data-testid="items-file" onChange={(e) => open(e.target.files?.[0])} />
      {exporting && <ExportItems scope={exporting.scope} onClose={() => setExporting(null)} />}
      {file && <ImportItems file={file} onClose={() => setFile(null)} />}
      {error && (
        <FullScreen title="Import items" onClose={() => setError(null)} footer={<div className="row"><button className="primary grow" onClick={() => setError(null)}>OK</button></div>}>
          <p className="error" role="alert" data-testid="items-error">{error}</p>
        </FullScreen>
      )}
    </>
  );
}

type Chosen = Record<ItemKind, Set<number | string>>;

function useItemData() {
  const { recipes, bags, gear, water, filters } = useData();
  return useMemo(() => ({ gear: gear as any[], filters: filters as any[], waters: water as any[], bags: bags as any[], recipes: recipes as any[] }), [recipes, bags, gear, water, filters]);
}
const nameOf = (k: ItemKind, r: any) => (k === "bags" && r.roaster ? `${r.name} · ${r.roaster}` : r.name);

export function ItemsTransferCard() {
  return (
    <section className="card stack" data-testid="items-card">
      <CardHead title="Move items between Brewlabs" info={<>Export recipes, coffees, gear and water recipes as one file, with everything Brewlab knows about them, and import that file into another Brewlab (or this one) next to what's there. Items you already have are skipped. One item: its ⋯ menu → Export Brewlab JSON…; importing is also in each page's + menu. Brews, Discover and settings stay with the full export.</>} />
      <div className="row wrap">
        <button onClick={exportAll} data-testid="items-export">Export items…</button>
        <button onClick={importItems} data-testid="items-import">Import items…</button>
      </div>
    </section>
  );
}

function ExportItems({ scope, onClose }: { scope: { kind: ItemKind; id: number | string } | null; onClose: () => void }) {
  const all_ = useItemData();
  const { settings } = useData();
  // One item: offer it and what it links to (a bag: its recipes and what they use), all ticked.
  const offer = useMemo(() => scope ? linkedChoice(all_, scope.kind, scope.id, { links: true, recipes: true }) : null, [scope]); // eslint-disable-line react-hooks/exhaustive-deps
  const data = useMemo(() => offer ? (Object.fromEntries(ITEM_KINDS.map((k) => [k, all_[k].filter((r) => offer[k].has(r.id))])) as typeof all_) : all_, [offer]); // eslint-disable-line react-hooks/exhaustive-deps
  const main = scope ? all_[scope.kind].find((r) => r.id === scope.id) : null;
  const [chosen, setChosen] = useState<Chosen>(() => Object.fromEntries(ITEM_KINDS.map((k) => [k, new Set(data[k].map((r) => r.id))])) as Chosen);
  const [personal, setPersonal] = useState(false);
  const total = ITEM_KINDS.reduce((a, k) => a + chosen[k].size, 0);
  const toggle = (k: ItemKind, id: number | string) => setChosen((c) => { const s = new Set(c[k]); if (s.has(id)) s.delete(id); else s.add(id); return { ...c, [k]: s }; });
  const all = (k: ItemKind, on: boolean) => setChosen((c) => ({ ...c, [k]: new Set(on ? data[k].map((r) => r.id) : []) }));
  const download = () => {
    const file = buildItemsFile(data, chosen, { personal, app: __APP_VERSION__, currency: settings.currency });
    const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: "application/json" }));
    const slug = main ? String(main.name ?? "item").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "item" : `items-${new Date().toLocaleDateString("en-CA")}`;
    const a = Object.assign(document.createElement("a"), { href: url, download: `brewlab-${slug}.json` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onClose();
  };
  return (
    <FullScreen title={main ? `Export ${main.name}` : "Export items"} onClose={onClose}
      footer={<div className="row"><button onClick={onClose}>Cancel</button><button className="primary grow" disabled={!total} onClick={download} data-testid="items-download">Download {total} item{total === 1 ? "" : "s"}</button></div>}>
      <div className="stack grouped" data-testid="items-export-sheet">
        <p className="muted small">{main ? "A Brewlab JSON file, to import into another Brewlab (+ → Import Brewlab JSON). What it uses goes along, so its links still work there; untick what you don't want." : "A recipe keeps its links to the gear, water and coffee exported with it."} Photos aren't included.</p>
        {ITEM_KINDS.map((k) => data[k].length > 0 && (
          <div className="group" key={k}>
            <label className="check">
              <input type="checkbox" checked={chosen[k].size === data[k].length} ref={(el) => { if (el) el.indeterminate = chosen[k].size > 0 && chosen[k].size < data[k].length; }}
                onChange={(e) => all(k, e.target.checked)} data-testid={`items-all-${k}`} />
              <span><strong>{ITEM_LABELS[k]}</strong> <span className="muted small">{chosen[k].size} of {data[k].length}</span></span></label>
            <details open={Boolean(main)}>
              <summary className="small">Choose {ITEM_LABELS[k].toLowerCase()}</summary>
              {data[k].map((r) => (
                <label className="check" key={r.id}>
                  <input type="checkbox" checked={chosen[k].has(r.id)} onChange={() => toggle(k, r.id)} data-testid={`items-pick-${k}-${r.id}`} /><span>{nameOf(k, r)}</span></label>
              ))}
            </details>
          </div>
        ))}
        {data.bags.length + data.gear.length + data.filters.length > 0 && <div className="group">
          <label className="check">
            <input type="checkbox" checked={personal} onChange={(e) => setPersonal(e.target.checked)} data-testid="items-personal" />
            <span>Include personal details{data.bags.length > 0 && <span className="muted small block">Bags: dates bought, opened and finished, freezing, price, your rating and notes</span>}{data.gear.length > 0 && <span className="muted small block">Gear: date acquired, price, no longer used</span>}{data.filters.length > 0 && <span className="muted small block">Filters: date acquired, price</span>}</span></label>
        </div>}
      </div>
    </FullScreen>
  );
}


function ImportItems({ file, onClose }: { file: ItemsFile; onClose: () => void }) {
  const have = useItemData();
  const { reload, settings } = useData();
  const plan = useMemo(() => planImport(file, have), [file]); // eslint-disable-line react-hooks/exhaustive-deps
  const fresh = plan.filter((p) => p.existingId == null);
  const [skip, setSkip] = useState<Set<PlannedItem>>(new Set());
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<ImportOutcome[] | null>(null);
  const n = fresh.length - skip.size;

  const run = async () => {
    setBusy(true);
    const out = await runImport(plan, skip, (method, url, body) => (method === "POST" ? api.post(url, body) : api.put(url, body)) as any, { from: file.currency ?? "USD", to: settings.currency });
    await reload(["gear", "filters", "water", "bags", "recipes"]);
    setDone(out);
    setBusy(false);
  };

  if (done) {
    const ok = done.filter((o) => o.ok).length, bad = done.filter((o) => !o.ok), noted = done.filter((o) => o.ok && o.note);
    return (
      <FullScreen title="Import items" onClose={onClose} footer={<div className="row"><button className="primary grow" onClick={onClose} data-testid="items-done">Done</button></div>}>
        <div className="stack" data-testid="items-result">
          <p><strong>{ok} item{ok === 1 ? "" : "s"} added.</strong>{plan.length - fresh.length ? ` ${plan.length - fresh.length} you already had ${plan.length - fresh.length === 1 ? "was" : "were"} left as they are.` : ""}</p>
          {noted.length > 0 && <ul className="small" data-testid="items-notes">{noted.map((o, i) => <li key={i}><strong>{o.label}</strong>: {o.note}.</li>)}</ul>}
          {bad.length > 0 && <>
            <p className="error">{bad.length} couldn't be added:</p>
            <ul className="small">{bad.map((o, i) => <li key={i}><strong>{o.label}</strong> ({ITEM_LABELS[o.kind].toLowerCase()}): {o.error}</li>)}</ul>
          </>}
        </div>
      </FullScreen>
    );
  }
  return (
    <FullScreen title="Import items" onClose={() => !busy && onClose()}
      footer={fresh.length === 0
        ? <div className="row"><button className="primary grow" onClick={onClose} data-testid="items-done">Done</button></div>
        : <div className="row"><button onClick={onClose} disabled={busy}>Cancel</button><button className="primary grow" disabled={busy || !n} onClick={run} data-testid="items-run">{busy ? "Importing…" : `Import ${n} item${n === 1 ? "" : "s"}`}</button></div>}>
      <div className="stack grouped" data-testid="items-import-sheet">
        <p className="muted small">{file.app ? `From Brewlab ${file.app}` : "A Brewlab items file"}{file.exportedAt ? `, exported ${new Date(file.exportedAt).toLocaleDateString()}` : ""}. {file.personal ? " It includes personal details." : ""}</p>
        {fresh.length === 0
          ? <p data-testid="items-nothing-new"><strong>Everything in this file is already here</strong>, so there's nothing to import. Brewlab matches gear by library entry or name, water by name, coffees by name and roaster, and recipes by name and brewer.</p>
          : <p className="small">Tick what to add. {plan.length - fresh.length > 0 ? "Items you already have are left as they are. " : ""}Nothing changes until you import.</p>}
        {ITEM_KINDS.map((k) => {
          const rows = plan.filter((p) => p.kind === k);
          if (!rows.length) return null;
          return (
            <section key={k}>
              <h3 className="group-head">{ITEM_LABELS[k]}</h3>
              <div className="group">
                {rows.map((p, i) => p.existingId == null ? (
                  <label className="check" key={i}>
                    <input type="checkbox" checked={!skip.has(p)} onChange={() => setSkip((s) => { const x = new Set(s); if (x.has(p)) x.delete(p); else x.add(p); return x; })} data-testid="items-new" />
                    <span>{p.label}</span>
                  </label>
                ) : (
                  <div className="item-row" key={i} data-testid="items-have"><span>{p.label}</span><span className="muted small">Already here</span></div>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </FullScreen>
  );
}
