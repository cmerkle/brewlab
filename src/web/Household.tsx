// Settings → Household: sign-in, the people in the household, your devices and API tokens.
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { useData, useDemo, fmtDate, Field, type Sharing } from "./ui";
import { useMe, signOut, Avatar, SESSION_CHOICES, fmtSessionLength, type Person } from "./Auth";
import { AvatarCrop } from "./AvatarCrop";

interface Member extends Person { hasPassword: boolean; ldapOnly: boolean; links?: ("oidc" | "ldap")[]; createdAt: string; sessions: number; apiTokens: number; authSource: "oidc" | "ldap" | null; email: string | null; invited: boolean }
interface Device { id: string; device: string; createdAt: string; lastSeenAt: string; current: boolean }
interface Token { id: number; name: string; hint: string; createdAt: string; lastUsedAt: string | null; expiresAt: string | null }
/** How long a new token works (the server's TOKEN_EXPIRY_DAYS); "" = never. */
const TOKEN_EXPIRY: [string, string][] = [["", "Never expires"], ["30", "30 days"], ["90", "90 days"], ["180", "180 days"], ["365", "1 year"]];

const USERNAME_HINT = "Letters, numbers, dots, dashes or underscores. Not case-sensitive.";

export function HouseholdSettings() {
  const { me } = useMe();
  const demo = useDemo();
  if (demo) {
    return (
      <section className="card" data-testid="household-card">
        <h2>Household and sign-in</h2>
        <p className="muted small">On your own install, turn on sign-in to add the people you live with: everyone gets their own recipes, brew log, Discover and settings, and shares the gear, stash and water. It's not available in the online demo.</p>
      </section>
    );
  }
  if (!me.signin) return <TurnOnSignin />;
  if (me.user?.role !== "admin") return <MemberHousehold />;
  return (
    <>
      <PeopleCard />
      <SharingCard />
      <SessionsCard />
      <SsoCard />
      <EmailCard />
    </>
  );
}

/** Settings → Household for someone who isn't an admin: who's in it and what's shared (read-only). */
function MemberHousehold() {
  const { me } = useMe();
  const { settings } = useData();
  const people = me.household ?? [];
  const admins = people.filter((p) => p.role === "admin").map((p) => p.name);
  return (
    <section className="card stack" data-testid="member-household">
      <h2>Household</h2>
      <p className="muted small" data-testid="sharing-summary">{sharingSummary(settings.sharing)}</p>
      <ul className="plain-list" data-testid="people">
        {people.map((p) => (
          <li key={p.id} className="row">
            <Avatar person={p} size={36} />
            <span className="grow"><strong>{p.name}</strong>{p.id === me.user?.id ? " (you)" : ""}<br />
              <span className="muted small">{p.role === "admin" ? "admin" : "member"}</span></span>
          </li>
        ))}
      </ul>
      <p className="muted small" data-testid="member-sessions">Devices sign out after {fmtSessionLength(settings.sessions.minutes)} without use (never during a brew).</p>
      {admins.length > 0 && <p className="muted small">To add someone or change what's shared, ask {admins.join(" or ")}.</p>}
    </section>
  );
}

/** Settings → Account: you, your picture, devices, sign-in ways and API tokens. */
export function AccountSettings() {
  const { me } = useMe();
  if (!me.signin || !me.user) return null;
  return (
    <>
      <YouCard />
      <TokensCard />
    </>
  );
}

/* ---------- sign-in off ---------- */

function TurnOnSignin() {
  const { act } = useData();
  const { me } = useMe();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(me.user?.name === "Me" ? "" : me.user?.name ?? "");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== again) return setError("The two passwords don't match.");
    setError(null);
    act(async () => {
      await api.post("/api/auth/enable", { name: name.trim() || undefined, username: username.trim(), password });
      location.reload();
    });
  };
  return (
    <section className="card stack" data-testid="household-card">
      <h2>Household and sign-in</h2>
      <p className="small">Sign-in is off: anyone who can open Brewlab uses it as you.</p>
      <p className="muted small">Turn it on to add the people you live with. Everyone gets their own recipes, brew log, ratings, Discover board and settings. Gear, the stash and water are shared by the household. You become its admin.</p>
      {!open ? (
        <button className="block" onClick={() => setOpen(true)} data-testid="signin-start">Turn on sign-in…</button>
      ) : (
        <form className="stack" onSubmit={submit} data-testid="signin-enable">
          <Field label="Your name" htmlFor="hh-name"><input id="hh-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="What the household calls you" autoComplete="name" /></Field>
          <Field label="Username" htmlFor="hh-user" hint={USERNAME_HINT}>
            <input id="hh-user" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} required />
          </Field>
          <Field label="Password" htmlFor="hh-pass" hint="At least 8 characters.">
            <input id="hh-pass" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required minLength={8} />
          </Field>
          <Field label="Password again" htmlFor="hh-pass2">
            <input id="hh-pass2" type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required minLength={8} />
          </Field>
          {error && <div className="note" role="alert">{error}</div>}
          <p className="hint">Scripts that call Brewlab (a backup from cron, Prometheus) will need an API token once sign-in is on. You can make one here afterwards.</p>
          <div className="row wrap">
            <button className="primary" type="submit">Turn on sign-in</button>
            <button type="button" onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </form>
      )}
    </section>
  );
}

/* ---------- you ---------- */

function YouCard() {
  const { act, toast } = useData();
  const { me, reload } = useMe();
  const user = me.user!;
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(me.account?.email ?? "");
  const [pw, setPw] = useState({ current: "", next: "", again: "", revokeTokens: false });
  const [myTokens, setMyTokens] = useState(0);
  const [pwOpen, setPwOpen] = useState(false);
  useEffect(() => { if (pwOpen) api.get<unknown[]>("/api/auth/tokens").then((t) => setMyTokens(t.length), () => {}); }, [pwOpen]);
  const [error, setError] = useState<string | null>(null);
  const [devices, setDevices] = useState<Device[] | null>(null);
  const loadDevices = useCallback(() => { api.get<Device[]>("/api/auth/sessions").then(setDevices).catch(() => {}); }, []);
  useEffect(loadDevices, [loadDevices]);
  const changePw = (e: React.FormEvent) => {
    e.preventDefault();
    if (pw.next !== pw.again) return setError("The two new passwords don't match.");
    setError(null);
    act(async () => {
      await api.put("/api/auth/me", { currentPassword: pw.current, password: pw.next, revokeTokens: pw.revokeTokens });
      setPw({ current: "", next: "", again: "", revokeTokens: false });
      setPwOpen(false);
      loadDevices();
      await reload();
      toast(`Password changed. Your other devices are signed out${pw.revokeTokens ? " and your API tokens deleted" : ""}.`);
    });
  };
  return (
    <section className="card stack" data-testid="you-card">
      <h2>You</h2>
      <PictureEditor />
      <p className="small">Signed in as <strong>{user.name}</strong> ({user.username}){user.role === "admin" ? " · the household's admin" : ""}.</p>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); act(async () => { await api.put("/api/auth/me", { name, email: email.trim() || null }); await reload(); }, "Saved"); }}>
        <Field label="Your name" htmlFor="you-name"><input id="you-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></Field>
        <Field label="Email" htmlFor="you-email" hint={me.sso?.email ? "For password-reset links." : "Optional. Used for password-reset links once the admin sets up email."}>
          <input id="you-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
        </Field>
        <button type="submit" disabled={!name.trim() || (name.trim() === user.name && email.trim() === (me.account?.email ?? ""))}>Save</button>
      </form>
      <SignInWays />
      {me.account?.ldapOnly ? <p className="hint">Your household admin requires LDAP for your sign-in. Ask them to allow your Brewlab password if you need it.</p> : !pwOpen ? (
        <button onClick={() => setPwOpen(true)}>{me.account?.hasPassword === false ? "Set a Brewlab password…" : "Change password…"}</button>
      ) : (
        <form className="stack" onSubmit={changePw} data-testid="change-password">
          {me.account?.hasPassword !== false && <Field label="Current password" htmlFor="pw-cur"><input id="pw-cur" type="password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} autoComplete="current-password" required /></Field>}
          <Field label="New password" htmlFor="pw-new" hint="At least 8 characters. Your other devices are signed out."><input id="pw-new" type="password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} autoComplete="new-password" required minLength={8} /></Field>
          <Field label="New password again" htmlFor="pw-new2"><input id="pw-new2" type="password" value={pw.again} onChange={(e) => setPw({ ...pw, again: e.target.value })} autoComplete="new-password" required minLength={8} /></Field>
          {myTokens > 0 && <RevokeTokens count={myTokens} whose="your" checked={pw.revokeTokens} onChange={(v) => setPw({ ...pw, revokeTokens: v })} id="pw-revoke" />}
          {error && <div className="note" role="alert">{error}</div>}
          <div className="row wrap">
            <button className="primary" type="submit">Change password</button>
            <button type="button" onClick={() => { setPwOpen(false); setError(null); }}>Cancel</button>
          </div>
        </form>
      )}
      {devices && devices.length > 0 && (
        <div className="stack">
          <h3 className="small">Signed in on</h3>
          <ul className="plain-list" data-testid="devices">
            {devices.map((d) => (
              <li key={d.id} className="row">
                <span className="grow small">{d.device}{d.current ? " · this device" : ""}<br /><span className="muted">last used {fmtDate(d.lastSeenAt)}</span></span>
                {!d.current && <button className="small-btn" onClick={() => act(async () => { await api.del(`/api/auth/sessions/${d.id}`); loadDevices(); })}>Sign out</button>}
              </li>
            ))}
          </ul>
          {devices.length > 1 && <button onClick={() => act(async () => { await api.del("/api/auth/sessions/others"); loadDevices(); })}>Sign out everywhere else</button>}
        </div>
      )}
      <button className="block" onClick={signOut} data-testid="sign-out">Sign out</button>
    </section>
  );
}

/* ---------- the household (admin) ---------- */

/** What the household shares right now, in one sentence (follows Sharing). */
export function sharingSummary(sh: Sharing) {
  const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
  const shared = [sh.gear && "gear", sh.stash && "the stash", sh.water && "water"].filter(Boolean) as string[];
  const own = [!sh.gear && "gear", !sh.stash && "bags", !sh.water && "water"].filter(Boolean) as string[];
  const parts = [
    shared.length ? `${list(shared).replace(/^./, (c) => c.toUpperCase())} ${shared.length === 1 ? "is" : "are"} shared` : "Nothing is shared",
    own.length ? `everyone keeps their own ${list(own)}` : "",
    sh.recipes === "all" ? "everyone sees everyone's recipes" : sh.recipes === "per-recipe" ? "recipes are private unless shared one by one" : "recipes are private",
  ].filter(Boolean);
  return `${parts.join("; ")}. Brew logs, ratings, Discover and settings are each person's own${sh.insights ? ", and the household can see each other's Insights" : ""}.`;
}

function PeopleCard() {
  const { act } = useData();
  const { settings } = useData();
  const { me, reload } = useMe();
  const [people, setPeople] = useState<Member[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const load = useCallback(() => { api.get<Member[]>("/api/users").then(setPeople).catch(() => {}); }, []);
  useEffect(load, [load]);
  const remove = (p: Member) => {
    if (!confirm(`Remove ${p.name} from the household? Their recipes, brew log, ratings, Discover board and settings are deleted. Gear, the stash and water stay. This can't be undone.`)) return;
    act(async () => { await api.del(`/api/users/${p.id}`); load(); await reload(); });
  };
  return (
    <section className="card stack" data-testid="people-card">
      <h2>Household</h2>
      <p className="muted small" data-testid="sharing-summary">{sharingSummary(settings.sharing)}</p>
      <ul className="plain-list" data-testid="people">
        {(people ?? []).map((p) => (
          <li key={p.id} className="stack">
            <div className="row">
              <Avatar person={p} size={36} />
              <span className="grow">
                <strong>{p.name}</strong>{p.id === me.user?.id ? " (you)" : ""}<br />
                <span className="muted small">{p.username ?? "no username"} · {p.role === "admin" ? "admin" : "member"}{p.authSource ? ` · ${p.authSource === "oidc" ? "single sign-on" : "LDAP"}` : ""} · {p.invited && !p.hasPassword ? "invited" : p.sessions ? `signed in on ${p.sessions} device${p.sessions === 1 ? "" : "s"}` : "not signed in yet"}</span>
              </span>
              <button className="small-btn" onClick={() => setEditing(editing === p.id ? null : p.id)} aria-expanded={editing === p.id} aria-label={`Edit ${p.name}`}>Edit</button>
            </div>
            {editing === p.id && <EditPerson person={p} self={p.id === me.user?.id} onDone={() => { setEditing(null); load(); reload(); }} onRemove={() => remove(p)} />}
          </li>
        ))}
      </ul>
      {adding ? <AddPerson onDone={() => { setAdding(false); load(); reload(); }} onCancel={() => setAdding(false)} />
        : <button className="block" onClick={() => setAdding(true)} data-testid="add-person">Add someone…</button>}
      {people && <TurnOffSignin />}
    </section>
  );
}

function AddPerson({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const { act } = useData();
  const { me } = useMe();
  const canInvite = Boolean(me.sso?.email);
  const [f, setF] = useState({ name: "", username: "", password: "", email: "", invite: canInvite, role: "member" as "member" | "admin" });
  const invite = canInvite && f.invite;
  return (
    <form className="stack sub-card" data-testid="add-person-form" onSubmit={(e) => { e.preventDefault(); act(async () => { await api.post("/api/users", { ...f, email: f.email.trim() || null, invite, password: invite ? undefined : f.password }); onDone(); }, invite ? `Invite sent to ${f.email.trim()}` : `${f.name.trim()} added`); }}>
      <h3>Add someone</h3>
      <Field label="Name" htmlFor="ap-name"><input id="ap-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></Field>
      <Field label="Username" htmlFor="ap-user" hint={USERNAME_HINT}>
        <input id="ap-user" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off" required />
      </Field>
      <Field label="Email" htmlFor="ap-email" hint={canInvite ? undefined : "Optional. For password-reset links once email is set up."}>
        <input id="ap-email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="off" required={invite} />
      </Field>
      {canInvite && (
        <label className="toggle-row">
          <input type="checkbox" checked={f.invite} onChange={(e) => setF({ ...f, invite: e.target.checked })} data-testid="ap-invite" />
          <span>Email them an invite to choose their own password</span>
        </label>
      )}
      {!invite && (
        <Field label="Password" htmlFor="ap-pass" hint="At least 8 characters. Give it to them; they can change it in Settings.">
          <input id="ap-pass" type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" required minLength={8} />
        </Field>
      )}
      <RolePicker value={f.role} onChange={(role) => setF({ ...f, role })} />
      <div className="row wrap">
        <button className="primary" type="submit">{invite ? "Add and send invite" : "Add"}</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function EditPerson({ person, self, onDone, onRemove }: { person: Member; self: boolean; onDone: () => void; onRemove: () => void }) {
  const { act } = useData();
  const { me } = useMe();
  const [f, setF] = useState({ name: person.name, username: person.username ?? "", email: person.email ?? "", role: person.role, password: "", revokeTokens: false, ldapOnly: person.ldapOnly });
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const body: Record<string, string | boolean> = {};
    if (f.name.trim() !== person.name) body.name = f.name;
    if (f.username.trim() !== (person.username ?? "")) body.username = f.username;
    if (f.email.trim() !== (person.email ?? "")) body.email = f.email.trim();
    if (f.role !== person.role) body.role = f.role;
    if (f.ldapOnly !== person.ldapOnly) body.ldapOnly = f.ldapOnly;
    if (f.password) { body.password = f.password; if (f.revokeTokens) body.revokeTokens = true; }
    act(async () => { if (Object.keys(body).length) await api.put(`/api/users/${person.id}`, body); onDone(); });
  };
  return (
    <form className="stack sub-card" onSubmit={save} data-testid="edit-person">
      <Field label="Name" htmlFor={`ep-name-${person.id}`}><input id={`ep-name-${person.id}`} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></Field>
      <Field label="Username" htmlFor={`ep-user-${person.id}`}>
        <input id={`ep-user-${person.id}`} value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} autoCapitalize="none" autoCorrect="off" spellCheck={false} required />
      </Field>
      <Field label="Email" htmlFor={`ep-email-${person.id}`}>
        <input id={`ep-email-${person.id}`} type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="off" />
      </Field>
      {!self && !person.ldapOnly && !(person.authSource && !person.hasPassword) && me.sso?.email && person.email && (
        <button type="button" onClick={() => act(async () => { await api.post(`/api/users/${person.id}/email-link`); }, person.hasPassword ? `Reset link sent to ${person.email}` : `Invite sent to ${person.email}`)}>
          {person.hasPassword ? "Email them a reset link" : "Send the invite again"}
        </button>
      )}
      {!self && (<>
        {person.sessions > 0 && <button type="button" onClick={() => { if (confirm(`Sign ${person.name} out on all devices?`)) act(async () => { await api.del(`/api/users/${person.id}/sessions`); onDone(); }, "Devices signed out"); }}>Sign out their devices…</button>}
        <Field label="New password" htmlFor={`ep-pass-${person.id}`} hint="Leave empty to keep theirs. A new one signs them out everywhere.">
          <input id={`ep-pass-${person.id}`} type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" minLength={8} />
        </Field>
        {f.password && person.apiTokens > 0 && <RevokeTokens count={person.apiTokens} whose={`${person.name}'s`} checked={f.revokeTokens} onChange={(v) => setF({ ...f, revokeTokens: v })} id={`ep-revoke-${person.id}`} />}
      </>)}
      <RolePicker value={f.role} onChange={(role) => setF({ ...f, role })} />
      {(person.authSource === "ldap" || person.links?.includes("ldap") || person.ldapOnly) && <>
        <label className="toggle-row"><input type="checkbox" checked={f.ldapOnly} onChange={(e) => setF({ ...f, ldapOnly: e.target.checked })} /><span>Require LDAP sign-in for this person</span></label>
        <p className="hint">Their Brewlab password and password-reset links cannot sign them in while this is on. Existing API tokens still work. A household admin can turn it off; keep a local-password admin for recovery.</p>
      </>}
      <div className="row wrap">
        <button className="primary" type="submit">Save</button>
        <button type="button" onClick={onDone}>Cancel</button>
        {!self && <button type="button" className="danger" onClick={onRemove} aria-label={`Remove ${person.name} from the household`}>Remove…</button>}
      </div>
    </form>
  );
}

function RolePicker({ value, onChange }: { value: "admin" | "member"; onChange: (r: "admin" | "member") => void }) {
  return (
    <div className="field">
      <span className="label-row"><label>Role</label></span>
      <div className="seg big" role="group" aria-label="Role">
        {(["member", "admin"] as const).map((r) => (
          <button type="button" key={r} className={value === r ? "on" : ""} aria-pressed={value === r} onClick={() => onChange(r)}>{r === "admin" ? "Admin" : "Member"}</button>
        ))}
      </div>
      <div className="hint">Admins also manage the household, backups, the AI provider, metrics and updates.</div>
    </div>
  );
}

function TurnOffSignin() {
  const { act } = useData();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const { me } = useMe();
  const others = (me.household ?? []).filter((p) => p.id !== me.user?.id).length;
  if (!open) return <button className="link small" onClick={() => setOpen(true)}>Turn off sign-in…</button>;
  if (others > 0)
    return (
      <div className="stack sub-card" data-testid="turn-off-blocked">
        <p className="small">Sign-in can only be turned off once you're the only one here: without it, anyone who opens Brewlab uses it as you and sees your data. Remove the {others === 1 ? "other person" : `other ${others} people`} first (their recipes, brew log and ratings are deleted; gear, the stash and water stay).</p>
        <div className="row wrap"><button type="button" onClick={() => setOpen(false)}>OK</button></div>
      </div>
    );
  return (
    <form className="stack sub-card" onSubmit={(e) => { e.preventDefault(); act(async () => { await api.post("/api/auth/disable", { password }); location.reload(); }); }}>
      <p className="small">Without sign-in, anyone who can open Brewlab uses it as you. Your API tokens stop being needed.</p>
      <Field label="Your password" htmlFor="off-pass"><input id="off-pass" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></Field>
      <div className="row wrap">
        <button className="danger" type="submit">Turn off sign-in</button>
        <button type="button" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}

/**
 * "Also delete the API tokens" when a password changes: tokens keep working otherwise (scripts and
 * Prometheus would stop), so it's a choice, said plainly either way.
 */
export function RevokeTokens({ count, whose, checked, onChange, id }: { count: number; whose: string; checked: boolean; onChange: (v: boolean) => void; id: string }) {
  return (
    <div className="stack tight" data-testid="revoke-tokens">
      <label className="check" htmlFor={id}>
        <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span>Also delete {whose} {count} API token{count === 1 ? "" : "s"}</span>
      </label>
      <span className="hint">{checked ? "Scripts and Prometheus using them stop working until they get a new token." : "They keep working. Delete them if someone else may have had this password."}</span>
    </div>
  );
}

/* ---------- API tokens ---------- */

function TokensCard() {
  const { act } = useData();
  const { me } = useMe();
  const [tokens, setTokens] = useState<Token[] | null>(null);
  const [name, setName] = useState("");
  const [expiry, setExpiry] = useState("");
  const [made, setMade] = useState<{ name: string; token: string; expiresAt: string | null } | null>(null);
  const load = useCallback(() => { api.get<Token[]>("/api/auth/tokens").then(setTokens).catch(() => {}); }, []);
  useEffect(load, [load]);
  const create = (e: React.FormEvent) => {
    e.preventDefault();
    act(async () => {
      const t = await api.post<{ name: string; token: string; expiresAt: string | null }>("/api/auth/tokens", { name, expiresDays: expiry ? Number(expiry) : null });
      setMade(t);
      setName("");
      load();
    });
  };
  const origin = location.origin;
  return (
    <section className="card stack" data-testid="tokens-card">
      <h2>API tokens</h2>
      <p className="muted small">For scripts that call Brewlab: a nightly backup from cron, Prometheus, a shortcut. A token acts as you{me.user?.role === "admin" ? " (with admin rights)" : ""}, so keep it secret.</p>
      {made && (
        <div className="ok-note small stack" data-testid="new-token">
          <span><strong>{made.name}</strong>: copy it now. It won't be shown again. {made.expiresAt ? `It stops working on ${fmtDate(made.expiresAt)}.` : "It never expires."}</span>
          <code className="cmd" style={{ userSelect: "all" }}>{made.token}</code>
          <span>For example:</span>
          <code className="cmd">curl -XPOST -H "Authorization: Bearer {made.token}" {origin}/api/backups</code>
          <button className="small-btn" onClick={() => { navigator.clipboard?.writeText(made.token).catch(() => {}); }}>Copy token</button>
        </div>
      )}
      {tokens && tokens.length > 0 && (
        <ul className="plain-list" data-testid="tokens">
          {tokens.map((t) => (
            <li key={t.id} className="row">
              <span className="grow small"><strong>{t.name}</strong> · …{t.hint}<br /><span className="muted">made {fmtDate(t.createdAt)} · {t.lastUsedAt ? `last used ${fmtDate(t.lastUsedAt)}` : "not used yet"} · </span>
                {!t.expiresAt ? <span className="muted">never expires</span>
                  : Date.parse(t.expiresAt) <= Date.now() ? <strong className="danger-text" data-testid="token-expired">expired {fmtDate(t.expiresAt)}</strong>
                  : <span className="muted">expires {fmtDate(t.expiresAt)}</span>}</span>
              <button className="small-btn danger" aria-label={`Delete the token ${t.name}`}
                onClick={() => { if (confirm(`Delete the token "${t.name}"? Anything using it stops working.`)) act(async () => { await api.del(`/api/auth/tokens/${t.id}`); load(); }); }}>Delete</button>
            </li>
          ))}
        </ul>
      )}
      <form className="row wrap" onSubmit={create}>
        <Field label="New token for" htmlFor="tok-name"><input id="tok-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. nightly backup" /></Field>
        <Field label="Expires" htmlFor="tok-expiry">
          <select id="tok-expiry" value={expiry} onChange={(e) => setExpiry(e.target.value)}>
            {TOKEN_EXPIRY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
        <button type="submit" disabled={!name.trim()}>Make a token</button>
      </form>
    </section>
  );
}

/* ---------- sign-in sessions (admin) ---------- */

/** How long a device stays signed in without use (the open app too; never during a brew). */
function SessionsCard() {
  const { settings, saveSettings, act } = useData();
  const m = settings.sessions.minutes;
  return (
    <section className="card stack" data-testid="sessions-card">
      <h2>Sign-in sessions</h2>
      <div className="pref-row">
        <label htmlFor="sess-minutes">Sign out after no use for</label>
        <select id="sess-minutes" value={m} onChange={(e) => act(() => saveSettings({ sessions: { minutes: Number(e.target.value) } }), "Saved")}>
          {SESSION_CHOICES.map((v) => <option key={v} value={v}>{fmtSessionLength(v)}</option>)}
          {!SESSION_CHOICES.includes(m) && <option value={m}>{fmtSessionLength(m)}</option>}
        </select>
      </div>
      <p className="hint">
        Counted from the last use on each phone or computer; using Brewlab starts it again. When it runs out, that device has to
        sign in again, even with the app left open, so a short time suits a shared device like a kitchen tablet. Never during a brew: an
        unsaved brew keeps you signed in. A shorter time applies to devices already signed in. API tokens (scripts, Prometheus)
        aren't affected.
      </p>
    </section>
  );
}

/* ---------- what the household shares (admin) ---------- */

function SharingCard() {
  const { settings, saveSettings, act } = useData();
  const sh = settings.sharing;
  const set = (patch: Partial<Sharing>) => act(() => saveSettings({ sharing: { ...sh, ...patch } }), "Saved");
  const onOff = (key: "gear" | "stash" | "water", label: string, what: string) => (
    <div className="stack tight" key={key}>
      <div className="pref-row">
        <h3>{label}</h3>
        <div className="seg" role="group" aria-label={`Share ${what}`}>
          {[true, false].map((v) => (
            <button key={String(v)} className={sh[key] === v ? "on" : ""} aria-pressed={sh[key] === v} onClick={() => set({ [key]: v })}>{v ? "Shared" : "Each their own"}</button>
          ))}
        </div>
      </div>
    </div>
  );
  return (
    <section className="card stack" data-testid="sharing-card">
      <h2>Sharing</h2>
      <p className="muted small">Items stay with whoever added them, so you can switch an area back and forth without losing anything.</p>
      {onOff("gear", "Gear", "gear")}
      {onOff("stash", "Stash", "the stash")}
      {onOff("water", "Water", "water recipes")}
      <div className="stack tight">
        <div className="pref-row">
          <h3>Recipes</h3>
          <div className="seg" role="group" aria-label="Share recipes">
            {([["off", "Private"], ["per-recipe", "Recipe by recipe"], ["all", "All"]] as const).map(([v, l]) => (
              <button key={v} className={sh.recipes === v ? "on" : ""} aria-pressed={sh.recipes === v} onClick={() => set({ recipes: v })}>{l}</button>
            ))}
          </div>
        </div>
        <p className="hint">{sh.recipes === "off" ? "Everyone's recipes are their own." : sh.recipes === "all" ? "Everyone sees everyone's recipes." : "Each person chooses which of their recipes to share (Share with household on the recipe)."} Others can brew from or copy a shared recipe; only its owner edits it.</p>
      </div>
      <div className="stack tight">
        <div className="pref-row">
          <h3>Insights and brew logs</h3>
          <div className="seg" role="group" aria-label="Share Insights">
            {[true, false].map((v) => (
              <button key={String(v)} className={sh.insights === v ? "on" : ""} aria-pressed={sh.insights === v} onClick={() => set({ insights: v })}>{v ? "Shared" : "Private"}</button>
            ))}
          </div>
        </div>
        <p className="hint">Shared: Insights can show the household's brews added up, or one person's. Ratings, Discover and settings always stay each person's own.</p>
      </div>
      <div className="stack tight">
        <div className="pref-row">
          <h3>Your AI key</h3>
          <div className="seg" role="group" aria-label="Share the AI key">
            {[true, false].map((v) => (
              <button key={String(v)} className={sh.ai === v ? "on" : ""} aria-pressed={sh.ai === v} onClick={() => set({ ai: v })}>{v ? "Shared" : "Admins only"}</button>
            ))}
          </div>
        </div>
        <p className="hint">Shared: people without their own key use the household's (Settings → Discover &amp; AI) for bag photos and their weekly Discover research, on your account's bill.</p>
      </div>
    </section>
  );
}

/** You card: signing in with the directory (link / unlink). */
function SignInWays() {
  const { act } = useData();
  const { me, reload } = useMe();
  const [pending, setPending] = useState(false);
  const linked = me.account?.linked ?? null;
  const oidc = me.sso?.oidc ?? null;
  const links = me.account?.links ?? (linked ? [linked] : []);
  const methods = me.account?.methods ?? { local: Boolean(me.account?.hasPassword && !me.account?.ldapOnly), oidc: links.includes("oidc") && !me.account?.ldapOnly, ldap: links.includes("ldap") };
  const toggle = async (source: "local" | "oidc" | "ldap", enabled: boolean) => {
    setPending(true);
    try { await act(async () => { await api.put(`/api/auth/me/methods/${source}`, { enabled }); await reload(); }, "Sign-in methods updated"); }
    finally { setPending(false); }
  };
  const unlink = (source: "oidc" | "ldap") => {
    const label = source === "oidc" ? oidc || "single sign-on" : "LDAP";
    if (confirm(`Unlink ${label} from your account?`)) act(async () => { await api.del(`/api/auth/me/link/${source}`); await reload(); }, `${label} unlinked`);
  };
  return (
    <section className="stack tight" data-testid="sign-in-ways" aria-labelledby="sign-in-methods-title">
      <h3 id="sign-in-methods-title">Authentication methods</h3>
      <p className="hint">Choose which linked methods can sign in. Disabling a method keeps it linked and does not sign out existing sessions.</p>
      <label className="toggle-row"><input type="checkbox" checked={methods.local} disabled={pending || !me.account?.hasPassword || me.account?.ldapOnly} onChange={(e) => toggle("local", e.target.checked)} /><span>Brewlab password{me.account?.ldapOnly ? " (LDAP required)" : !me.account?.hasPassword ? " (set a password first)" : ""}</span></label>
      <div className="row wrap"><label className="toggle-row grow"><input type="checkbox" checked={methods.oidc} disabled={pending || !links.includes("oidc") || me.account?.ldapOnly} onChange={(e) => toggle("oidc", e.target.checked)} /><span>{oidc ?? "Single sign-on"} (OIDC){me.account?.ldapOnly && links.includes("oidc") ? " (LDAP required)" : ""}</span></label>
        {links.includes("oidc") ? <button type="button" className="small-btn" onClick={() => unlink("oidc")}>Unlink OIDC</button> : oidc && <button type="button" className="small-btn" data-testid="oidc-link" onClick={() => act(async () => { location.href = (await api.post<{ url: string }>("/api/auth/oidc/link", {})).url; })}>Link OIDC</button>}
      </div>
      <div className="row wrap"><label className="toggle-row grow"><input type="checkbox" checked={methods.ldap} disabled={pending || !links.includes("ldap") || me.account?.ldapOnly} onChange={(e) => toggle("ldap", e.target.checked)} /><span>Directory (LDAP){me.account?.ldapOnly ? " (required by admin)" : ""}</span></label>
        {links.includes("ldap") && <button type="button" className="small-btn" onClick={() => unlink("ldap")}>Unlink LDAP</button>}
      </div>
      {!links.includes("ldap") && me.sso?.ldap && <p className="hint">Sign in with your directory credentials to link LDAP when automatic linking is enabled.</p>}
    </section>
  );
}

/* ---------- single sign-on (admin) ---------- */

interface SsoView {
  oidc: { enabled: boolean; issuer: string; clientId: string; hasSecret: boolean; publicUrl: string; label: string; adminGroup: string | null; allowedGroup: string | null; redirectUri: string; logoutProvider?: boolean; logoutUri?: string; postLogoutUri?: string; linkExisting?: boolean; recoveryUrl?: string | null } | null;
  ldap: { enabled: boolean; url: string; bindDn: string | null; hasBindPassword: boolean; baseDn: string; userFilter: string; adminGroup: string | null; allowedGroup: string | null; tlsInsecure: boolean; allowInsecure?: boolean; linkExisting?: boolean; recoveryUrl?: string | null; bindTimeoutSeconds?: number } | null;
  oidcEnv: boolean; ldapEnv: boolean;
}

export function SsoCard() {
  const [v, setV] = useState<SsoView | null>(null);
  const load = useCallback(() => { api.get<SsoView>("/api/auth/sso").then(setV).catch(() => {}); }, []);
  useEffect(load, [load]);
  if (!v) return null;
  return (
    <section className="card stack" data-testid="sso-card">
      <h2>Single sign-on</h2>
      <p className="muted small">Let the household sign in with authentik (or another OpenID Connect or LDAP directory). Brewlab passwords keep working, so you can't be locked out. The first sign-in adds the person to the household.</p>
      <OidcForm v={v} onSaved={setV} />
      <LdapForm v={v} onSaved={setV} />
    </section>
  );
}

const groupHint = "Optional. Members of this group are admins; everyone else is a member (for people added by single sign-on).";
const allowHint = "Optional. Only members of this group can sign in this way.";

function OidcForm({ v, onSaved }: { v: SsoView; onSaved: (v: SsoView) => void }) {
  const { act, toast } = useData();
  const o = v.oidc;
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({
    issuer: o?.issuer ?? "", clientId: o?.clientId ?? "", clientSecret: "", publicUrl: o?.publicUrl ?? location.origin,
    label: o?.label ?? "authentik", adminGroup: o?.adminGroup ?? "", allowedGroup: o?.allowedGroup ?? "", recoveryUrl: o?.recoveryUrl ?? "",
  });
  const [logoutProvider, setLogoutProvider] = useState(o?.logoutProvider !== false);
  const [linkExisting, setLinkExisting] = useState(o?.linkExisting !== false);
  const base = (f.publicUrl || location.origin).replace(/\/+$/, "");
  const redirect = `${base}/api/auth/oidc/callback`;
  const copy = (label: string, value: string, testid: string) => (
    <>
      <code className="cmd" style={{ userSelect: "all" }} data-testid={testid}>{value}</code>
      <div className="row"><button type="button" className="small-btn" onClick={() => { navigator.clipboard?.writeText(value).then(() => toast(`${label} copied`), () => {}); }}>Copy {label.toLowerCase()}</button></div>
    </>
  );
  const field = (k: keyof typeof f, label: string, hint?: string, type = "text") => (
    <Field label={label} htmlFor={`oidc-${k}`} hint={hint}>
      <input id={`oidc-${k}`} type={type} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} autoCapitalize="none" autoCorrect="off" spellCheck={false}
        autoComplete={type === "password" ? "new-password" : "off"} />
    </Field>
  );
  return (
    <div className="sub-card stack" data-testid="oidc-form">
      <div className="pref-row">
        <h3>OpenID Connect</h3>
        <span className="small muted">{v.oidcEnv ? "set by the server" : o?.enabled ? `on · "Sign in with ${o.label}"` : "off"}</span>
      </div>
      {v.oidcEnv ? <p className="hint">Set with OIDC_* environment variables on the server.</p> : !open ? (
        <div className="row wrap">
          <button onClick={() => setOpen(true)}>{o ? "Edit…" : "Set up…"}</button>
          {o && <button className="danger" onClick={() => act(async () => onSaved(await api.del<SsoView>("/api/auth/sso/oidc")), "Turned off")}>Turn off</button>}
        </div>
      ) : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); act(async () => { onSaved(await api.put<SsoView>("/api/auth/sso/oidc", { ...f, logoutProvider, linkExisting })); setOpen(false); }, "Saved"); }}>
          <p className="hint">In authentik: add an OAuth2/OpenID provider (confidential) and an application for Brewlab. Its redirect URI is:</p>
          {copy("Redirect URI", redirect, "oidc-redirect")}
          <p className="hint">Logout URI (in authentik, with the back-channel logout method): when you sign out of authentik, or it ends a session, Brewlab signs you out too.</p>
          {copy("Logout URI", `${base}/api/auth/oidc/backchannel-logout`, "oidc-logout-uri")}
          <label className="check" htmlFor="oidc-logout-provider">
            <input id="oidc-logout-provider" type="checkbox" checked={logoutProvider} onChange={(e) => setLogoutProvider(e.target.checked)} />
            <span>Signing out of Brewlab also signs out of {f.label || "the provider"}</span>
          </label>
          {logoutProvider && (
            <>
              <p className="hint">Add this as a second redirect URI in authentik too: it's where you land after signing out there.</p>
              {copy("Sign-out return URI", `${base}/`, "oidc-post-logout")}
            </>
          )}
          <p className="hint">Tip: pick a <strong>Signing Key</strong> in the authentik provider. Without one, authentik signs with the client secret, which Brewlab also accepts.</p>
          {field("issuer", "Issuer URL", "authentik: the provider's OpenID Configuration Issuer, like https://auth.example/application/o/brewlab/")}
          {field("clientId", "Client ID")}
          {field("clientSecret", "Client secret", o?.hasSecret ? "Saved. Leave empty to keep it." : undefined, "password")}
          {field("publicUrl", "Brewlab's address", "As people open it (the redirect URI starts with it).")}
          {field("label", "Button label", "Shown as “Sign in with …”.")}
          {field("adminGroup", "Admin group", groupHint)}
          {field("allowedGroup", "Allowed group", allowHint)}
          {field("recoveryUrl", "Password recovery link", "Optional. Shown on the sign-in screen for people who use this provider.", "url")}
          <label className="toggle-row"><input type="checkbox" checked={linkExisting} onChange={(e) => setLinkExisting(e.target.checked)} /><span>Link existing accounts with the same username or verified email</span></label>
          <p className="hint">Only enable this if you trust the provider to control usernames and verify email addresses. Matching accounts keep their Brewlab role and data.</p>
          <div className="row wrap">
            <button className="primary" type="submit">Save</button>
            <button type="button" onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </form>
      )}
    </div>
  );
}

function LdapForm({ v, onSaved }: { v: SsoView; onSaved: (v: SsoView) => void }) {
  const { act, toast } = useData();
  const l = v.ldap;
  const [open, setOpen] = useState(false);
  const [testUser, setTestUser] = useState("");
  const [linkExisting, setLinkExisting] = useState(l?.linkExisting !== false);
  const [allowInsecure, setAllowInsecure] = useState(l?.allowInsecure === true);
  const [bindTimeout, setBindTimeout] = useState(String(l?.bindTimeoutSeconds ?? 120));
  const [f, setF] = useState({
    url: l?.url ?? "", bindDn: l?.bindDn ?? "", bindPassword: "", baseDn: l?.baseDn ?? "ou=users,dc=ldap,dc=goauthentik,dc=io",
    userFilter: l?.userFilter ?? "(cn={username})", adminGroup: l?.adminGroup ?? "", allowedGroup: l?.allowedGroup ?? "", recoveryUrl: l?.recoveryUrl ?? "", tlsInsecure: l?.tlsInsecure ?? false,
  });
  const field = (k: Exclude<keyof typeof f, "tlsInsecure">, label: string, hint?: string, type = "text") => (
    <Field label={label} htmlFor={`ldap-${k}`} hint={hint}>
      <input id={`ldap-${k}`} type={type} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} autoCapitalize="none" autoCorrect="off" spellCheck={false}
        autoComplete={type === "password" ? "new-password" : "off"} />
    </Field>
  );
  const test = () => act(async () => {
    const r = await api.post<{ message: string }>("/api/auth/sso/ldap/test", { username: testUser || null });
    toast(r.message);
  });
  return (
    <div className="sub-card stack" data-testid="ldap-form">
      <div className="pref-row">
        <h3>LDAP</h3>
        <span className="small muted">{v.ldapEnv ? "set by the server" : l?.enabled ? "on" : "off"}</span>
      </div>
      {v.ldapEnv ? <p className="hint">Set with LDAP_* environment variables on the server.</p> : !open ? (
        <div className="row wrap">
          <button onClick={() => setOpen(true)}>{l ? "Edit…" : "Set up…"}</button>
          {l && <button className="danger" onClick={() => act(async () => onSaved(await api.del<SsoView>("/api/auth/sso/ldap")), "Turned off")}>Turn off</button>}
        </div>
      ) : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); act(async () => { onSaved(await api.put<SsoView>("/api/auth/sso/ldap", { ...f, linkExisting, allowInsecure, bindTimeoutSeconds: Number(bindTimeout) })); setOpen(false); }, "Saved"); }}>
          <p className="hint">People sign in on Brewlab's usual form with their directory username and password. In authentik: an LDAP provider and outpost, and a service account that can search.</p>
          {field("url", "Address", "ldap://authentik-ldap:389, or ldaps://…:636")}
          {field("bindDn", "Service account DN", "authentik: cn=<service account>,ou=users,dc=ldap,dc=goauthentik,dc=io. Empty: search anonymously.")}
          {field("bindPassword", "Service account password", l?.hasBindPassword ? "Saved. Leave empty to keep it." : undefined, "password")}
          {field("baseDn", "Base DN", "Where people are.")}
          {field("userFilter", "User filter", "{username} is what's typed. authentik: (cn={username}).")}
          {field("adminGroup", "Admin group", `${groupHint} A name or a full DN.`)}
          {field("allowedGroup", "Allowed group", allowHint)}
          {field("recoveryUrl", "Password recovery link", "Optional. Shown on the sign-in screen for people who use this directory.", "url")}
          <Field label="Sign-in timeout (seconds)" htmlFor="ldap-bind-timeout" hint="Time to approve a directory MFA request. Default 120 seconds; 10–300."><input id="ldap-bind-timeout" type="number" min={10} max={300} step={1} required value={bindTimeout} onChange={(e) => setBindTimeout(e.target.value)} /></Field>
          <label className="toggle-row"><input type="checkbox" checked={linkExisting} onChange={(e) => setLinkExisting(e.target.checked)} /><span>Link existing accounts with the same directory username</span></label>
          <p className="hint">Only enable this if you trust the directory to control usernames. Matching accounts keep their Brewlab role and data.</p>
          <label className="toggle-row"><input type="checkbox" checked={f.tlsInsecure} onChange={(e) => setF({ ...f, tlsInsecure: e.target.checked })} /><span>Accept a self-signed certificate (LDAPS or StartTLS)</span></label>
          <label className="toggle-row"><input type="checkbox" checked={allowInsecure} onChange={(e) => setAllowInsecure(e.target.checked)} /><span>Allow unencrypted LDAP binds</span></label>
          <p className="hint">LDAP connections use StartTLS by default. Unencrypted binds expose passwords to the network; use only on a trusted, protected connection.</p>
          <div className="row wrap">
            <button className="primary" type="submit">Save</button>
            <button type="button" onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </form>
      )}
      {l && !open && (
        <div className="row wrap">
          <input aria-label="Username to look up" placeholder="A username to look up" value={testUser} onChange={(e) => setTestUser(e.target.value)} autoCapitalize="none" />
          <button onClick={test}>Test</button>
        </div>
      )}
    </div>
  );
}

/** You card: your profile picture (shown top right and to the household). */
function PictureEditor() {
  const { act, toast } = useData();
  const { me, reload } = useMe();
  const input = useRef<HTMLInputElement>(null);
  const user = me.user!;
  // A chosen photo opens the crop dialog first (move and zoom it in a round frame).
  const [cropping, setCropping] = useState<File | null>(null);
  const upload = async (blob: Blob) => {
    const r = await fetch("/api/auth/me/avatar", { method: "PUT", headers: { "content-type": "image/jpeg" }, body: blob });
    if (!r.ok) throw new Error((await r.json().catch(() => ({})))?.error ?? "The picture couldn't be saved.");
    await reload();
    setCropping(null);
    toast("Picture saved");
  };
  return (
    <div className="row picture-row" data-testid="picture">
      <Avatar person={user} size={64} />
      <div className="row wrap">
        <button onClick={() => input.current?.click()}>{user.avatar ? "Change picture" : "Add a picture"}</button>
        {user.avatar && <button className="link small" onClick={() => act(async () => { await api.del("/api/auth/me/avatar"); await reload(); }, "Picture removed")}>Remove</button>}
      </div>
      <input ref={input} type="file" accept="image/*" hidden data-testid="picture-input" onChange={(e) => { const f = e.target.files?.[0]; if (f) setCropping(f); e.target.value = ""; }} />
      {cropping && <AvatarCrop file={cropping} onCancel={() => setCropping(null)} onSave={upload} />}
    </div>
  );
}

/* ---------- email (admin) ---------- */

interface SmtpView {
  smtp: { host: string; port: number; security: "tls" | "starttls" | "none"; user: string | null; hasPassword: boolean; from: string; publicUrl: string } | null;
  fromEnv: boolean;
}

function EmailCard() {
  const { act, toast } = useData();
  const { me, reload } = useMe();
  const [v, setV] = useState<SmtpView | null>(null);
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState(me.account?.email ?? "");
  const load = useCallback(() => { api.get<SmtpView>("/api/auth/smtp").then(setV).catch(() => {}); }, []);
  useEffect(load, [load]);
  const s = v?.smtp;
  const [f, setF] = useState({ host: "", port: "587", security: "starttls", user: "", pass: "", from: "", publicUrl: location.origin });
  useEffect(() => {
    if (s) setF({ host: s.host, port: String(s.port), security: s.security, user: s.user ?? "", pass: "", from: s.from, publicUrl: s.publicUrl });
  }, [v]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!v) return null;
  const field = (k: "host" | "port" | "user" | "pass" | "from" | "publicUrl", label: string, hint?: string, type = "text") => (
    <Field label={label} htmlFor={`smtp-${k}`} hint={hint}>
      <input id={`smtp-${k}`} type={type} inputMode={k === "port" ? "numeric" : undefined} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })}
        autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete={type === "password" ? "new-password" : "off"} />
    </Field>
  );
  return (
    <section className="card stack" data-testid="email-card">
      <div className="pref-row">
        <h2>Email</h2>
        <span className="small muted">{v.fromEnv ? "set by the server" : s ? "on" : "off"}</span>
      </div>
      <p className="muted small">Optional. With your own mail server (SMTP), Brewlab can email password-reset links and invites. Nothing else is ever sent.</p>
      {v.fromEnv ? <p className="hint">Set with SMTP_* environment variables on the server.</p> : !open ? (
        <div className="row wrap">
          <button onClick={() => setOpen(true)}>{s ? "Edit…" : "Set up…"}</button>
          {s && <button className="danger" onClick={() => act(async () => { setV(await api.del<SmtpView>("/api/auth/smtp")); await reload(); }, "Email turned off")}>Turn off</button>}
        </div>
      ) : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); act(async () => { setV(await api.put<SmtpView>("/api/auth/smtp", { ...f, port: Number(f.port) })); setOpen(false); await reload(); }, "Saved"); }}>
          {field("host", "Mail server", "Like smtp.fastmail.com, or your own relay.")}
          <div className="grid2">
            <div className="field">
              <label htmlFor="smtp-security">Security</label>
              <select id="smtp-security" value={f.security} onChange={(e) => setF({ ...f, security: e.target.value, port: e.target.value === "tls" ? "465" : f.port === "465" ? "587" : f.port })}>
                <option value="starttls">STARTTLS (usually 587)</option>
                <option value="tls">TLS (usually 465)</option>
                <option value="none">None (a relay on your network)</option>
              </select>
            </div>
            {field("port", "Port")}
          </div>
          {field("user", "Username", "Empty if the server doesn't need one.")}
          {field("pass", "Password", s?.hasPassword ? "Saved. Leave empty to keep it." : "An app password, if your provider has them.", "password")}
          {field("from", "Send from", "Like Brewlab <brewlab@example.com>.")}
          {field("publicUrl", "Brewlab's address", "As people open it; links in emails start with it.")}
          <div className="row wrap">
            <button className="primary" type="submit">Save</button>
            <button type="button" onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </form>
      )}
      {s && !open && (
        <div className="row wrap">
          <input type="email" aria-label="Send a test email to" placeholder="Send a test to…" value={to} onChange={(e) => setTo(e.target.value)} />
          <button onClick={() => act(async () => { const r = await api.post<{ message: string }>("/api/auth/smtp/test", { to }); toast(r.message); })} disabled={!to.trim()}>Send test</button>
        </div>
      )}
    </section>
  );
}
