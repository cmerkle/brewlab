// Who's using Brewlab. With sign-in off (the default) that's always the household's admin and
// nothing here shows; with it on, the sign-in screen comes first.
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, ApiError } from "./api";
import { Wordmark } from "./Logo";

export interface Person { id: number; name: string; username: string | null; role: "admin" | "member" }
export interface Me {
  signin: boolean; user: Person | null; household: { id: number; name: string }[] | null;
  /** How you sign in: a Brewlab password and/or linked to the directory (oidc / ldap). */
  account: { hasPassword: boolean; linked: "oidc" | "ldap" | null } | null;
  /** Single sign-on on the sign-in screen: the OIDC button's label, and whether LDAP passwords work. */
  sso: { oidc: string | null; ldap: boolean } | null;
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
            Forgot your password? Your household's admin can set a new one in Settings → Household.
          </p>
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
