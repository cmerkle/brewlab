// Settings → Notifications: gear care reminders by push (per device) and email (per person), and when they're sent.
// The server side is src/server/notify.ts.
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { CardHead, Field, fmtDate, useData, useDemo } from "./ui";
import { useIsAdmin, useMe } from "./Auth";
import { EmailCard } from "./Household";

interface PushDevice { id: number; label: string; createdAt: string; endpoint: string }
interface NotifyState { publicKey: string; devices: PushDevice[]; emailReady: boolean; email: string | null; tz: string | null; off?: boolean }

/** Whose push this device has on (their id); cleared on sign-out. */
const FLAG = "brewlab.push";
const flag = () => { try { return localStorage.getItem(FLAG); } catch { return null; } };
const setFlag = (v: string | null) => { try { if (v) localStorage.setItem(FLAG, v); else localStorage.removeItem(FLAG); } catch { /* private mode */ } };

const ios = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
/** Why push can't be turned on here, in words; null when it can. */
function pushProblem(): string | null {
  if (!window.isSecureContext) return "Push needs Brewlab's HTTPS address. Open it that way to turn push on.";
  if (supported()) return null;
  return ios() ? "On an iPhone or iPad, add Brewlab to the Home Screen first (Share → Add to Home Screen), then open it from there and come back here." : "This browser can't receive push notifications.";
}

function deviceLabel(): string {
  const ua = navigator.userAgent;
  const os = ios() ? (/iphone/i.test(ua) ? "iPhone" : "iPad") : /android/i.test(ua) ? "Android" : /mac os x/i.test(ua) ? "Mac" : /windows/i.test(ua) ? "Windows" : /linux/i.test(ua) ? "Linux" : "";
  const br = /edg\//i.test(ua) ? "Edge" : /firefox\//i.test(ua) ? "Firefox" : /chrome\//i.test(ua) ? "Chrome" : /safari\//i.test(ua) ? "Safari" : "";
  return ios() ? os : [br, os].filter(Boolean).join(" on ") || "Device";
}

const bytes = (b64url: string) => Uint8Array.from(atob(b64url.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const sameKey = (a: ArrayBuffer | null | undefined, b: Uint8Array) => { const x = a && new Uint8Array(a); return Boolean(x) && x!.length === b.length && x!.every((v, i) => v === b[i]); };

/** The worker, once it's running; an error rather than a wait without end if it never starts. */
const ready = () => Promise.race([navigator.serviceWorker.ready, new Promise<never>((_, fail) => setTimeout(() => fail(new Error("Brewlab isn't ready for push yet. Reload and try again.")), 10_000))]);

/** This browser's registration with its push service, made for this server's key. */
async function register(publicKey: string): Promise<PushSubscription> {
  const key = bytes(publicKey);
  const pm = (await ready()).pushManager;
  const have = await pm.getSubscription();
  if (have && sameKey(have.options.applicationServerKey, key)) return have;
  await have?.unsubscribe();
  return pm.subscribe({ userVisibleOnly: true, applicationServerKey: key });
}
const send = (sub: PushSubscription, publicKey: string, refresh: boolean) =>
  api.post<NotifyState>("/api/notifications/devices", { ...sub.toJSON(), serverKey: publicKey, label: deviceLabel(), refresh });
const unregister = async () => { setFlag(null); await (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription())?.unsubscribe(); };

/** Once per visit, for a device with push on: browsers renew registrations now and then, and a new sign-in is a new session. */
export function usePushUpkeep() {
  const { me } = useMe();
  const { refreshCare } = useData();
  const demo = Boolean(useDemo());
  const uid = me.user ? String(me.user.id) : me.signin ? null : "1";
  useEffect(() => {
    if (demo || !uid || flag() !== uid || !supported() || Notification.permission !== "granted") return;
    (async () => {
      const { publicKey } = await api.get<NotifyState>("/api/notifications");
      if ((await send(await register(publicKey), publicKey, true)).off) await unregister(); // taken off the list on another device
    })().catch(() => { /* offline: next time */ });
  }, [uid, demo]);
  // A tapped notification opens its page in the window that's already open.
  useEffect(() => {
    const on = (e: MessageEvent) => { if (e.data?.type === "brewlab-open" && typeof e.data.hash === "string" && e.data.hash.startsWith("#/")) { location.hash = e.data.hash; refreshCare().catch(() => {}); } };
    navigator.serviceWorker?.addEventListener("message", on);
    return () => navigator.serviceWorker?.removeEventListener("message", on);
  }, [refreshCare]);
}

const hourName = (h: number) => new Date(2026, 0, 1, h).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

export function NotificationSettings() {
  const { settings, saveSettings, act, toast } = useData();
  const { me, reload } = useMe();
  const admin = useIsAdmin();
  const [s, setS] = useState<NotifyState | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [mine, setMine] = useState<string | null>(null); // this browser's push address
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState("");
  const n = settings.notifications;
  // Changes build on the latest one, saved or on its way, and go out in order: two quick ones don't undo each other.
  const latest = useRef(n), saving = useRef<Promise<unknown>>(Promise.resolve()), waiting = useRef(0);
  if (!waiting.current) latest.current = n;
  const saveNotify = (patch: Partial<typeof n>) => {
    const next = (latest.current = { ...latest.current, ...patch });
    waiting.current++;
    const run = saving.current.then(() => saveSettings({ notifications: next })).finally(() => { waiting.current--; });
    saving.current = run.catch(() => {});
    return run;
  };
  const load = useCallback(async () => {
    const [state, reg] = await Promise.all([api.get<NotifyState>("/api/notifications"), supported() ? navigator.serviceWorker.getRegistration() : undefined]);
    setMine((await reg?.pushManager.getSubscription())?.endpoint ?? null);
    setS(state); setFailed(null);
    setEmail(state.email ?? "");
  }, []);
  const first = useCallback(() => { setFailed(null); load().catch((e) => setFailed(e?.message || "No answer")); }, [load]);
  useEffect(first, [first, me.sso?.email]);
  const run = async (fn: () => Promise<void>, ok?: string) => { setBusy(true); await act(fn, ok); setBusy(false); };
  if (!s) return (
    <section className="card stack" data-testid="notify-loading">
      {failed ? <><p className="note small" role="alert">Couldn't load your notification settings: {failed}</p><div><button type="button" onClick={first}>Try again</button></div></> : <p className="muted" role="status">Loading…</p>}
    </section>
  );

  const here = s.devices.find((d) => d.endpoint === mine);
  const problem = pushProblem();
  const turnOn = () => run(async () => {
    // Asked first, straight from the tap: iOS refuses to ask later.
    if ((await Notification.requestPermission()) !== "granted") throw new Error("Notifications aren't allowed for Brewlab on this device. Allow them in the device's or browser's settings, then try again.");
    const sub = await register(s.publicKey);
    const next = await send(sub, s.publicKey, false);
    setFlag(String(me.user?.id ?? 1));
    setMine(sub.endpoint); setS(next);
  }, "Push is on for this device");
  const turnOff = () => run(async () => { setS(await api.del<NotifyState>(`/api/notifications/devices/${here!.id}`)); await unregister(); setMine(null); }, "Push is off for this device");
  const test = (channel: "push" | "email") => run(async () => { toast((await api.post<{ message: string }>("/api/notifications/test", { channel })).message); });
  const saveEmail = () => run(async () => {
    await api.put("/api/auth/me", { email: email.trim() || null });
    if (!email.trim() && n.email) await saveNotify({ email: false });
    await reload(); await load();
  }, "Saved");
  const others = s.devices.filter((d) => d !== here);

  return (
    <>
      <section className="card stack" data-testid="notify-what">
        <CardHead title="Reminders" info={<>Gear care reminders, sent once each time something comes due. What counts brews or grams is told right after the brew that gets there, whoever made it, or waits for the daily check if you prefer. What counts days is always told at the daily check. If sending fails, it goes out with a later check. The dot on the Gear tab shows either way.</>} />
        <p className="small">{settings.gearCare.enabled ? <>Gear care is on. <a href="#/more/settings/brewing">Change the intervals</a></> : <>Gear care is off, so there's nothing to send yet. <a href="#/more/settings/brewing">Turn it on in Brewing</a></>}</p>
        <Field label="Due by brews or grams" htmlFor="notify-when">
          <select id="notify-when" value={n.when} onChange={(e) => act(() => saveNotify({ when: e.target.value as "due" | "daily" }), "Saved")}>
            <option value="due">As soon as it's due</option>
            <option value="daily">At the daily check</option>
          </select>
        </Field>
        <Field label="Daily check" htmlFor="notify-hour" hint={s.tz ? `Server time (${s.tz}).` : "Server time."}>
          <select id="notify-hour" value={n.hour} onChange={(e) => act(() => saveNotify({ hour: Number(e.target.value) }), "Saved")}>
            {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourName(h)}</option>)}
          </select>
        </Field>
      </section>

      <section className="card stack" data-testid="notify-push">
        <CardHead title="Push on this device" info={<>Shows a notification even while Brewlab is closed. Turn it on separately on each phone or computer. It goes through your browser maker's push service (Apple, Google, Mozilla or Microsoft), encrypted so only your device can read it, and Brewlab's server needs internet access to send it. Signing out turns it off.</>}>
          {!problem && <div className="seg big" role="group" aria-label="Push on this device">
            {[true, false].map((v) => <button key={String(v)} disabled={busy} className={Boolean(here) === v ? "on" : ""} aria-pressed={Boolean(here) === v} onClick={() => { if (v !== Boolean(here)) void (v ? turnOn() : turnOff()); }}>{v ? "On" : "Off"}</button>)}
          </div>}
        </CardHead>
        {problem && <p className="note small" data-testid="push-problem">{problem}</p>}
        {!problem && !here && Notification.permission === "denied" && <p className="note small" data-testid="push-problem">Notifications are blocked for Brewlab here. Allow them in the device's or browser's settings first.</p>}
        {others.length > 0 && <>
          <h3 className="small">{here ? "Also on" : "On"}</h3>
          <ul className="plain care-history" data-testid="push-devices">
            {others.map((d) => <li key={d.id} className="row"><span className="grow">{d.label} <span className="muted small">since {fmtDate(d.createdAt)}</span></span>
              <button className="link danger small" disabled={busy} aria-label={`Remove ${d.label}`} onClick={() => run(async () => setS(await api.del<NotifyState>(`/api/notifications/devices/${d.id}`)), "Removed")}>Remove</button></li>)}
          </ul>
        </>}
        {s.devices.length > 0 && <div><button disabled={busy} onClick={() => test("push")}>{s.devices.length > 1 ? `Send a test to all ${s.devices.length} devices` : here ? "Send a test" : `Send a test to ${s.devices[0].label}`}</button></div>}
      </section>

      <section className="card stack" data-testid="notify-email">
        <CardHead title="Email" info={<>Sent through your household's mail server to the address on your account.</>}>
          {s.emailReady && <div className="seg big" role="group" aria-label="Email reminders">
            {[true, false].map((v) => <button key={String(v)} disabled={busy || (v && !s.email)} className={n.email === v ? "on" : ""} aria-pressed={n.email === v}
              onClick={() => act(() => saveNotify({ email: v }), v ? "Email reminders on" : "Email reminders off")}>{v ? "On" : "Off"}</button>)}
          </div>}
        </CardHead>
        {s.emailReady ? <>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void saveEmail(); }}>
            <Field label="Your address" htmlFor="notify-address" hint={s.email ? undefined : "Add it to turn email on."}>
              <input id="notify-address" type="email" value={email} autoComplete="email" onChange={(e) => setEmail(e.target.value)} />
            </Field>
            {email.trim() !== (s.email ?? "") && <div><button type="submit" className="primary" disabled={busy}>Save</button></div>}
          </form>
          {s.email && email.trim() === s.email && <div><button disabled={busy} onClick={() => test("email")}>Send a test</button></div>}
        </> : <p className="small" data-testid="email-not-ready">{!admin ? "Email isn't set up. Your household's admin can do that." : me.signin ? <>Set up your mail server first, in <a href="#/more/settings/household">Household → Email</a>.</> : "Set up your mail server first, below."}</p>}
      </section>
      {/* With sign-in on, the mail server is under Household. */}
      {admin && !me.signin && <div data-testid="notify-smtp"><EmailCard onChange={() => { load().catch(() => {}); }} /></div>}
    </>
  );
}
