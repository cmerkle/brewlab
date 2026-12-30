// Gear → Accessories: kettles, scales, puck prep tools and whatever else you own. A record only: brews and recipes don't use them.
import { useDelete } from "./useDelete";
import { copyName } from "../../shared/copy";
import { useState } from "react";
import { api, type Gear } from "../api";
import { AutoTextarea, asSuggestions, ChoiceField, ErrorBox, Field, focusField, FullScreen, ListTextInput, Menu, useData, useDiscardGuard, useUsedValues } from "../ui";
import { httpUrl } from "../../shared/url";
import { accessoryGroups, accessoryIcon, ownKinds, type AccessoryKind } from "../../shared/gear";
import { exportItem } from "../ItemsTransfer";
import { useBrewVocab } from "./Advice";
import { AI_EDIT_NOTE, AiDraftNote, useReportEdits, type DraftProps } from "./AiDraft";
import { FoldCard } from "./GearCard";
import { CareFields, careForm, careFromForm, GearCareLines } from "./GearCare";
import { GearPhotoField } from "./GearPhoto";
import { OwnedFields, ownedBody, ownedForm, useOwnedRows, UsedThenRetired } from "./GearOwned";

const useKinds = (): AccessoryKind[] => useBrewVocab()?.accessories ?? [];

export function AccessoriesTab({ onEdit, onDuplicate, onAdd }: { onEdit: (g: Gear) => void; onDuplicate: (g: Gear) => void; onAdd: () => void }) {
  const { gear, loaded } = useData();
  const kinds = useKinds();
  const items = gear.filter((g) => g.type === "other"), photos = items.some((g) => g.photo);
  return (
    <section data-testid="accessories">
      <h2 className="sr-only">Accessories</h2>
      {loaded && !items.length && <div className="card"><h2>No accessories yet</h2>
        <p className="muted small">Keep track of your kettle, scale, tamper and anything else.</p>
        <div className="row wrap"><button className="primary" onClick={onAdd}>Add an accessory</button></div></div>}
      <UsedThenRetired items={items}>{(list) => accessoryGroups(list, kinds).map((g) => (
        <section key={g.title} className="gear-group">
          <h3 className="group-head">{g.title}</h3>
          <div className="cards gear-cards">{g.items.map((x) => <AccessoryCard key={x.id} gear={x} kinds={kinds} photos={photos} onEdit={() => onEdit(x)} onDuplicate={() => onDuplicate(x)} />)}</div>
        </section>
      ))}</UsedThenRetired>
    </section>
  );
}

function AccessoryCard({ gear: g, kinds, photos, onEdit, onDuplicate }: { gear: Gear; kinds: AccessoryKind[]; photos: boolean; onEdit: () => void; onDuplicate: () => void }) {
  const owned = useOwnedRows(), del = useDelete();
  const link = httpUrl(g.url), rows: [string, string][] = [...(g.kind ? [["Type", g.kind] as [string, string]] : []), ...(g.brand ? [["Brand", g.brand] as [string, string]] : []), ...owned(g)];
  return (
    <FoldCard name={g.name} testId={`gear-${g.id}`} onEdit={onEdit} picture={{ photo: g.photo, tile: photos, icon: accessoryIcon(g.kind, kinds) }}
      // The type says more than its heading when several share one (Puck prep).
      summary={[kinds.find((k) => k.label === g.kind)?.group ? g.kind : null, g.brand && !g.name.toLowerCase().includes(g.brand.toLowerCase()) ? g.brand : null].filter(Boolean).join(" · ")}
      always={(open) => <GearCareLines gear={g} dueOnly={!open} />}
      menu={<Menu label={`More actions for ${g.name}`} items={[{ label: "Duplicate", onClick: onDuplicate, testId: "duplicate" }, { label: "Export Brewlab JSON…", onClick: () => exportItem("gear", g.id), testId: "export-json" }, { label: "Delete", danger: true, onClick: () => void del.gear(g), testId: "delete" }]} />}>
      {g.details && <p className="small muted accessory-notes">{g.details}</p>}
      {rows.length > 0 && <dl className="rows">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
      {link && <a className="link small accessory-link" href={link} target="_blank" rel="noreferrer">Product page</a>}
    </FoldCard>
  );
}

/** An accessory suggested by the assistant (the fields of its gear draft that an accessory has). */
export type AccessoryDraft = { photo?: string | null; name: string | null; kind?: string | null; brand: string | null; details: string | null; url?: string | null; acquiredDate?: string | null; price?: number | null; retiredDate?: string | null };

export function AccessoryEditor({ item, copyOf, onClose, onCreated, onConvert, draft, onSaved, resume, onEdit, warnings, aiEdit, changes, onDiscard }: {
  item: Gear | null; /** A new one starting from this one. */ copyOf?: Gear; onClose: () => void; onCreated?: (g: Gear) => void; draft?: AccessoryDraft; onSaved?: () => void;
  /** For an item from before accessories, which can be a grinder or brewer nobody sorted: opens it as gear. */ onConvert?: () => void;
} & DraftProps) {
  const { gear, care, reload, toast, act } = useData();
  const kinds = useKinds(), used = useUsedValues();
  const src = item ?? copyOf;
  const [f, setF] = useState({
    name: copyOf ? copyName(copyOf.name, gear.map((g) => g.name)) : item?.name ?? draft?.name ?? "", kind: src?.kind ?? draft?.kind ?? "", brand: src?.brand ?? draft?.brand ?? "", details: src?.details ?? draft?.details ?? "", url: src?.url ?? draft?.url ?? "",
    photo: src?.photo ?? draft?.photo ?? null as string | null, care: careForm(src?.care), ...ownedForm(item ?? draft ?? (copyOf && { price: copyOf.price })),
    ...((resume?.f ?? {}) as {}),
  });
  useReportEdits(onEdit, { f });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const close = useDiscardGuard(f, onClose, onEdit != null);
  const save = async () => {
    if (saving) return;
    setError(null);
    if (!f.name.trim()) { setError("Give it a name."); document.getElementById("ae-name")?.focus(); return; }
    if (!f.kind.trim()) { setError("Choose what type it is, or Custom to enter your own."); focusField(document.getElementById("ae-kind-custom") ?? document.getElementById("ae-kind")); return; }
    const own = JSON.stringify(f.care) === JSON.stringify(careForm(item?.care)) ? null : careFromForm(f.care, { type: "other", category: "", kind: f.kind }, care.tasks);
    if (own && "error" in own) return setError(own.error);
    setSaving(true);
    try {
      const body = { type: "other", name: f.name, kind: f.kind, brand: f.brand || null, details: f.details || null, url: f.url.trim() || null, category: src?.category ?? null,
        ...ownedBody(f, item), ...(own ? { care: own.care } : {}), ...(f.photo !== (item?.photo ?? null) ? { photo: f.photo } : {}) };
      const saved = item ? await api.put<Gear>(`/api/gear/${item.id}`, body) : await api.post<Gear>("/api/gear", body);
      await reload(["gear"]);
      toast(`${f.name} saved`);
      onSaved?.();
      if (!item) onCreated?.(saved);
      onClose();
    } catch (e: any) { setError(e.message); } finally { setSaving(false); }
  };
  const del = useDelete();
  const remove = async () => {
    if (item && await del.gear(item)) onClose();
  };
  return (
    <FullScreen title={item ? `Edit ${item.name}` : copyOf ? "Duplicate accessory" : "Add an accessory"} onClose={close}
      footer={<div className="row">{item && <button className="danger" onClick={remove}>Delete</button>}<button onClick={close}>Cancel</button><button className="primary grow" disabled={saving || uploading} onClick={save}>{uploading ? "Adding photo…" : "Save"}</button></div>}>
      <div className="stack form grouped" data-testid="accessory-form">
        {(draft || aiEdit) && <AiDraftNote text={aiEdit ? AI_EDIT_NOTE : "AI-generated draft. Check it before saving."} warnings={warnings} changes={changes} onDiscard={onDiscard} />}
        <div className="group">
          <Field label="Name" htmlFor="ae-name"><AutoTextarea singleLine id="ae-name" maxLength={200} value={f.name} onChange={(e) => set("name", e.target.value)} /></Field>
          <ChoiceField id="ae-kind" label="Type" value={f.kind} onChange={(v) => set("kind", v)} groupOf={(o) => kinds.find((k) => k.label === o)?.group}
            options={[...kinds.map((k) => k.label), ...ownKinds(gear.filter((g) => g.type === "other"), kinds)]} />
          <Field label="Brand" htmlFor="ae-brand"><ListTextInput single id="ae-brand" value={f.brand} suggestions={asSuggestions(used?.brands)} onChange={(v) => set("brand", v)} /></Field>
        </div>
        {onConvert && item && !item.kind && <button type="button" className="link small" data-testid="ae-convert" onClick={onConvert}>It's a grinder or brewer…</button>}
        <GearPhotoField id="ae-photo" name={f.name || "this accessory"} photo={f.photo} link={f.url} onChange={(p) => set("photo", p)} disabled={saving || uploading} onProcessing={setUploading} />
        <OwnedFields value={f} onChange={(p) => setF((x) => ({ ...x, ...p }))} />
        <CareFields type="other" category="" kind={f.kind} value={f.care} onChange={(v) => set("care", v)} />
        <div className="group">
          <Field label="Notes" htmlFor="ae-notes"><textarea id="ae-notes" rows={3} maxLength={2000} value={f.details} onChange={(e) => set("details", e.target.value)} /></Field>
          <Field label="Product link" htmlFor="ae-url"><input id="ae-url" type="url" inputMode="url" value={f.url} onChange={(e) => set("url", e.target.value)} placeholder="https://…" /></Field>
        </div>
        <ErrorBox error={error} />
      </div>
    </FullScreen>
  );
}
