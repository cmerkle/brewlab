// Who's using Brewlab. With sign-in off (the default) that's always the household's admin and
// nothing here shows; with it on, the sign-in screen comes first.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, ApiError } from "./api";
import { Wordmark } from "./Logo";

export interface Person { id: number; name: string; username: string | null; role: "admin" | "member"; avatar?: string | null }
export interface Me {
  signin: boolean; user: Person | null; household: { id: number; name: string; avatar?: string | null }[] | null;
  /** How you sign in: a Brewlab password and/or linked to the directory (oidc / ldap). */
  account: { hasPassword: boolean; linked: "oidc" | "ldap" | null; email?: string | null; welcomed?: boolean } | null;
  /** The sign-in screen: the OIDC button's label, whether LDAP passwords work, and whether email (reset links) is set up. */
  sso: { oidc: string | null; ldap: boolean; email?: boolean } | null;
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
const PERSONAL_PREFS = ["brewlab.activeBrew"];

export async function signOut() {
  await api.post("/api/auth/logout").catch(() => {});
  for (const k of PERSONAL_PREFS) try { localStorage.removeItem(k); } catch { /* private mode */ }
  location.hash = "";
  location.reload(); // nothing of the last person's stays in memory
}

export function AuthGate({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [failed, setFailed] = useState(false);
  const [ssoError, setSsoError] = useState<string | null>(() => takeSsoError());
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
          <div className="stack" style={{ padding: 24 }}>
            <p>Brewlab can't be reached right now.</p>
            <button onClick={reload}>Try again</button>
          </div>
        ) : <p className="muted" style={{ padding: 24 }}>Loading…</p>}
      </main></div>
    );
  }
  // An emailed link (reset or invite) opens its own page, signed in or not.
  const reset = /^#\/reset\/([A-Za-z0-9_-]{20,100})$/.exec(location.hash)?.[1];
  if (reset) return <ResetPassword token={reset} />;
  if (me.signin && !me.user) return <SignIn onDone={reload} sso={me.sso} ssoError={ssoError} />;
  return (
    <Ctx.Provider value={{ me, reload }}>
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
          <p className="hint">
            {sso?.ldap ? "Your directory (LDAP) username and password work here too. " : ""}
            {sso?.email ? "" : "Forgot your password? Your household's admin can set a new one in Settings → Household."}
          </p>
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
export function WhoDrank({ value, onChange }: { value: number[]; onChange: (ids: number[]) => void }) {
  const { me } = useMe();
  const others = me.signin ? (me.household ?? []).filter((u) => u.id !== me.user?.id) : [];
  if (!others.length) return null;
  const toggle = (id: number) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    <fieldset className="who-drank" data-testid="who-drank">
      <legend>Who drank this?</legend>
      <label className="toggle-row"><input type="checkbox" checked disabled /><span>{me.user?.name} (you)</span></label>
      {others.map((u) => (
        <label key={u.id} className="toggle-row"><input type="checkbox" checked={value.includes(u.id)} onChange={() => toggle(u.id)} /><span>{u.name}</span></label>
      ))}
      <p className="hint">It goes in their brew log too, where they add their own rating and notes. The coffee counts once in the stash.</p>
    </fieldset>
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
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false);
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
      <button className="avatar-btn" aria-label={`Account: ${u.name}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="account-button">
        <Avatar person={u} size={40} />
      </button>
      {open && (
        <div className="menu-pop account-pop" role="menu" data-testid="account-menu">
          <div className="account-who" role="presentation">
            <Avatar person={u} size={44} />
            <span className="grow"><strong>{u.name}</strong><br /><span className="small muted">{u.username}{u.role === "admin" ? " · admin" : ""}</span></span>
          </div>
          <button role="menuitem" onClick={() => go("#/more/settings/you")}>Your profile and picture</button>
          {u.role === "admin" && <button role="menuitem" onClick={() => go("#/more/settings/household")}>Household</button>}
          <button role="menuitem" onClick={() => go("#/more/settings")}>Settings</button>
          <button role="menuitem" className="danger" onClick={() => { setOpen(false); signOut(); }} data-testid="menu-sign-out">Sign out</button>
        </div>
      )}
    </div>
  );
}

/** Square-crop and shrink a picture in the browser (256 px JPEG), so uploads stay small. */
export async function squareJpeg(file: File, size = 256): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const side = Math.min(bmp.width, bmp.height);
  const c = document.createElement("canvas");
  c.width = c.height = size;
  c.getContext("2d")!.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, size, size);
  bmp.close?.();
  return new Promise((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error("That picture couldn't be read."))), "image/jpeg", 0.85));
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
  const [info, setInfo] = useState<{ valid: boolean; purpose?: "reset" | "invite"; name?: string; username?: string } | null>(null);
  const [pw, setPw] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api.get<typeof info>(`/api/auth/reset/${token}`).then(setInfo, () => setInfo({ valid: false })); }, [token]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pw !== again) return setError("The two passwords don't match.");
    try {
      await api.post("/api/auth/reset", { token, password: pw });
      location.hash = "";
      location.reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Brewlab can't be reached right now.");
    }
  };
  return (
    <div className="shell signin-shell">
      <main>
        <form className="card stack signin" onSubmit={submit} data-testid="reset">
          <Wordmark height={34} className="signin-mark" />
          {!info ? <p className="muted">Loading…</p> : !info.valid ? (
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
              {error && <div className="note" role="alert">{error}</div>}
              <button className="primary block" type="submit">{info.purpose === "invite" ? "Set password and sign in" : "Save and sign in"}</button>
            </>
          )}
        </form>
      </main>
    </div>
  );
}
