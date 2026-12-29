// Gear care reminders (src/shared/care.ts): the lines on a gear card, the dialog behind them, the gear editor's own
// intervals and the Settings card.
import { useEffect, useRef, useState } from "react";
import { api, type Gear } from "../api";
import { Switch, CardHead, ErrorBox, Field, focusField, FullScreen, Info, NumInput, fmtDate, useData } from "../ui";
import { RangeBar } from "../cards";
import { dayKey } from "../../shared/insights";
import { httpUrl } from "../../shared/url";
import { CARE_LIMITS, OWN_TASK, careFits, careInterval, careIntervalWords, careProgress, careProgressWords, careTasksFor, careUnit, isOff, type CareInterval, type CareIntervals, type CareItem, type CareTask, type GearCare } from "../../shared/care";

export interface CareState { tasks: CareTask[]; items: CareItem[] }

/** How many care tasks are due on the gear you see. */
export const useCareDue = () => useData().care.items.filter((i) => i.due).length;

/** A gear card's care: one line per task, each with its own Done once it's due, then Undo for as long as the page stays open. */
export function GearCareLines({ gear, dueOnly = false }: { gear: Gear; dueOnly?: boolean }) {
  const { care, settings, setCare, act } = useData();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [doneIds, setDoneIds] = useState<Record<string, number>>({}); // marked here: task → its entry in the log
  const focus = useRef<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  // The tapped button is replaced by its opposite: keep the keyboard's place.
  useEffect(() => { if (focus.current && !busy) { box.current?.querySelector<HTMLElement>(`[data-care="${focus.current}"]`)?.focus(); focus.current = null; } }, [busy]);
  const change = async (task: string, fn: () => Promise<CareState>, ok: string, done: boolean) => {
    setBusy(true);
    await act(async () => {
      const next = await fn();
      const entry = done ? next.items.find((i) => i.gearId === gear.id && i.task === task)?.history[0]?.id : undefined;
      setDoneIds((d) => { const { [task]: _, ...rest } = d; return entry == null ? rest : { ...rest, [task]: entry }; });
      setCare(next);
      focus.current = task;
    }, ok);
    setBusy(false);
  };
  const all = care.items.filter((i) => i.gearId === gear.id);
  const items = dueOnly ? all.filter((i) => i.due || (doneIds[i.task] != null && i.history[0]?.id === doneIds[i.task])) : all;
  if (!settings.gearCare.enabled || (!items.length && !open)) return null;
  return (
    <>
      <div className="care-lines" ref={box} data-testid={`care-${gear.id}`}>
        {items.map((i) => {
          const justDone = !i.due && i.history[0]?.id === doneIds[i.task] ? i.history[0]?.id : undefined;
          return (
            <div key={i.task} className={`care-line ${i.due ? "due" : ""}`} data-testid={`care-${gear.id}-${i.task}`}>
              <div className="care-words"><span>{i.label}</span>{i.due && <strong className="care-due">Due</strong>}</div>
              <RangeBar max={1} fill={Math.min(1, careProgress(i.interval, i.used, i.days))} />
              <span className="muted small">{careProgressWords(i.interval, i.used, i.days, i.unit)}</span>
              {i.due && <button type="button" className="small-btn care-done" data-care={i.task} disabled={busy} aria-label={`Done: ${i.label}`}
                onClick={() => change(i.task, () => api.post<CareState>(`/api/gear/${encodeURIComponent(gear.id)}/care`, { task: i.task }), `${i.label}: done`, true)}>Done</button>}
              {justDone != null && <span className="row care-done"><span className="small">Done today</span>
                <button type="button" className="link small" data-care={i.task} disabled={busy} aria-label={`Undo: ${i.label}`}
                  onClick={() => change(i.task, () => api.del<CareState>(`/api/care/${justDone}`), `${i.label}: not done after all`, false)}>Undo</button></span>}
            </div>
          );
        })}
        <button type="button" className="link small" onClick={() => setOpen(true)}>Care log</button>
      </div>
      {open && <CareDialog gear={gear} onClose={() => setOpen(false)} />}
    </>
  );
}

function CareDialog({ gear, onClose }: { gear: Gear; onClose: () => void }) {
  const { care, setCare, act } = useData();
  const today = dayKey(new Date());
  const [day, setDay] = useState(today);
  const [busy, setBusy] = useState(false);
  const items = care.items.filter((i) => i.gearId === gear.id);
  const run = async (fn: () => Promise<CareState>, ok: string) => { setBusy(true); await act(async () => setCare(await fn()), ok); setBusy(false); };
  const done = (i: CareItem) => {
    const [y, m, d] = day.split("-").map(Number);
    // Another day: noon local time, like a brew logged for an earlier day.
    return run(() => api.post<CareState>(`/api/gear/${encodeURIComponent(gear.id)}/care`, { task: i.task, ...(day < today ? { doneAt: new Date(y, m - 1, d, 12).toISOString() } : {}) }), `${i.label}: done`);
  };
  return (
    <FullScreen title={`Care: ${gear.name}`} onClose={onClose}>
      <div className="stack form grouped" data-testid="care-dialog">
        <div className="group"><Field label="Done on" htmlFor="care-day"><input id="care-day" type="date" value={day} max={today} onChange={(e) => setDay(e.target.value && e.target.value <= today ? e.target.value : today)} /></Field></div>
        {items.map((i) => {
          const t = care.tasks.find((x) => x.id === i.task);
          return (
            <section key={i.task} className="card stack" data-testid={`care-task-${i.task}`}>
              <div className="card-head"><span className="card-title"><h2>{i.label}</h2>{t && <TaskInfo task={t} />}</span>
                <button type="button" className={`nobr ${i.due ? "primary" : ""}`} disabled={busy} onClick={() => done(i)}>Mark done</button></div>
              <p className="small">{careIntervalWords(i.interval, i.unit).replace(/^e/, "E")}{t?.global && i.own ? " (this gear's own)" : ""}.</p>
              <p className="muted small">{careProgressWords(i.interval, i.used, i.days, i.unit)} since {fmtDate(i.since)}{i.history.length ? "" : ", when counting started"}.</p>
              {i.history.length > 0 && <ul className="plain care-history">
                {i.history.map((h) => {
                  // Two on one day are told apart by their time.
                  const when = i.history.some((x) => x.id !== h.id && fmtDate(x.doneAt) === fmtDate(h.doneAt)) ? `${fmtDate(h.doneAt)}, ${new Date(h.doneAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}` : fmtDate(h.doneAt);
                  return <li key={h.id} className="row"><span className="grow">Done {when}</span>
                  <button type="button" className="link danger small" disabled={busy} aria-label={`Remove: ${i.label}, ${when}`} onClick={() => run(() => api.del<CareState>(`/api/care/${h.id}`), "Removed")}>Remove</button></li>;
                })}
              </ul>}
            </section>
          );
        })}
        <p className="hint">Change how often, or add reminders, in this gear's editor. Settings → Brewing has the intervals for all grinders and brewing machines.</p>
      </div>
    </FullScreen>
  );
}

const TaskInfo = ({ task }: { task: CareTask }) => {
  const url = httpUrl(task.source);
  return task.info ? <Info about={task.label}>{task.info}{url && <> <a href={url} target="_blank" rel="noopener noreferrer">Source</a></>}</Info> : null;
};

/* ---------- the gear editor: this gear's own interval and reminders ---------- */

/** `settings` only for a global task (it has a line in Settings); an added reminder is always `own`. */
type CareMode = "settings" | "own" | "off";
interface CareEntry { mode: CareMode; amount: number | null; days: number | null; label?: string }
export type CareForm = Record<string, CareEntry>;
type Kind = { type: string; category: string; kind?: string };
export const careForm = (own: GearCare | null | undefined): CareForm =>
  Object.fromEntries(Object.entries(own ?? {}).map(([id, i]) => [id, { mode: isOff(i) ? "off" : "own", amount: i.amount, days: i.days, ...(i.label ? { label: i.label } : {}) }]));
/** What the editor saves, or what's missing. */
export function careFromForm(form: CareForm, gear: Kind, tasks: CareTask[]): { care: GearCare } | { error: string } {
  const care: GearCare = {};
  for (const [id, v] of Object.entries(form)) {
    const t = tasks.find((x) => x.id === id);
    if (v.mode === "settings" || (t && (t.global ? !careFits(gear, t) : t.type !== gear.type))) continue; // the gear's kind was changed
    const label = v.label?.trim();
    if (!t && !label) return { error: "Name each care reminder you add, or remove it." };
    if (t?.global && v.mode === "off") { care[id] = { amount: null, days: null }; continue; }
    if (v.amount == null && v.days == null) return { error: `${t?.label ?? label}: enter how often, or ${t?.global ? "choose Off" : "remove it"}.` };
    care[id] = { amount: v.amount, days: v.days, ...(t ? {} : { label }) };
  }
  return { care };
}

function IntervalFields({ id, unit, value, onChange, daysOnly }: { daysOnly?: boolean; id: string; unit: CareTask["unit"]; value: CareEntry; onChange: (patch: Partial<CareEntry>) => void }) {
  // An accessory isn't part of a brew, so there's nothing to count but days.
  if (daysOnly) return <Field label="Every (days)" htmlFor={`${id}-days`}><NumInput id={`${id}-days`} value={value.days} {...CARE_LIMITS.days} decimals={0} onChange={(days) => onChange({ days })} /></Field>;
  return (
    <div className="cols cols-2">
      <Field label={unit === "g" ? "Every (g ground)" : "Every (brews)"} htmlFor={`${id}-amount`}><NumInput id={`${id}-amount`} value={value.amount} {...CARE_LIMITS.amount} decimals={0} placeholder="—" onChange={(amount) => onChange({ amount })} /></Field>
      <Field label="Or every (days)" htmlFor={`${id}-days`}><NumInput id={`${id}-days`} value={value.days} {...CARE_LIMITS.days} decimals={0} placeholder="—" onChange={(days) => onChange({ days })} /></Field>
    </div>
  );
}

export function CareFields({ type, category, kind, value, onChange }: Kind & { value: CareForm; onChange: (v: CareForm) => void }) {
  const { care, settings } = useData();
  if (!settings.gearCare.enabled) return null;
  const gear = { type, category, kind }, unit = careUnit(type);
  const main = care.tasks.find((t) => t.global && careFits(gear, t));
  const added = Object.entries(value).flatMap(([id, v]) => {
    const t = care.tasks.find((x) => x.id === id);
    return t && (t.global || t.type !== type) ? [] : [{ id, v, t }];
  });
  const offer = care.tasks.filter((t) => !t.global && careFits(gear, t) && !value[t.id]);
  const set = (id: string, patch: Partial<CareEntry>) => onChange({ ...value, [id]: { ...(value[id] ?? { mode: "settings", amount: null, days: null }), ...patch } });
  const add = (id: string) => {
    const t = offer.find((x) => x.id === id);
    const key = t ? t.id : `${OWN_TASK}${Date.now().toString(36)}`;
    set(key, { mode: "own", amount: t?.amount ?? null, days: t?.days ?? null, ...(t ? {} : { label: "" }) });
    requestAnimationFrame(() => document.getElementById(`ge-care-${key}${t ? "-days" : "-label"}`)?.focus());
  };
  const remove = (id: string) => { const next = { ...value }; delete next[id]; onChange(next); focusField(document.getElementById("ge-care-add")); };
  const mode = (main && value[main.id]?.mode) ?? "settings";
  const usual = main && careInterval(main, null, settings.gearCare.intervals);
  return (
    <>
      <div className="group-title inline-info"><h3>Care reminders</h3><Info about="care reminders">{main ? "Maintenance follows Settings → Brewing → Gear care unless you give this gear its own interval, or switch it off here. " : ""}Add reminders for this gear alone, such as a backflush or a descale, each with its own interval and log.{main ? " They come on top of the maintenance one: switch that off if they replace it." : ""}</Info></div>
      {main && usual && <div className="group" data-testid={`care-edit-${main.id}`}>
        <Field label={main.label} htmlFor={`ge-care-${main.id}`}>
          <select id={`ge-care-${main.id}`} value={mode} onChange={(e) => {
            const m = e.target.value as CareMode, v = value[main.id];
            set(main.id, m === "own" && v?.amount == null && v?.days == null ? { mode: m, ...usual } : { mode: m });
          }}>
            <option value="settings">Settings: {careIntervalWords(usual, unit)}</option>
            <option value="own">Its own interval</option>
            <option value="off">Off</option>
          </select>
        </Field>
        {mode === "own" && <IntervalFields id={`ge-care-${main.id}`} unit={unit} value={value[main.id]} onChange={(p) => set(main.id, p)} />}
      </div>}
      {added.map(({ id, v, t }) => (
        <div className="group" key={id} role="group" aria-label={t?.label ?? (v.label || "New reminder")} data-testid={`care-edit-${id}`}>
          {t ? <div className="care-added inline-info"><strong>{t.label}</strong><TaskInfo task={t} /></div>
            : <Field label="Reminder" htmlFor={`ge-care-${id}-label`}><input id={`ge-care-${id}-label`} value={v.label ?? ""} maxLength={60} placeholder="Replace the gasket" onChange={(e) => set(id, { label: e.target.value })} /></Field>}
          <IntervalFields daysOnly={type === "other"} id={`ge-care-${id}`} unit={unit} value={v} onChange={(p) => set(id, { mode: "own", ...p })} />
          <button type="button" className="link danger small care-remove" aria-label={`Remove reminder: ${t?.label ?? (v.label || "New reminder")}`} onClick={() => remove(id)}>Remove</button>
        </div>
      ))}
      {offer.length ? <div className="group">
        <Field label="Add a reminder" htmlFor="ge-care-add">
          <select id="ge-care-add" value="" onChange={(e) => e.target.value && add(e.target.value)}>
            <option value="">Choose…</option>
            {offer.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            <option value={OWN_TASK}>Something else…</option>
          </select>
        </Field>
      </div> : <button type="button" id="ge-care-add" onClick={() => add(OWN_TASK)}>+ Add a reminder</button>}
    </>
  );
}

/* ---------- Settings → Brewing ---------- */

const inRange = (n: number | null, l: { min: number; max: number }) => n == null || (n >= l.min && n <= l.max);

export function GearCareSettingsCard() {
  const { care, settings, saveSettings, act } = useData();
  const g = settings.gearCare;
  const [draft, setDraft] = useState<CareIntervals>({});
  useEffect(() => setDraft({}), [g.enabled]);
  const [error, setError] = useState<string | null>(null);
  const tasks = care.tasks.filter((t) => t.global);
  const value = (t: CareTask): CareInterval => draft[t.id] ?? careInterval(t, null, g.intervals);
  const save = () => {
    if (tasks.some((t) => !inRange(value(t).amount, CARE_LIMITS.amount) || !inRange(value(t).days, CARE_LIMITS.days))) return setError(`Use 1 to ${CARE_LIMITS.amount.max.toLocaleString("en-US")} for an amount and 1 to ${CARE_LIMITS.days.max.toLocaleString("en-US")} for days.`);
    setError(null);
    const intervals = { ...g.intervals };
    for (const t of tasks) {
      const v = value(t);
      if (v.amount === t.amount && v.days === t.days) delete intervals[t.id]; // the starting value: keep following it
      else intervals[t.id] = { amount: v.amount, days: v.days };
    }
    void act(async () => { await saveSettings({ gearCare: { ...g, intervals } }); setDraft({}); }, "Saved");
  };
  return (
    <section className="card stack" data-testid="gear-care-settings">
      <CardHead title="Reminders" info={<>Maintenance reminders on the Gear tab, with a dot on the tab when something's due (Settings → Notifications can also send them to your phone or email): one interval for all your grinders and one for all your brewing machines (espresso machines and drip coffee makers, not drippers). Due after so many grams or brews, or so many days, whichever comes first; empty both to switch one off. Every brew logged on the gear counts, whoever made it. Counting starts when you switch this on. The starting numbers are rules of thumb, so check your gear's manual. In its editor, any piece of gear can have its own interval and more reminders, like a backflush and a descale.</>}>
        <Switch aria-label="Gear care reminders" checked={g.enabled} onChange={(v) => act(() => saveSettings({ gearCare: { ...g, enabled: v } }))} />
      </CardHead>
      {g.enabled && <>
        {tasks.map((t) => {
          const v = value(t);
          const set = (patch: Partial<CareInterval>) => { setError(null); setDraft((d) => ({ ...d, [t.id]: { ...v, ...patch } })); };
          return (
            <div key={t.id} className="care-setting" data-testid={`care-setting-${t.id}`}>
              <span className="inline-info"><span>{t.type === "grinder" ? "Grinders" : "Brewing machines"}</span><TaskInfo task={t} /></span>
              <span className="row wrap care-inputs">
                <span className="nobr"><NumInput className="short" aria-label={`${t.type === "grinder" ? "Grinders" : "Brewing machines"}: every ${t.unit === "g" ? "grams ground" : "brews"}`} value={v.amount} {...CARE_LIMITS.amount} decimals={0} placeholder="—" onChange={(amount) => set({ amount })} /> <span className="muted">{t.unit === "g" ? "g" : "brews"}</span></span>
                <span className="nobr"><span className="muted">or</span> <NumInput className="short" aria-label={`${t.type === "grinder" ? "Grinders" : "Brewing machines"}: every days`} value={v.days} {...CARE_LIMITS.days} decimals={0} placeholder="—" onChange={(days) => set({ days })} /> <span className="muted">days</span></span>
              </span>
            </div>
          );
        })}
        <ErrorBox error={error} />
        <div className="row wrap">
          {Object.keys(draft).length > 0 && <><button className="primary" onClick={save}>Save</button><button onClick={() => { setDraft({}); setError(null); }}>Cancel</button></>}
          {Object.keys(g.intervals).length > 0 && !Object.keys(draft).length && <button className="link" onClick={() => act(() => saveSettings({ gearCare: { ...g, intervals: {} } }), "Back to the starting values")}>Back to the starting values</button>}
        </div>
      </>}
    </section>
  );
}
