// Who's using Brewlab. With sign-in off (the default) that's always the household's admin and
// nothing here shows; with it on, the sign-in screen comes first.
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { api, ApiError } from "./api";
import { Wordmark } from "./Logo";
import { httpUrl } from "../shared/url";
import { clearReopen } from "./reopen";
import { clearAssistantConversations } from "./brew/assistantStore";
import { useInfo } from "./ui";
import { HoldButton } from "./brew/GrindInput";
import { MAX_GUESTS } from "../shared/caffeine";

export interface Person { id: number; name: string; username: string | null; role: "admin" | "member"; avatar?: string | null }
export interface Me {
  signin: boolean; user: Person | null; household: { id: number; name: string; avatar?: string | null; role?: string }[] | null;
  /** How you sign in: a Brewlab password and/or linked to the directory (oidc / ldap). */
  account: { hasPassword: boolean; ldapOnly?: boolean; linked: "oidc" | "ldap" | null; links?: ("oidc" | "ldap")[]; methods?: { local: boolean; oidc: boolean; ldap: boolean }; email?: string | null; welcomed?: boolean } | null;
  /** The sign-in screen: the OIDC button's label, whether LDAP passwords work, and whether email (reset links) is set up. */
  sso: { oidc: string | null; ldap: boolean; email?: boolean; oidcRecoveryUrl?: string | null; ldapRecoveryUrl?: string | null } | null;
  /** Sign out after this many minutes without use (the household's setting), or null. */
  idleMinutes?: number | null;
}

const IDLE_NOTE = "brewlab.signedOutIdle";
/** A brew on this device that isn't saved yet (the timer is running, or it's on the log screen). */
/** Saved before the timer started (Brew setup, the timer at 0:00, a log without the timer): not a brew in progress (ScaleDialog's `notStarted`). */
const notStarted = (a: { phase?: string; notStarted?: boolean }) => a.phase === "setup" || a.notStarted === true;
// Three hours at most: a finished brew left unsaved is kept much longer, but mustn't hold the session open for days.
const brewInProgress = () => { try { const a = JSON.parse(localStorage.getItem("brewlab.activeBrew") ?? "null"); return Boolean(a) && !notStarted(a) && Date.now() - (a.endAt ?? a.startAt) < 3 * 3600_000; } catch { return false; } };

/**
 * Signs this device out after the household's inactivity limit (the server enforces it as well, for
 * closed tabs). Never during a brew: while one is in progress the session is kept alive, so the
 * brew can still be saved; the countdown starts again after it.
 */
function useIdleSignOut(minutes: number | null | undefined) {
  useEffect(() => {
    if (!minutes) return;
    let last = Date.now();
    let lastPing = Date.now();
    const touch = () => { last = Date.now(); };
    const events = ["pointerdown", "keydown", "touchstart", "wheel", "scroll"] as const;
    for (const e of events) window.addEventListener(e, touch, { passive: true, capture: true });
    const check = async () => {
      const now = Date.now();
      if (brewInProgress()) {
        last = now;
        if (now - lastPing > 60_000) { lastPing = now; api.get("/api/auth/me").catch(() => {}); } // keeps the session alive
        return;
      }
      if (now - last < minutes * 60_000) return;
      await api.post("/api/auth/logout").catch(() => {}); // the server has likely ended it already
      clearAssistantConversations();
      try { sessionStorage.setItem(IDLE_NOTE, String(minutes)); } catch { /* private mode */ }
      location.hash = "";
      location.reload();
    };
    const iv = window.setInterval(check, 15_000);
    const onVis = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(iv);
      document.removeEventListener("visibilitychange", onVis);
      for (const e of events) window.removeEventListener(e, touch, { capture: true } as any);
    };
  }, [minutes]);
}
/** "Sign out after no use for" choices, in minutes (Settings → Household). */
export const SESSION_CHOICES = [15, 30, 60, 240, 720, 1440, 10080, 43200, 129600, 259200, 525600];
/** A session length in words: "15 minutes", "4 hours", "1 day", "1 week", "180 days", "1 year". */
export function fmtSessionLength(m: number): string {
  if (m === 525600) return "1 year";
  if (m === 10080) return "1 week";
  if (m % 1440 === 0) return `${m / 1440} day${m === 1440 ? "" : "s"}`;
  if (m % 60 === 0) return `${m / 60} hour${m === 60 ? "" : "s"}`;
  return `${m} minutes`;
}

/** An error the SSO round trip came back with (?sso_error=…), shown once. */
export function takeSsoError(): string | null {
  const q = new URLSearchParams(location.search);
  const e = q.get("sso_error");
  if (!e) return null;
  q.delete("sso_error");
  history.replaceState(null, "", location.pathname + (q.toString() ? `?${q}` : "") + location.hash);
  return e;
}

const Ctx = createContext<{ me: Me; reload: () => Promise<void> } | null>(null);
export const useMe = () => useContext(Ctx)!;
/** The admin sees the household-wide settings (backups, metrics, AI, updates, setup). */
export const useIsAdmin = () => useMe().me.user?.role === "admin";

/** Per-device things that belong to whoever was signed in (a brew left running). */
const PERSONAL_PREFS = ["brewlab.activeBrew", "brewlab.push"];

/**
 * Sign out on the server, then start fresh. Only once the server has confirmed it: if it can't be
 * reached, you're still signed in, and a banner says so with Try again (AuthGate). A brew in
 * progress on this device is only discarded after asking.
 */
export async function signOut() {
  let active = false;
  try { const a = JSON.parse(localStorage.getItem("brewlab.activeBrew") ?? "null"); active = Boolean(a) && !notStarted(a); } catch { /* private mode */ }
  if (active && !confirm("A brew on this device isn't saved yet. Signing out discards it. Sign out anyway?")) return;
  let out: { logoutUrl?: string | null };
  try {
    out = await api.post<{ logoutUrl?: string | null }>("/api/auth/logout");
  } catch {
    window.dispatchEvent(new Event("brewlab:signout-failed"));
    return;
  }
  for (const k of PERSONAL_PREFS) try { localStorage.removeItem(k); } catch { /* private mode */ }
  clearReopen();
  clearAssistantConversations();
  // Signed in with single sign-on: sign out at the provider too (it sends you back here).
  if (out?.logoutUrl && /^https?:\/\//.test(out.logoutUrl)) { location.href = out.logoutUrl; return; }
  location.hash = "";
  location.reload(); // nothing of the last person's stays in memory
}

export function AuthGate({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [failed, setFailed] = useState(false);
  const [ssoError, setSsoError] = useState<string | null>(() => takeSsoError());
  const [signOutFailed, setSignOutFailed] = useState(false);
  useEffect(() => {
    const failed = () => setSignOutFailed(true);
    window.addEventListener("brewlab:signout-failed", failed);
    return () => window.removeEventListener("brewlab:signout-failed", failed);
  }, []);
  const reload = useCallback(async () => {
    try {
      setMe(await api.get<Me>("/api/auth/me"));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => { reload(); }, [reload]);
  useEffect(() => {
    const out = () => setMe((m) => (m && m.user ? { ...m, user: null, household: null } : m));
    window.addEventListener("brewlab:signed-out", out);
    return () => window.removeEventListener("brewlab:signed-out", out);
  }, []);
  if (!me) {
    return (
      <div className="shell"><main>
        {failed ? (
          <div className="stack page-wait">
            <p>Brewlab can't be reached right now.</p>
            <button onClick={reload}>Try again</button>
          </div>
        ) : <p className="muted page-wait">Loading…</p>}
      </main></div>
    );
  }
  // An emailed link (reset or invite) opens its own page, signed in or not.
  const reset = /^#\/reset\/([A-Za-z0-9_-]{20,100})$/.exec(location.hash)?.[1];
  if (reset) return <ResetPassword token={reset} />;
  // Signed out (also when a session ended elsewhere): nobody's assistant conversation stays on this device.
  if (me.signin && !me.user) { clearAssistantConversations(); return <SignIn onDone={reload} sso={me.sso} ssoError={ssoError} />; }
  return <SignedIn me={me} reload={reload} ssoError={ssoError} setSsoError={setSsoError} signOutFailed={signOutFailed} setSignOutFailed={setSignOutFailed}>{children}</SignedIn>;
}

function SignedIn({ me, reload, ssoError, setSsoError, signOutFailed, setSignOutFailed, children }: {
  me: Me; reload: () => Promise<void>; ssoError: string | null; setSsoError: (v: string | null) => void;
  signOutFailed: boolean; setSignOutFailed: (v: boolean) => void; children: ReactNode;
}) {
  useIdleSignOut(me.signin && me.user ? me.idleMinutes : null);
  return (
    <Ctx.Provider value={{ me, reload }}>
      {signOutFailed && (
        <div className="update-bar" role="alert" data-testid="signout-failed">
          <span>Couldn't sign out: Brewlab can't be reached. You're still signed in on this device.</span>
          <button className="small-btn" onClick={() => { setSignOutFailed(false); signOut(); }}>Try again</button>
          <button className="small-btn" onClick={() => setSignOutFailed(false)}>OK</button>
        </div>
      )}
      {ssoError && (
        <div className="update-bar" role="alert">
          <span>{ssoError}</span>
          <button className="small-btn" onClick={() => setSsoError(null)}>OK</button>
        </div>
      )}
      {children}
    </Ctx.Provider>
  );
}

function SignIn({ onDone, sso, ssoError }: { onDone: () => Promise<void>; sso: Me["sso"]; ssoError: string | null }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(ssoError);
  const [busy, setBusy] = useState(false);
  // Signed out for inactivity: say so once.
  const [idleNote] = useState(() => { try { const v = sessionStorage.getItem(IDLE_NOTE); sessionStorage.removeItem(IDLE_NOTE); return v ? Number(v) : null; } catch { return null; } });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post("/api/auth/login", { username: username.trim(), password });
      // A fresh start, so nothing from before sign-in lingers.
      location.reload();
      await onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Brewlab can't be reached right now.");
      setBusy(false);
    }
  };
  return (
    <div className="shell signin-shell">
      <main>
        <form className="card stack signin" onSubmit={submit} data-testid="signin">
          <Wordmark height={34} className="signin-mark" />
          <h1>Sign in</h1>
          {idleNote ? <p className="note small" role="status" data-testid="idle-note">You were signed out after {fmtSessionLength(idleNote)} without use.</p> : null}
          {sso?.oidc && (
            <>
              <a className="button primary block" href="/api/auth/oidc/start" data-testid="oidc-signin">Sign in with {sso.oidc}</a>
              <p className="divider-text muted small"><span>or with a username and password</span></p>
            </>
          )}
          <div className="field">
            <label htmlFor="signin-user">Username</label>
            <input id="signin-user" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username"
              autoCapitalize="none" autoCorrect="off" spellCheck={false} required autoFocus />
          </div>
          <div className="field">
            <label htmlFor="signin-pass">Password</label>
            <input id="signin-pass" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
          </div>
          {error && <div className="note" role="alert">{error}</div>}
          <button className={`${sso?.oidc ? "" : "primary "}block`} type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
          {busy && sso?.ldap && <p className="hint" role="status">Waiting for sign-in. If your directory uses MFA, check for an approval request.</p>}
          <p className="hint">
            {sso?.ldap ? "Your directory (LDAP) username and password work here too. " : ""}
            {sso?.email ? "" : "Forgot your Brewlab password? Your household's admin can set a new one in Settings → Household."}
          </p>
          {(sso?.oidc || sso?.ldap) && <p className="hint">For a directory or single sign-on password, use your provider's password recovery or contact your household admin.</p>}
          {httpUrl(sso?.oidcRecoveryUrl) && <a className="link small" href={httpUrl(sso?.oidcRecoveryUrl)!} target="_blank" rel="noreferrer noopener">Recover {sso?.oidc || "single sign-on"} password ↗</a>}
          {httpUrl(sso?.ldapRecoveryUrl) && sso?.ldapRecoveryUrl !== sso?.oidcRecoveryUrl && <a className="link small" href={httpUrl(sso?.ldapRecoveryUrl)!} target="_blank" rel="noreferrer noopener">Recover directory password ↗</a>}
          {sso?.email && <ForgotPassword initial={username} />}
        </form>
      </main>
    </div>
  );
}

/**
 * "Who drank this?" when logging a brew: the other people in the household, ticked to add it to
 * their log too (each rates it on their own). You're always on it: it's your brew. Hidden until
 * sign-in is on and there's someone else.
 */
/**
 * "Who drank this?": you (untick when you made it for someone else and didn't drink it) and the others in the
 * household. Hidden while you're the only person. With you unticked, someone else has to be ticked.
 */
/** "a guest" / "2 guests" (none: null). */
export const guestWords = (n: number | null | undefined) => (!n ? null : n === 1 ? "a guest" : `${n} guests`);

/** Everyone a brew was for: you, the household's others (with sign-in on) and how many guests. */
export function WhoDrank({ value, onChange, self, onSelf, guests, onGuests }: { value: number[]; onChange: (ids: number[]) => void; self: boolean; onSelf: (drank: boolean) => void; guests: number; onGuests: (n: number) => void }) {
  const { me } = useMe();
  const titleId = useId();
  const help = useInfo("who drank this", `${me.signin ? "It goes in the others' brew log too, where they add their own rating and notes. The coffee counts once in the stash. " : ""}Guests can't rate it. Their coffee counts as yours in Insights, their caffeine doesn't.`);
  const others = me.signin ? (me.household ?? []).filter((u) => u.id !== me.user?.id) : [];
  const toggle = (id: number) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    // A group with a plain title line, not <fieldset>/<legend>: Safari draws a legend on the card's top edge whatever its CSS.
    <div role="group" aria-labelledby={titleId} className="who-drank" data-testid="who-drank">
      <div className="inline-info">
        <div className="who-drank-title" id={titleId}>Who drank this?</div>
        {help.button}
        {help.panel}
      </div>
      <label className="toggle-row"><input type="checkbox" checked={self} onChange={(e) => onSelf(e.target.checked)} data-testid="who-drank-me" /><span>{me.signin ? `${me.user?.name} (you)` : "You"}</span></label>
      {others.map((u) => (
        <label key={u.id} className="toggle-row"><input type="checkbox" checked={value.includes(u.id)} onChange={() => toggle(u.id)} /><span>{u.name}</span></label>
      ))}
      <div className="guest-row" role="group" aria-label="Guests">
        <span>Guests</span>
        <HoldButton className="step-btn" label="One guest fewer" testId="guests-less" disabled={guests <= 0} onStep={() => onGuests(Math.max(0, guests - 1))}>−</HoldButton>
        <span className="guest-count" aria-live="polite" data-testid="guests">{guests}</span>
        <HoldButton className="step-btn" label="One guest more" testId="guests-more" disabled={guests >= MAX_GUESTS} onStep={() => onGuests(Math.min(MAX_GUESTS, guests + 1))}>+</HoldButton>
      </div>
      {!self && !value.length && !guests && <p className="error small" role="alert" data-testid="who-drank-none">Tick who drank it.</p>}
      {!self && (value.length > 0 || guests > 0) && <p className="hint" data-testid="who-drank-not-me">It stays in your log as a brew you made, without your rating.{value.length > 0 ? " The coffee they had counts as theirs in Insights." : ""}</p>}
    </div>
  );
}

/** A person's picture, or their initial on the accent colour. */
export function Avatar({ person, size = 36 }: { person: { name: string; avatar?: string | null }; size?: number }) {
  const [broken, setBroken] = useState(false);
  const style = { width: size, height: size, fontSize: Math.round(size * 0.42) };
  if (person.avatar && !broken) return <img className="avatar" src={person.avatar} alt="" style={style} onError={() => setBroken(true)} />;
  return <span className="avatar avatar-initial" aria-hidden="true" style={style}>{person.name.trim().charAt(0).toUpperCase() || "?"}</span>;
}

/**
 * Top right of the title bar while sign-in is on: who's signed in. Tap for the account menu
 * (profile and picture, settings, sign out).
 */
export function AccountMenu() {
  const { me } = useMe();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  // A disclosure (a button that shows a short list of ordinary buttons), not an ARIA menu: Tab moves
  // through it, Escape closes it and puts focus back on the button.
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent) {
        if (e.key === "Escape") { setOpen(false); btn.current?.focus(); }
        return;
      }
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onHash = () => setOpen(false);
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    window.addEventListener("hashchange", onHash);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
      window.removeEventListener("hashchange", onHash);
    };
  }, [open]);
  if (!me.signin || !me.user) return null;
  const u = me.user;
  const go = (hash: string) => { setOpen(false); location.hash = hash; };
  return (
    <div className="menu account-menu" ref={ref}>
      <button ref={btn} className="avatar-btn" aria-label={`Account: ${u.name}`} aria-expanded={open} aria-controls="account-pop" onClick={() => setOpen(!open)} data-testid="account-button">
        <Avatar person={u} size={40} />
      </button>
      {open && (
        <div className="menu-pop account-pop" id="account-pop" data-testid="account-menu">
          <div className="account-who">
            <Avatar person={u} size={44} />
            <span className="grow"><strong>{u.name}</strong><br /><span className="small muted">{u.username}{u.role === "admin" ? " · admin" : ""}</span></span>
          </div>
          <button onClick={() => go("#/more/settings/you")}>Your profile and picture</button>
          <button onClick={() => go("#/more/settings/household")}>Household</button>
          <button onClick={() => go("#/more/settings")}>Settings</button>
          <button className="danger" onClick={() => { setOpen(false); signOut(); }} data-testid="menu-sign-out">Sign out</button>
        </div>
      )}
    </div>
  );
}


/** Sign-in screen: email a reset link (the answer is the same whether or not the account exists). */
function ForgotPassword({ initial }: { initial: string }) {
  const [open, setOpen] = useState(false);
  const [login, setLogin] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (!open) return <button type="button" className="link small" onClick={() => { setLogin(initial); setOpen(true); }} data-testid="forgot">Forgot your password?</button>;
  const send = async () => {
    try {
      const r = await api.post<{ message: string }>("/api/auth/forgot", { login });
      setMsg({ ok: true, text: r.message });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError ? e.message : "Brewlab can't be reached right now." });
    }
  };
  return (
    <div className="sub-card stack" data-testid="forgot-form">
      <div className="field">
        <label htmlFor="forgot-login">Your username or email</label>
        <input id="forgot-login" value={login} onChange={(e) => setLogin(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (login.trim()) send(); } }} />
      </div>
      <p className="hint">This resets a Brewlab password. For a directory or single sign-on password, use your provider's recovery instead.</p>
      {msg && <div className={msg.ok ? "ok-note small" : "note"} role="status">{msg.text}</div>}
      <div className="row wrap">
        <button type="button" onClick={send} disabled={!login.trim()}>Email me a link</button>
        <button type="button" className="link small" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </div>
  );
}

/** The page an emailed link opens: choose a password (an invite, or a reset), then you're signed in. */
function ResetPassword({ token }: { token: string }) {
  type Info = { valid: boolean; purpose?: "reset" | "invite"; name?: string; username?: string; apiTokens?: number };
  // "offline": the link couldn't be checked (no connection, server error) — not the same as an expired link.
  const [info, setInfo] = useState<Info | "offline" | null>(null);
  const [pw, setPw] = useState("");
  const [again, setAgain] = useState("");
  const [revoke, setRevoke] = useState(true); // a reset may mean someone else had the password
  const [error, setError] = useState<string | null>(null);
  const check = useCallback(() => {
    setInfo(null);
    api.get<Info>(`/api/auth/reset/${token}`).then(setInfo, (e) => setInfo(e instanceof ApiError && e.status < 500 && e.status !== 0 ? { valid: false } : "offline"));
  }, [token]);
  useEffect(check, [check]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pw !== again) return setError("The two passwords don't match.");
    const i = info as Info;
    try {
      await api.post("/api/auth/reset", { token, password: pw, revokeTokens: i.purpose === "reset" && (i.apiTokens ?? 0) > 0 && revoke });
      location.hash = "";
      location.reload();
    } catch (err) {
      if (err instanceof ApiError && err.status === 410) return setInfo({ valid: false });
      setError(err instanceof ApiError && err.status > 0 && err.status < 500 ? err.message : "Brewlab can't be reached right now. Your link still works: try again in a moment.");
    }
  };
  return (
    <div className="shell signin-shell">
      <main>
        <form className="card stack signin" onSubmit={submit} data-testid="reset">
          <Wordmark height={34} className="signin-mark" />
          {!info ? <p className="muted">Loading…</p> : info === "offline" ? (
            <>
              <h1>Can't check the link</h1>
              <p className="small" role="alert">Brewlab can't be reached right now, so this link couldn't be checked. It hasn't been used: try again when you're back online.</p>
              <button type="button" className="primary block" onClick={check} data-testid="reset-retry">Try again</button>
            </>
          ) : !info.valid ? (
            <>
              <h1>That link has expired</h1>
              <p className="small">Links work once, for an hour (a reset) or a week (an invite). Ask for a new one.</p>
              <a className="button block" href="/">Back to sign-in</a>
            </>
          ) : (
            <>
              <h1>{info.purpose === "invite" ? `Welcome, ${info.name}` : "Choose a new password"}</h1>
              <p className="small">{info.purpose === "invite" ? "Choose a password to sign in to the household's Brewlab." : `For ${info.name}.`} Your username is <strong>{info.username}</strong>.</p>
              <input type="text" hidden autoComplete="username" value={info.username ?? ""} readOnly />
              <div className="field">
                <label htmlFor="reset-pass">Password</label>
                <input id="reset-pass" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" minLength={8} required autoFocus />
              </div>
              <div className="field">
                <label htmlFor="reset-pass2">Password again</label>
                <input id="reset-pass2" type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" minLength={8} required />
              </div>
              <p className="hint">At least 8 characters.{info.purpose === "reset" ? " Your other devices will be signed out." : ""}</p>
              {info.purpose === "reset" && (info.apiTokens ?? 0) > 0 && (
                <div className="stack tight" data-testid="revoke-tokens">
                  <label className="check" htmlFor="reset-revoke"><input id="reset-revoke" type="checkbox" checked={revoke} onChange={(e) => setRevoke(e.target.checked)} /><span>Also delete your {info.apiTokens} API token{info.apiTokens === 1 ? "" : "s"}</span></label>
                  <span className="hint">{revoke ? "Scripts and Prometheus using them stop working until you make new ones." : "They keep working. Keep them only if you're sure no one else had your password."}</span>
                </div>
              )}
              {error && <div className="note" role="alert">{error}</div>}
              <button className="primary block" type="submit">{info.purpose === "invite" ? "Set password and sign in" : "Save and sign in"}</button>
            </>
          )}
        </form>
      </main>
    </div>
  );
}
