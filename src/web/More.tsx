import { isBlade } from "../shared/blade";
import { BrewNextSettingsCard } from "./brew/BrewNext";
import { NotificationSettings } from "./Notifications";
import { GearCareSettingsCard, useCareDue } from "./brew/GearCare";
import { ItemsTransferCard } from "./ItemsTransfer";
import { CaffeineInfo } from "./CaffeineInfo";
import { httpUrl } from "../shared/url";
import { THEME_PRESETS, ACCENT_SWATCHES, DEFAULT_APPEARANCE, palette, type Appearance } from "../shared/theme";
import { BrewAdviceSettings } from "./brew/Advice";
import { FellowAccountCard } from "./brew/AidenProfile";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { api, type Gear } from "./api";
import { AIDEN_PROFILES } from "../shared/aiden";
import { Glyph, Switch, useTabRow, useTemp, copyText, useData, useDemo, fmtDate, fmtTime, NumInput, useVocab, usePref, applyTheme, type Theme, CardHead, Info, useInfo, fmtRating, ContactAssumedNote } from "./ui";
import { timeFactor, DEFAULT_TIME_NUDGE, type TimeNudge } from "../shared/brew";
import { METHODS, METHOD_LABELS, DEFAULT_DOSE_NUDGE, DEFAULT_ROAST_NUDGE, canGrind, doseGrindMove, roastGrindMove, fmtGrind, fmtGrindMove, rangeFor, safeRecommendedDial, dosePercentagePerDoubling, roastNudgePercentage, roastOffsetPercentage, roastShift, savedGrindPercentage, fmtGrindNumber, type GrindPercentages, type Method, type DoseNudge, type RoastNudge } from "../shared/grind";
import { PrefsForm } from "./Setup";
import { HouseholdSettings, AccountSettings } from "./Household";
import { useIsAdmin, useMe, signOut, Avatar, type Me } from "./Auth";
import { AiSettings } from "./AiProvider";
import { NAV_ICONS as I, Icon } from "./icons";

interface Health {
  llm: boolean;
  llmProvider: { provider: string; model: string | null; researchSupported: boolean; problem: string | null };
  ocr: boolean;
  counts: Record<string, number>;
  tz: string | null;
}
interface Backups { dir: string; keep: number; keepDefault: number; custom: boolean; photos: boolean; photoDir: string; backups: { name: string; bytes: number; createdAt: string }[] }

const standalone = () => window.matchMedia?.("(display-mode: standalone)").matches || (navigator as any).standalone === true;

/** Every main tab, in the bar's order, as More lists it when the bar has no room for it. */
const PAGES = [
  { id: "recipes", href: "#/brew/recipes", label: "Recipes", icon: I.cup },
  { id: "stash", href: "#/brew/stash", label: "Stash", icon: I.bag },
  { id: "log", href: "#/brew/log", label: "Brew Log", icon: I.log },
  { id: "gear", href: "#/brew/gear", label: "Gear", icon: I.gear },
  { id: "water", href: "#/brew/water", label: "Water", icon: I.drop },
  { id: "insights", href: "#/brew/insights", label: "Insights", icon: I.chart },
  { id: "discover", href: "#/discover/board", label: "Discover", icon: I.compass },
  { id: "guide", href: "#/brew/guide", label: "Grind guide & converter", icon: I.ruler },
  { id: "ratio", href: "#/brew/ratio", label: "Ratio calculator", icon: I.calc },
  { id: "settings", href: "#/more/settings", label: "Settings", icon: I.sliders },
] as const;

/**
 * More: the tabs the main bar has no room for (`inMore`, from App's MainNav, on every device), in the bar's order,
 * plus who's signed in.
 */
export function More({ inMore }: { inMore: string[] }) {
  const careDue = useCareDue();
  const { me } = useMe();
  const pages = PAGES.filter((x) => inMore.includes(x.id));
  return (
    <div className="stack">
      {me.signin && me.user && (
        <section className="card account-bar" data-testid="account-bar">
          <Avatar person={me.user} size={40} />
          <span className="grow">
            <span className="small muted">Signed in as</span>
            <strong>{me.user.name}</strong>
          </span>
          <button className="small-btn" onClick={signOut} data-testid="more-sign-out">Sign out</button>
        </section>
      )}
      {pages.length > 0 && (
        <section className="card" data-testid="more-pages">
          <ul className="link-list">
            {pages.map((x) => (
              <li key={x.id}><a href={x.href}><span className="link-text"><span className="link-ico"><Icon d={x.icon} /></span>{x.label}</span> <span className="muted">{x.id === "gear" && careDue > 0 ? "Care due " : ""}›</span></a></li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** The Settings tabs this person sees (Account only with sign-in on; Household for admins). */
export function settingsTabs(me: Me, demo: boolean) {
  const admin = me.user?.role === "admin";
  return [
    { id: "brewing", label: "Brewing" },
    { id: "discover", label: "AI & Discover" },
    ...(demo ? [] : [{ id: "notifications", label: "Notifications" }]),
    ...(me.signin && !demo ? [{ id: "you", label: "Account" }] : []),
    { id: "household", label: "Household" },
    { id: "data", label: "Data" },
    { id: "app", label: "App" },
  ];
}

/** The tab row above Settings (rendered by App, like Discover's). */
export function SettingsTabs({ active }: { active: string }) {
  const { me } = useMe();
  const tabs = settingsTabs(me, Boolean(useDemo()));
  const on = tabs.some((t) => t.id === active) ? active : "brewing";
  const nav = useTabRow(on);
  return (
    <nav className="tabs" aria-label="Settings sections" data-testid="settings-tabs" ref={nav}>
      {tabs.map((t) => (
        // Like Insights' tabs: switching replaces the history entry, so Back leaves Settings.
        <a key={t.id} href={`#/more/settings/${t.id}`} className={on === t.id ? "on" : ""} aria-current={on === t.id ? "page" : undefined}
          onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); location.replace(`#/more/settings/${t.id}`); }}>{t.label}</a>
      ))}
    </nav>
  );
}

/** Settings → Brewing is a short list; each group opens its own page (`#/more/settings/brewing-<id>`; owner's choice 2026-12-26). */
const BREWING_GROUPS = { units: "Units and defaults", adjust: "Grind and timing", timer: "Brew timer", advice: "Brew suggestions", stash: "Freshness and Stash", caffeine: "Caffeine", aiden: "Fellow Aiden", care: "Gear care" };
type BrewingGroup = keyof typeof BREWING_GROUPS;
export const brewingGroup = (arg: string): BrewingGroup | null => { const id = arg.replace(/^brewing-/, ""); return id !== arg && Object.hasOwn(BREWING_GROUPS, id) ? (id as BrewingGroup) : null; };
export const brewingGroupTitle = (arg: string) => { const g = brewingGroup(arg); return g && BREWING_GROUPS[g]; };

function BrewingGroups() {
  const { settings: s, gear } = useData();
  const temp = useTemp();
  const on = (x: boolean) => (x ? "on" : "off");
  const now: Record<BrewingGroup, string> = {
    units: `${s.currency} · ${s.waterUnit === "oz" ? "ounces" : "grams"} · °${temp.unit} · 1:${s.defaultRatio}`,
    adjust: `Dose ${on(s.doseNudge.enabled)} · roast ${on(s.roastNudge.enabled)} · timing ${on(s.timeNudge.enabled)}`,
    timer: `On target within ${s.targetMarginPct}% · ${s.pourStepG} g a tap`,
    advice: s.brewAdvice.enabled ? (s.brewAdvice.when === "always" ? "After every brew" : "When something's off") : "Off",
    stash: `When coffee is at its best · What should I brew? ${on(s.brewNext.enabled)}`,
    caffeine: s.dailyCaffeineLimitMg ? `${s.dailyCaffeineLimitMg} mg a day` : "No daily limit",
    aiden: `Your account · amounts in ${s.aidenWater.units === "cups" ? "cups" : "ml"}`,
    care: `Reminders ${on(s.gearCare.enabled)}`,
  };
  const ids = (Object.keys(BREWING_GROUPS) as BrewingGroup[]).filter((id) => id !== "aiden" || gear.some((g) => g.type === "brewer" && g.profiles === AIDEN_PROFILES));
  return (
    <section className="card" data-testid="settings-brewing">
      <ul className="link-list">
        {ids.map((id) => <li key={id}><a href={`#/more/settings/brewing-${id}`} data-testid={`settings-group-${id}`}>
          <span className="link-words"><span>{BREWING_GROUPS[id]}</span><span className="small muted">{now[id]}</span></span><span className="muted link-next"><Glyph name="next" size={16} /></span></a></li>)}
      </ul>
    </section>
  );
}

/** More → Settings: everything that isn't a tool, in tabs. */
/** Settings → AI & Discover: the assistant on/off and its web search (per person). */
/** How long the assistant's last conversation is kept on the device (days; 0 = only while it's open). */
const KEEP_CHOICES: [number, string][] = [[0, "Don't keep"], [1, "1 day"], [7, "7 days"], [30, "30 days"]];
function AssistantSettings() {
  const { act, settings, saveSettings } = useData();
  const [canSearch, setCanSearch] = useState<boolean | null>(null);
  useEffect(() => { api.get<{ researchSupported?: boolean }>("/api/ai").then((a) => setCanSearch(Boolean(a.researchSupported)), () => setCanSearch(null)); }, []);
  return <section className="card" data-testid="assistant-settings"><CardHead title="Brewlab assistant" info={<>A chat in the title bar for questions about your coffee and drafts you review before saving. Needs an AI provider (below); the button stays hidden until one is connected.</>}><Switch aria-label="Brewlab assistant" checked={settings.assistantEnabled} onChange={(v) => act(() => saveSettings({ assistantEnabled: v }))} /></CardHead>{settings.assistantEnabled && <><CardHead title="Web search" level={3} info={<>Lets the assistant search the web for what your records don't cover, like a coffee's details on the roaster's site, and list the pages it used. Needs a provider with web search (not OpenAI-compatible). Searches can make replies slower and cost more with your provider.{canSearch === false && settings.assistantWebSearch ? " Your current AI provider doesn't offer web search, so the assistant won't search." : ""}</>}><Switch aria-label="Assistant web search" checked={settings.assistantWebSearch} onChange={(v) => act(() => saveSettings({ assistantWebSearch: v }))} /></CardHead><CardHead title="Keep the conversation" level={3} info={<>Opening the assistant continues your last conversation; New conversation starts over. It's kept only on this device and cleared when you sign out.</>}><div className="seg wide" role="group" aria-label="Keep the assistant conversation">{KEEP_CHOICES.map(([v, label]) => <button key={v} className={settings.assistantKeepDays === v ? "on" : ""} aria-pressed={settings.assistantKeepDays === v} onClick={() => act(() => saveSettings({ assistantKeepDays: v }))}>{label}</button>)}</div></CardHead></>}</section>;
}

export function Settings({ tab = "" }: { tab?: string }) {
  const { act, settings, saveSettings, reloadSetup } = useData();
  const demo = useDemo();
  const { me } = useMe();
  const admin = useIsAdmin(); // household-wide settings are the admin's
  const tabs = settingsTabs(me, Boolean(demo));
  const group = brewingGroup(tab);
  const t = tabs.some((x) => x.id === tab) ? tab : "brewing";
  const [health, setHealth] = useState<Health | null>(null);
  const load = useCallback(() => {
    api.get<Health>("/api/health").then(setHealth).catch(() => {});
  }, []);
  useEffect(load, [load]);
  const ios = /iphone|ipad/i.test(navigator.userAgent);

  return (
    <div className="stack" data-testid="settings" data-tab={t}>
      {t === "brewing" && !group && <BrewingGroups />}
      {group === "units" && <section className="card" data-testid="settings-units"><h2 className="sr-only">Units and defaults</h2><PrefsForm /></section>}
      {group === "adjust" && <><DoseNudgeSettings /><RoastNudgeSettings /><TimeNudgeSettings /></>}
      {group === "timer" && <><TargetMarginSettings /><PourStepSettings /></>}
      {group === "advice" && <BrewAdviceSettings demo={Boolean(demo)} />}
      {group === "stash" && <><RestSettings /><FreshnessSettingsCard /><BrewNextSettingsCard /></>}
      {group === "caffeine" && <CaffeineLimitSettings />}
      {group === "aiden" && <FellowAccountCard />}
      {group === "care" && <><GearCareSettingsCard /><FilterLowSettings /></>}

      {t === "discover" && <>
      <section className="card" data-testid="settings-discover">
        <CardHead title="Discover" info={<>The weekly board of coffees to try. Off hides the Discover tab; nothing is deleted.</>}>
          <Switch aria-label="Show Discover" checked={settings.discoverEnabled} onChange={(v) => act(() => saveSettings({ discoverEnabled: v }))} />
        </CardHead>
      </section>
      {!demo && <AssistantSettings />}
      <section className="card" data-testid="ai-card">
        <CardHead title="AI provider" info={<>Optional. Reads bag photos, researches the weekly Discover board and, if you turn them on, makes brew improvement suggestions. Without it, Brewlab uses OCR, you add board candidates yourself, and suggestions use rules of thumb.</>} />
        {demo ? <p className="note small">Not available in the online demo — on your own install you add your provider's key here.</p>
          : <AiSettings admin={admin} signin={me.signin} />}
      </section>
      </>}

      {t === "notifications" && <NotificationSettings />}
      {t === "you" && <AccountSettings />}
      {t === "household" && <HouseholdSettings />}

      {t === "data" && <>
      {demo ? (
        <section className="card" data-testid="demo-data-card">
          <CardHead title="Backups" info={<>Your own install backs up nightly and keeps snapshots you can download. In the demo you can still export this copy's data:</>} />
          <a className="button block" href="/api/export" download>Export all data</a>
        </section>
      ) : admin ? (
        <>
          <BackupsCard />
          <MetricsCard />
        </>
      ) : (
        <>
          <section className="card stack" data-testid="my-export">
            <CardHead title="Your data" info={<>Download your recipes, brew log (with your ratings of brews made for you), bag ratings and notes, tastings, avoid list and settings as one JSON file.</>} />
            <a className="button block" href="/api/export/mine" download data-testid="export-mine">Download my data</a>
          </section>
          <section className="card" data-testid="backups-admin-only">
            <CardHead title="Backups" info={<>Brewlab backs up the whole household every night. Your household's admin looks after backups, the full export and metrics.</>} />
          </section>
        </>
      )}
      <ItemsTransferCard />
      {admin && (
        <section className="card" data-testid="settings-setup">
          <h2>Setup</h2>
          <button className="block" onClick={() => act(async () => { await api.post("/api/setup/restart"); await reloadSetup(); })}>
            Run setup again
          </button>
          <p className="muted small">Setup again only adds — your gear, recipes and data stay.</p>
        </section>
      )}
      </>}

      {t === "app" && <>
      <AppearanceSettings />
      {!standalone() && (
        <section className="card">
          <h2>Install the app</h2>
          {ios ? (
            <p className="small">In Safari, tap <strong>Share</strong> → <strong>Add to Home Screen</strong>. Brewlab then opens full-screen with its own icon.</p>
          ) : (
            <p className="small">In Chrome or Edge, use the install icon in the address bar (or menu → <strong>Install Brewlab</strong>). Installing needs the HTTPS address.</p>
          )}
        </section>
      )}
      <About />
      {health && (
        <section className="card" data-testid="status">
          <h2>Status</h2>
          <dl className="facts">
            <div><dt>AI provider</dt><dd>{health.llm ? `${health.llmProvider.provider} · ${health.llmProvider.model}` : "off"}</dd></div>
            <div><dt>Weekly research</dt><dd>{health.llmProvider.researchSupported ? "automatic" : "manual"}</dd></div>
            <div><dt>Photo OCR</dt><dd>{health.ocr ? "available" : "unavailable"}</dd></div>
            {health.tz && <div><dt>Time zone</dt><dd>{health.tz}</dd></div>}
          </dl>
          {health.llmProvider.problem && <div className="note">{health.llmProvider.problem}</div>}
          <p className="small muted">
            {[
              [health.counts.userRecipes + health.counts.starterRecipes, "recipe"], [health.counts.brews, "brew"], [health.counts.inventory, "bag"],
              [health.counts.editions, "board edition"], [health.counts.tastings, "tasting"], [health.counts.gear, "gear item"],
            ].map(([n, w]) => `${n} ${w}${n === 1 ? "" : "s"}`).join(" · ")}
          </p>
        </section>
      )}
      <ScreenInfo />
      </>}
    </div>
  );
}

/** Prometheus metrics for Grafana: an on/off switch, the address and a scrape config to copy. */
function MetricsCard() {
  const { settings, saveSettings, act } = useData();
  const { me } = useMe();
  const url = `${location.origin}/metrics`;
  // With sign-in on, Prometheus sends an admin's API token (Settings → Account → API tokens).
  const job = `scrape_configs:\n  - job_name: brewlab\n    scrape_interval: 60s${location.protocol === "https:" ? "\n    scheme: https" : ""}${me.signin ? "\n    authorization:\n      credentials_file: /etc/prometheus/brewlab.token   # or credentials: blt_…" : ""}\n    static_configs:\n      - targets: ["${location.host}"]`;
  return (
    <section className="card stack" data-testid="metrics-settings">
      <CardHead title="Prometheus metrics" info={<>For Grafana or any Prometheus scraper: brews and coffee used (in total, by recent days, and by brewer, grinder, recipe, method, water, coffee, roaster,
        origin, roast level and process), ratings, your stash bag by bag (coffee left, days off roast, rest window), spending, gear, Discover and backups.
        {me.signin ? " Only admins can read them." : " Sign-in is off, so anyone who can open Brewlab can read them."}</>}>
        <Switch aria-label="Prometheus metrics" checked={settings.metrics} onChange={(v) => act(() => saveSettings({ metrics: v }), v ? "Metrics on" : "Metrics off")} />
      </CardHead>
      {settings.metrics && (
        <>
          <p className="small">Address: <a href={url} target="_blank" rel="noreferrer" data-testid="metrics-url">{url}</a></p>
          {me.signin ? (
            <p className="small" data-testid="metrics-token">
              Sign-in is on, so Prometheus needs an API token. Make one under <a href="#/more/settings/you">Settings → Account → API tokens</a> (an
              admin's, and <strong>Never expires</strong> so scraping doesn't stop), then put it in <code>prometheus.yml</code> as below: in a file
              (<code>credentials_file</code>) or pasted in place (<code>credentials</code>).
            </p>
          ) : (
            <p className="muted small" data-testid="metrics-token">If you turn sign-in on, Prometheus will need an admin's API token in <code>prometheus.yml</code>; this card will show how.</p>
          )}
          <pre className="prompt" aria-label="Prometheus scrape config">{job}</pre>
        </>
      )}
    </section>
  );
}

interface AboutInfo {
  version: string;
  repo: string;
  links: { releases: string; bug: string; gear: string; contributing: string };
  update: { enabled: boolean; checkedAt: string | null; latest: string | null; url: string | null; error: string | null; newer: boolean };
}

/** The device line a bug report starts with (shown to the user on GitHub before anything is sent). */
function deviceSummary() {
  const i = measureScreen();
  return `${navigator.userAgent}\nViewport ${i.viewport} · ${i.mode} · ${i.layout} layout`;
}

/** Version, project links (release notes, bug report, gear request) and the optional update check. */
function About() {
  const { settings, saveSettings, act } = useData();
  const demo = useDemo();
  const admin = useIsAdmin();
  const [info, setInfo] = useState<AboutInfo | null>(null);
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    api.get<AboutInfo>("/api/about").then(setInfo).catch(() => {});
  }, [settings.updateCheck]);
  const checkNow = async () => {
    setChecking(true);
    await act(async () => setInfo(await api.post<AboutInfo>("/api/about/check")));
    setChecking(false);
  };
  const checks = useInfo("update checks", <>Asks GitHub for the latest release ({(info?.repo ?? "").replace("https://", "")}). Nothing about you or your coffee is sent, but GitHub sees your server's address. Off by default.</>);
  if (!info) return null;
  const u = info.update;
  const bugUrl = `${info.links.bug}&version=${encodeURIComponent(info.version)}&device=${encodeURIComponent(deviceSummary())}`;
  return (
    <section className="card stack" data-testid="about">
      <h2>About</h2>
      <p className="about-version">
        Brewlab <strong data-testid="app-version">{info.version}</strong>{" · "}
        <a href={info.links.releases} target="_blank" rel="noopener noreferrer">What's new</a>
      </p>
      {u.newer && (
        <div className="ok-note small" data-testid="update-available">
          <strong>Brewlab {u.latest} is out.</strong>{" "}
          {httpUrl(u.url) && <a href={httpUrl(u.url)!} target="_blank" rel="noopener noreferrer">Release notes</a>}
          <br />To update, run this on the server (your data stays):
          <code className="cmd">docker compose pull &amp;&amp; docker compose up -d</code>
          or, if you build from source:
          <code className="cmd">git pull &amp;&amp; docker compose up -d --build</code>
        </div>
      )}
      {!demo && admin && <>
      <div className="row label-info">
      <label className="toggle-row">
        <Switch checked={settings.updateCheck} data-testid="update-check"
          onChange={(on) => act(async () => {
              await saveSettings({ updateCheck: on });
              if (on) await checkNow();
            })} />
        <span>Check for updates once a day</span>
      </label>
      {checks.button}</div>
      {checks.panel}
      <div className="row wrap">
        <button disabled={checking} onClick={checkNow} data-testid="check-now">{checking ? "Checking…" : "Check now"}</button>
        <span className="small muted" data-testid="update-status" aria-live="polite">
          {u.checkedAt
            ? u.error ? `${u.error} (${fmtDate(u.checkedAt)})`
              : u.latest ? (u.newer ? `${u.latest} available` : `Up to date · checked ${fmtDate(u.checkedAt)}`)
              : `No releases published yet · checked ${fmtDate(u.checkedAt)}`
            : "Not checked yet"}
        </span>
      </div>
      </>}
      <ul className="link-list">
        <li><a href={bugUrl} target="_blank" rel="noopener noreferrer" data-testid="report-bug">Report a bug <span className="muted link-next"><Glyph name="next" size={16} /></span></a></li>
        <li><a href={info.links.gear} target="_blank" rel="noopener noreferrer" data-testid="request-gear">Ask for gear to be added <span className="muted link-next"><Glyph name="next" size={16} /></span></a></li>
        <li><a href={info.repo} target="_blank" rel="noopener noreferrer">Source code on GitHub <span className="muted link-next"><Glyph name="next" size={16} /></span></a></li>
      </ul>
      <p className="muted small">These open GitHub in your browser; a bug report starts with your Brewlab version and device, and nothing is sent until you submit it there. Have gear of your own with a cited grind chart? Use <strong>Suggest to the library</strong> in its gear editor.</p>
    </section>
  );
}

/** Live screen diagnostics — what this device actually reports (sizes, safe areas, mode). */
function measureScreen() {
  const probe = document.createElement("div");
  probe.style.cssText =
    "position:fixed;left:0;top:0;width:0;visibility:hidden;pointer-events:none;height:100dvh;" +
    "padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);";
  document.body.appendChild(probe);
  const cs = getComputedStyle(probe);
  const px = (v: string) => Math.round(parseFloat(v) || 0);
  const lvhProbe = document.createElement("div");
  lvhProbe.style.cssText = "position:fixed;left:0;top:0;width:0;visibility:hidden;pointer-events:none;height:100lvh;";
  document.body.appendChild(lvhProbe);
  const lvh = Math.round(lvhProbe.getBoundingClientRect().height);
  lvhProbe.remove();
  const out = {
    viewport: `${window.innerWidth}×${window.innerHeight}`,
    dvh: Math.round(probe.getBoundingClientRect().height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)),
    lvh,
    app: Math.round(document.querySelector(".shell")?.getBoundingClientRect().height ?? 0),
    visual: window.visualViewport ? `${Math.round(window.visualViewport.width)}×${Math.round(window.visualViewport.height)}` : "—",
    screen: `${screen.width}×${screen.height}`,
    dpr: window.devicePixelRatio,
    safe: `T ${px(cs.paddingTop)} · R ${px(cs.paddingRight)} · B ${px(cs.paddingBottom)} · L ${px(cs.paddingLeft)}`,
    orientation: window.matchMedia("(orientation: landscape)").matches ? "landscape" : "portrait",
    mode: window.matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone ? "home-screen app" : "browser",
    layout: document.documentElement.classList.contains("tabbar") ? "tab bar (touch)" : "top nav (desktop)",
  };
  probe.remove();
  return out;
}

export function ScreenInfo() {
  const [info, setInfo] = useState(measureScreen);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const on = () => setTimeout(() => setInfo(measureScreen()), 300);
    window.addEventListener("resize", on);
    window.visualViewport?.addEventListener("resize", on);
    return () => {
      window.removeEventListener("resize", on);
      window.visualViewport?.removeEventListener("resize", on);
    };
  }, []);
  const text = Object.entries(info).map(([k, v]) => `${k}: ${v}`).join("\n");
  return (
    <section className="card" data-testid="screen-info">
      <h2>Screen</h2>
      <dl className="facts">
        <div><dt>Viewport</dt><dd>{info.viewport}</dd></div>
        <div><dt>100dvh / 100lvh</dt><dd>{info.dvh} / {info.lvh}</dd></div>
        <div><dt>App height</dt><dd>{info.app}</dd></div>
        <div><dt>Visual viewport</dt><dd>{info.visual}</dd></div>
        <div><dt>Screen</dt><dd>{info.screen} @{info.dpr}x</dd></div>
        <div><dt>Safe area</dt><dd>{info.safe}</dd></div>
        <div><dt>Orientation</dt><dd>{info.orientation}</dd></div>
        <div><dt>Mode</dt><dd>{info.mode}</dd></div>
        <div><dt>Layout</dt><dd>{info.layout}</dd></div>
      </dl>
      <div className="row wrap">
        <button onClick={() => setInfo(measureScreen())}>Refresh</button>
        <button onClick={async () => {
          if (await copyText(text)) { setCopied(true); setTimeout(() => setCopied(false), 1500); }
        }}>{copied ? "Copied" : "Copy"}</button>
      </div>
      <p className="hint">If the tab bar ever floats above the bottom, tap Refresh, then Copy and send these numbers.</p>
    </section>
  );
}

/** Brew setup's "grind for a different dose" adjustment: on/off, how much, which methods. */
/** How long each roast level rests, and when its peak window ends (days off roast). */
/** Dark or light (this device), and colours (yours: a preset for the surfaces, and an accent). */
function AppearanceSettings() {
  const [theme, setTheme] = usePref<Theme>("theme", "dark");
  const { settings, saveSettings, act } = useData();
  const a = settings.appearance ?? DEFAULT_APPEARANCE;
  const set = (patch: Partial<Appearance>) => act(() => saveSettings({ appearance: { ...a, ...patch } }));
  const mode = theme === "light" ? "light" : "dark";
  const shown = palette(a, mode);
  const custom = a.accent != null && !ACCENT_SWATCHES.some((s) => s.hex === a.accent);
  return (
    <section className="card" data-testid="settings-appearance">
      <div className="pref-row">
        <h2>Appearance</h2>
        <div className="seg big" role="group" aria-label="Theme">
          {(["dark", "light"] as const).map((t) => (
            <button key={t} className={theme === t ? "on" : ""} aria-pressed={theme === t}
              onClick={() => { setTheme(t); applyTheme(t); }}>{t === "dark" ? "Dark" : "Light"}</button>
          ))}
        </div>
      </div>
      <p className="muted small">Dark or light is for this device; the colours below are yours on every device.</p>
      <h3>Colours</h3>
      <div className="theme-presets" role="group" aria-label="Colours">
        {THEME_PRESETS.map((p) => {
          const pal = palette({ ...a, preset: p.id }, mode);
          return (
            <button key={p.id} type="button" className={`theme-preset${a.preset === p.id ? " on" : ""}`} aria-pressed={a.preset === p.id} onClick={() => set({ preset: p.id })}>
              <span className="theme-swatch" aria-hidden="true" style={{ background: pal.bg }}>
                <span style={{ background: pal.surface }}><i style={{ background: pal.accent }} /></span>
              </span>
              {p.label}
            </button>
          );
        })}
      </div>
      <h3>Accent</h3>
      <div className="accent-swatches" role="group" aria-label="Accent colour">
        {ACCENT_SWATCHES.map((s) => {
          const on = a.accent === s.hex;
          return (
            <button key={s.label} type="button" className={`accent-swatch${on ? " on" : ""}`} aria-pressed={on} aria-label={s.label} title={s.label}
              style={{ background: palette({ ...a, accent: s.hex }, mode).accent }} onClick={() => set({ accent: s.hex })} />
          );
        })}
        <label className={`accent-swatch custom${custom ? " on" : ""}`} title="Your own colour" style={custom ? { background: shown.accent } : undefined}>
          <span className="sr-only">Your own accent colour</span>
          <input type="color" value={a.accent ?? "#8a5530"} onChange={(e) => set({ accent: e.target.value })} />
        </label>
      </div>
      {shown.adjusted && <p className="muted small" data-testid="accent-adjusted">Made a little {mode === "light" ? "darker" : "lighter"} here so text and marks stay readable.</p>}
      {(a.preset !== DEFAULT_APPEARANCE.preset || a.accent !== DEFAULT_APPEARANCE.accent) && (
        <button type="button" className="link" onClick={() => set({ ...DEFAULT_APPEARANCE })}>Back to Brewlab's colours</button>
      )}
    </section>
  );
}

/** The coffee page's freshness extras: the open-bag rule of thumb and stretching a bag's window from your ratings. */
function FreshnessSettingsCard() {
  const { settings, saveSettings, act } = useData();
  const f = settings.freshness;
  const [days, setDays] = useState<number | null>(f.openDays);
  useEffect(() => setDays(settings.freshness.openDays), [settings.freshness.openDays]);
  const save = (patch: Partial<typeof f>) => act(() => saveSettings({ freshness: { ...settings.freshness, ...patch } }));
  return (
    <section className="card stack" data-testid="freshness-settings">
      <CardHead title="Open bags and your ratings" info={<>A coffee's page shows how long its bag has been open (frozen time left out) against a rule of thumb: finish within this many days of opening. Leave it empty for no rule. It can also widen a bag's peak window (off to start with) to include the days of its brews you rated well: through the day of a good cup past the window, or from the day of one before it, never further, and it says when it does. A window you set on the bag itself is left as it is.</>} />
      <div className="pref-row">
        <label htmlFor="fr-open">Finish an open bag within</label>
        <span className="row">
          <NumInput id="fr-open" className="short" value={days} min={1} max={365} decimals={0} placeholder="—"
            onChange={(n) => { setDays(n); if (n == null || (n >= 1 && n <= 365)) void save({ openDays: n }); }} />
          <span className="muted">days</span>
        </span>
      </div>
      <div className="pref-row">
        <span>Widen the window from your ratings</span>
        <Switch aria-label="Widen the window from your ratings" checked={f.fromRatings} onChange={(v) => save({ fromRatings: v })} />
      </div>
      {f.fromRatings && (
        <div className="pref-row">
          <label htmlFor="fr-good">Rated well from</label>
          <select id="fr-good" value={f.goodRating} onChange={(e) => save({ goodRating: Number(e.target.value) })}>
            {[3, 3.5, 4, 4.5, 5].map((r) => <option key={r} value={r}>{fmtRating(r)}★</option>)}
          </select>
        </div>
      )}
    </section>
  );
}

function RestSettings() {
  const { settings, saveSettings, act } = useData();
  const vocab = useVocab();
  const [draft, setDraft] = useState<Record<string, { rest: number | null; peakEnd: number | null }>>({});
  const value = (id: string, k: "rest" | "peakEnd") => {
    const lv = vocab.roastLevels.find((l) => l.id === id)!;
    return draft[id]?.[k] !== undefined ? draft[id][k] : settings.restWindows[id]?.[k] ?? lv[k];
  };
  const edit = (id: string, k: "rest" | "peakEnd", n: number | null) => setDraft((d) => ({ ...d, [id]: { rest: value(id, "rest"), peakEnd: value(id, "peakEnd"), [k]: n } }));
  const bad = vocab.roastLevels.filter((l) => { const r = value(l.id, "rest"), p = value(l.id, "peakEnd"); return r == null || p == null || r >= p; });
  const save = () => {
    const next = { ...settings.restWindows };
    for (const l of vocab.roastLevels) {
      const w = { rest: value(l.id, "rest")!, peakEnd: value(l.id, "peakEnd")! };
      if (w.rest === l.rest && w.peakEnd === l.peakEnd) delete next[l.id]; // same as the default: keep following it
      else next[l.id] = w;
    }
    act(async () => { await saveSettings({ restWindows: next }); setDraft({}); }, "Saved");
  };
  const custom = Object.keys(settings.restWindows).length > 0;
  return (
    <section className="card stack" data-testid="rest-settings">
      <CardHead title="Rest and peak window" info={<>Days off roast, by roast level: beans rest until the first day, then stay at their best until the second. The Stash's freshness notes use these. The starting values are common rules of thumb; lighter roasts usually want longer.</>} />
      <table className="rest-table">
        <thead><tr><th>Roast</th><th>Best from day</th><th>Best until day</th></tr></thead>
        <tbody>
          {vocab.roastLevels.map((l) => (
            <tr key={l.id}>
              <td>{l.label}</td>
              <td><NumInput className="short" aria-label={`${l.label}: best from day`} value={value(l.id, "rest")} onChange={(n) => edit(l.id, "rest", n)} min={0} max={365} decimals={0} /></td>
              <td><NumInput className="short" aria-label={`${l.label}: best until day`} value={value(l.id, "peakEnd")} onChange={(n) => edit(l.id, "peakEnd", n)} min={1} max={730} decimals={0} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      {bad.length > 0 && <div className="note" role="status">{bad.map((l) => l.label).join(", ")}: the best-until day has to come after the best-from day.</div>}
      <div className="row wrap">
        {Object.keys(draft).length > 0 && <button className="primary" disabled={bad.length > 0} onClick={save}>Save</button>}
        {Object.keys(draft).length > 0 && <button onClick={() => setDraft({})}>Cancel</button>}
        {custom && !Object.keys(draft).length && <button className="link" onClick={() => act(() => saveSettings({ restWindows: {} }), "Back to the starting values")}>Back to the starting values</button>}
      </div>
    </section>
  );
}

function BackupsCard() {
  const { act, reloadSetup } = useData();
  const [b, setB] = useState<Backups | null>(null);
  const [busy, setBusy] = useState(false);
  const [keep, setKeep] = useState<number | null>(null);
  const load = useCallback(() => api.get<Backups>("/api/backups").then((x) => { setB(x); setKeep(x.keep); }).catch(() => {}), []);
  useEffect(() => { load(); }, [load]);
  const [withPhotos, setWithPhotos] = useState(false);
  const [exporting, setExporting] = useState(false);
  const exportWithPhotos = async () => {
    setExporting(true);
    await act(async () => {
      const response = await fetch("/api/export?photos=1");
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error || "Couldn't export the photos.");
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = response.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "brewlab-export-with-photos.json";
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    });
    setExporting(false);
  };
  const backupNow = async () => {
    setBusy(true);
    await act(async () => { await api.post("/api/backups"); await load(); }, "Backup created");
    setBusy(false);
  };
  const remove = (name: string) => {
    if (!confirm(`Delete the backup ${name}? This can't be undone.`)) return;
    act(async () => { await api.del(`/api/backups/${encodeURIComponent(name)}`); await load(); }, "Backup deleted");
  };
  // null = back to the default (BACKUP_KEEP)
  const saveKeep = (n: number | null) => {
    if (!b) return;
    const next = n ?? b.keepDefault;
    const lose = Math.max(0, b.backups.length - next);
    if (lose && !confirm(`Keeping ${next} deletes the ${lose} oldest backup${lose === 1 ? "" : "s"} now. Continue?`)) return;
    act(async () => { await api.put("/api/backups/retention", { keep: n }); await load(); await reloadSetup(); }, "Saved");
  };
  const changed = b != null && keep != null && keep !== b.keep;
  return (
    <section className="card" data-testid="backups">
      <CardHead title="Backups" info={<>A snapshot of the database is saved every night at 3 a.m. Photos are kept only with “Keep a copy of photos” below, or in an export with photos.</>} />
      <div className="row wrap">
        <button className="primary" disabled={busy} onClick={backupNow}>{busy ? "Backing up…" : "Back up now"}</button>
        {withPhotos
          ? <button onClick={exportWithPhotos} disabled={exporting}>{exporting ? "Preparing export…" : "Export all data (JSON)"}</button>
          : <a className="button" href="/api/export" download>Export all data (JSON)</a>}
        <label className="row small"><input type="checkbox" checked={withPhotos} onChange={(e) => setWithPhotos(e.target.checked)} /> Include bag and brew photos</label>
      </div>
      <p className="muted small">Snapshots and standard JSON exports only contain records. Copy the whole data volume to keep photos when they are too large for a JSON export.</p>
      {b && (
        <label className="toggle-row small" data-testid="backup-photos">
          <Switch checked={b.photos} onChange={(on) => { setB({ ...b, photos: on }); // shown at once; load() puts back what the server has if saving fails
            return act(async () => { try { await api.put("/api/backups/photos", { photos: on }); } finally { await load(); } await reloadSetup(); }, on ? "Photos copied; kept up to date with each backup" : "Saved");
          }} />
          Keep a copy of photos with the backups
        </label>
      )}
      {b?.photos && <p className="muted small">Each backup copies new and changed photos to {b.photoDir} (only what changed, not all of them each night). A deleted photo stays there as long as the oldest backup you keep is older than it. To restore, put a snapshot back and copy that folder into the uploads folder. This setting belongs to this install: a JSON export doesn't carry it.</p>}
      {b && (
        <div className="pref-row" data-testid="backup-keep">
          <label htmlFor="backup-keep">Keep the newest</label>
          <div className="row">
            <NumInput id="backup-keep" className="short" value={keep} onChange={setKeep} min={1} max={365} decimals={0} aria-label="Backups to keep" />
            <span className="small">backups</span>
            {changed && keep! >= 1 && keep! <= 365 && <button onClick={() => saveKeep(Math.round(keep!))}>Save</button>}
          </div>
        </div>
      )}
      {b?.custom && (
        <p className="small muted">
          {b.custom ? <> Default is {b.keepDefault}. <button className="link" onClick={() => saveKeep(null)}>Use the default</button></> : null}
        </p>
      )}
      {b && b.backups.length > 0 ? (
        <ul className="plain small" data-testid="backup-list">
          {b.backups.map((x) => (
            <li key={x.name} className="backup-row">
              <span>
                <a href={`/api/backups/${encodeURIComponent(x.name)}`} download>{x.name}</a>{" "}
                <span className="muted">· {fmtDate(x.createdAt)} · {Math.round(x.bytes / 1024)} KB</span>
              </span>
              <button className="link danger" aria-label={`Delete ${x.name}`} onClick={() => remove(x.name)}>Delete</button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="small muted">No backups yet.</p>
      )}
    </section>
  );
}

function updateGrindPercentages(percentages: GrindPercentages | undefined, id: string, method: Method, percent: number | null): GrindPercentages {
  const next = { ...percentages };
  const methods = { ...next[id] };
  if (percent == null) delete methods[method];
  else methods[method] = percent;
  if (Object.keys(methods).length) next[id] = methods;
  else delete next[id];
  return next;
}

function GrindPercentageFields({ label, percentages, automatic, save, children }: {
  label: string;
  percentages?: GrindPercentages;
  automatic: (grinder: Gear, method: Method) => number | null;
  save: (grinder: Gear, method: Method, percent: number | null) => void;
  children: (example: { grinder: Gear; method: Method; amount: number | null }) => ReactNode;
}) {
  const { gear } = useData();
  const grinders = gear.filter((g) => g.type === "grinder" && !isBlade(g));
  const [id, setId] = useState("");
  const [method, setMethod] = useState<Method>("pourover");
  const grinder = grinders.find((g) => g.id === id) ?? grinders[0];
  if (!grinder) return <p className="muted small">Add a grinder with a dial in Gear to set its percentage.</p>;
  const entered = savedGrindPercentage(percentages, grinder.id, method);
  const auto = automatic(grinder, method);
  return (
    <>
      <div className="row wrap">
        <select aria-label={`${label}: grinder`} value={grinder.id} onChange={(e) => setId(e.target.value)}>
          {grinders.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
        <select aria-label={`${label}: method`} value={method} onChange={(e) => setMethod(e.target.value as Method)}>
          {METHODS.map((m) => <option key={m} value={m}>{METHOD_LABELS[m]}</option>)}
        </select>
      </div>
      {canGrind(grinder, method) ? <>
        <GrindPercentageInput key={JSON.stringify([grinder.id, method, entered])} label={label} value={entered ?? null}
          automatic={auto} save={(percent) => save(grinder, method, percent)} />
        {children({ grinder, method, amount: entered ?? auto })}
        <ContactAssumedNote grinder={grinder} />
      </> : <p className="muted small">This grinder can't grind for {METHOD_LABELS[method]}.</p>}
    </>
  );
}

function GrindPercentageInput({ label, value, automatic, save }: {
  label: string; value: number | null; automatic: number | null; save: (percent: number | null) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState(value);
  const valid = draft != null && draft >= -100 && draft <= 100;
  return <form className="grind-percent" onSubmit={(event) => {
    event.preventDefault();
    if (valid && draft !== value) save(draft);
  }}>
    <div className="pref-row">
      <label htmlFor={id}>{label}</label>
      <span className="row">
        <NumInput id={id} className="short" value={draft} min={-100} max={100} decimals={2}
          placeholder={automatic == null ? "—" : fmtGrindNumber(automatic)} onChange={setDraft} />
        <span className="muted">%</span>
        {draft != null && draft !== value && <button type="submit" disabled={!valid}>Save</button>}
      </span>
    </div>
    <p className="muted small">Of the grind setting{value == null && ", worked out automatically"}{draft != null && draft < 0 && "; negative turns the direction around"}.
      {value != null && <> <button type="button" className="link" onClick={() => save(null)}>Use automatic</button></>}</p>
  </form>;
}

const grindPercentLabel = (percent: number) =>
  percent ? `${fmtGrindNumber(Math.abs(percent))}% ${percent > 0 ? "coarser" : "finer"}` : "—";

/** A typical setting for the worked examples: the middle of the grinder's range for the method, on its dial. */
function exampleSetting(g: Gear, m: Method): number | null {
  const r = rangeFor(g, m);
  return r ? safeRecommendedDial(g, (r.low + r.high) / 2) : null;
}

/** Brew setup's "grind for the roast" adjustment. */
function RoastNudgeSettings() {
  const { settings, saveSettings, reloadSetup, act } = useData();
  const vocab = useVocab();
  // Shown at once and saved in order, like the dose card.
  const [cfg, setCfg] = useState<RoastNudge>(settings.roastNudge);
  const latest = useRef(cfg);
  const pending = useRef(0);
  const saved = JSON.stringify(settings.roastNudge);
  useEffect(() => {
    if (pending.current) return;
    latest.current = settings.roastNudge;
    setCfg(settings.roastNudge);
  }, [saved]); // eslint-disable-line react-hooks/exhaustive-deps
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const save = (patch: Partial<RoastNudge>) => {
    const next = { ...latest.current, ...patch };
    latest.current = next;
    setCfg(next);
    pending.current++;
    queue.current = queue.current.then(async () => {
      const ok = await act(() => saveSettings({ roastNudge: next }));
      pending.current--;
      if (!ok && !pending.current) await act(async () => {
        const current = await reloadSetup();
        if (!pending.current) { latest.current = current.settings.roastNudge; setCfg(current.settings.roastNudge); }
      });
    });
  };
  const setShift = (id: string, n: number) => {
    const lv = vocab.roastLevels.find((l) => l.id === id);
    const shifts = { ...latest.current.shifts };
    if (lv && (lv.grindShift ?? 0) === n) delete shifts[id]; // same as the starting value: keep following it
    else shifts[id] = n;
    save({ shifts });
  };
  const base = vocab.roastLevels.find((l) => l.id === cfg.baseline) ?? null;
  const word = (n: number) => {
    const percent = roastOffsetPercentage(n);
    return percent === 0 ? "0%" : `${percent < 0 ? "−" : "+"}${fmtGrindNumber(Math.abs(percent))}%`;
  };
  const STEPS = Array.from({ length: 61 }, (_, i) => i - 30);
  const custom = Object.keys(cfg.percentages ?? {}).length > 0 || Object.keys(cfg.shifts).length > 0 || cfg.baseline !== DEFAULT_ROAST_NUDGE.baseline
    || [...cfg.methods].sort().join() !== [...DEFAULT_ROAST_NUDGE.methods].sort().join();
  return (
    <section className="card stack" data-testid="roast-nudge-settings">
      <CardHead title="Grind for the roast" info={<><p>When the bag you pick in Brew setup is a different roast from the one the recipe was written for, the grind moves: finer for lighter roasts, coarser for darker ones. Lighter roasts often benefit from more extraction effort; darker roasts tend to extract more readily. You can always type your own number.</p><p>These offsets are estimates, not universal measurements. Processing, density, fines and brewer geometry also affect the best grind; adjust them for your coffee and grinder.</p><p>Set a recipe's own roast in its editor ("Written for a roast"). Bags whose roast isn't one of these levels aren't adjusted.</p></>} sub="A rule of thumb, not a measurement." />
      <div className="pref-row">
        <span>Adjust the grind</span>
        <Switch aria-label="Adjust the grind for the roast" checked={cfg.enabled} onChange={(v) => save({ enabled: v })} />
      </div>
      {cfg.enabled && (
        <>
          <GrindPercentageFields
            label="Per roast level"
            percentages={cfg.percentages}
            automatic={(g, method) => {
              const darker = base ? vocab.roastLevels[vocab.roastLevels.indexOf(base) + 1] : null;
              const adjacent = darker ?? (base ? vocab.roastLevels[vocab.roastLevels.indexOf(base) - 1] : null);
              return adjacent ? Math.abs(roastNudgePercentage(g, method, adjacent, base, vocab.roastLevels, { ...cfg, methods: [method] })?.percent ?? 0) : null;
            }}
            save={(g, method, percent) => save({ percentages: updateGrindPercentages(latest.current.percentages, g.id, method, percent) })}
          >
            {({ grinder, method }) => {
              if (!base || !cfg.methods.includes(method)) return null;
              const at = exampleSetting(grinder, method);
              return (
                <table className="rest-table roast-table" data-testid="roast-nudge-table">
                  <caption className="muted small">Recipe for {base.label.toLowerCase()}{at != null && `, at ${fmtGrind(at, grinder)}`}</caption>
                  <thead><tr><th>Bag roast</th><th>Grind movement</th>{at != null && <th>On {grinder.name}</th>}</tr></thead>
                  <tbody>
                    {vocab.roastLevels.map((level) => <tr key={level.id}>
                      <td>{level.label}</td>
                      <td>{grindPercentLabel(roastNudgePercentage(grinder, method, level, base, vocab.roastLevels, cfg)?.percent ?? 0)}</td>
                      {at != null && <td>{fmtGrindMove(roastGrindMove(grinder, method, at, level, base, vocab.roastLevels, cfg)?.move ?? 0, grinder) || "—"}</td>}
                    </tr>)}
                  </tbody>
                </table>
              );
            }}
          </GrindPercentageFields>
          <details>
            <summary>Automatic roast offsets</summary>
            <table className="rest-table">
              <thead><tr><th>Roast</th><th>Base offset</th></tr></thead>
              <tbody>{vocab.roastLevels.map((level) => {
                const v = roastShift(level, cfg);
                return <tr key={level.id}><td>{level.label}</td><td>
                  <select aria-label={`${level.label}: grind`} value={String(v)} onChange={(e) => setShift(level.id, Number(e.target.value))}>
                    {!STEPS.includes(v) && <option value={String(v)}>{word(v)}</option>}
                    {STEPS.map((n) => <option key={n} value={String(n)}>{word(n)}</option>)}
                  </select>
                </td></tr>;
              })}</tbody>
            </table>
          </details>
          <div className="pref-row">
            <label htmlFor="rn-baseline">Recipes without a roast are for</label>
            <select id="rn-baseline" value={cfg.baseline} onChange={(e) => save({ baseline: e.target.value })}>
              {vocab.roastLevels.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
            </select>
          </div>
          <fieldset className="checks">
            <legend>Applies to</legend>
            {METHODS.map((m) => (
              <label key={m} className="check">
                <input type="checkbox" checked={cfg.methods.includes(m)}
                  onChange={(e) => save({ methods: e.target.checked ? METHODS.filter((x) => x === m || latest.current.methods.includes(x)) : latest.current.methods.filter((x) => x !== m) })} />
                {METHOD_LABELS[m]}
              </label>
            ))}
          </fieldset>
          {custom && (
            <button className="link" onClick={() => save({ percentages: {}, shifts: {}, baseline: DEFAULT_ROAST_NUDGE.baseline, methods: [...DEFAULT_ROAST_NUDGE.methods] })}>
              Back to the starting values
            </button>
          )}
        </>
      )}
    </section>
  );
}

/** The brew timer's − / + on a step's weight (recording an over- or under-pour): grams per tap. */
function PourStepSettings() {
  const { settings, saveSettings, act } = useData();
  const [v, setV] = useState<number | null>(settings.pourStepG);
  useEffect(() => setV(settings.pourStepG), [settings.pourStepG]);
  return (
    <section className="card stack" data-testid="pour-step-settings">
      <CardHead title="Adjusting a pour" info={<>While the timer runs, − and + either side of a step's weight record what you actually poured, if you went over or under. The next steps keep their targets, and the log gets the water you really used.</>} />
      <div className="pref-row">
        <label htmlFor="pour-step">Each tap of − / +</label>
        <span className="row">
          <NumInput id="pour-step" className="short" value={v} min={0.1} max={50} decimals={1}
            onChange={(n) => { setV(n); if (n != null && n >= 0.1 && n <= 50 && n !== settings.pourStepG) void act(() => saveSettings({ pourStepG: n })); }} />
          <span className="muted">g</span>
        </span>
      </div>
    </section>
  );
}

/** Coffee filters you count (Gear → Filters): when they're running low. */
function FilterLowSettings() {
  const { settings, saveSettings, act } = useData();
  const [v, setV] = useState<number | null>(settings.filterLow);
  useEffect(() => setV(settings.filterLow), [settings.filterLow]);
  return (
    <section className="card stack" data-testid="filter-low-settings">
      <CardHead title="Coffee filters" info="For filters you count (Count what's left in a filter's editor). Its card and Brew setup say when you're running low." />
      <div className="pref-row">
        <label htmlFor="filter-low">Running low at</label>
        <span className="row">
          <NumInput id="filter-low" className="short" value={v} min={0} max={1000} decimals={0}
            onChange={(n) => { setV(n); if (n != null && n >= 0 && n <= 1000 && n !== settings.filterLow) void act(() => saveSettings({ filterLow: n })); }} />
          <span className="muted">left</span>
        </span>
      </div>
    </section>
  );
}

function CaffeineLimitSettings() {
  const { settings, saveSettings, act } = useData();
  const [value, setValue] = useState<number | null>(settings.dailyCaffeineLimitMg);
  const [large, setLarge] = useState<number | null>(settings.largeBrewG);
  useEffect(() => setLarge(settings.largeBrewG), [settings.largeBrewG]);
  useEffect(() => setValue(settings.dailyCaffeineLimitMg), [settings.dailyCaffeineLimitMg]);
  return (
    <section className="card stack" data-testid="caffeine-limit-settings">
      <CardHead title="Daily caffeine limit" titleAction={<CaffeineInfo forLimit />} />
      <div className="pref-row">
        <label htmlFor="caffeine-limit">Daily limit</label>
        <span className="row">
          <NumInput id="caffeine-limit" className="short" min={1} decimals={0} value={value} onChange={(n) => {
            setValue(n);
            if (n != null && Number.isSafeInteger(n) && n > 0 && n !== settings.dailyCaffeineLimitMg) void act(() => saveSettings({ dailyCaffeineLimitMg: n }));
          }} />
          <span className="muted">mg</span>
        </span>
      </div>
      <div className="pref-row">
        <label htmlFor="large-brew">Large brews, from</label>
        <span className="row">
          <NumInput id="large-brew" className="short" min={1} max={5000} decimals={0} value={large} onChange={(n) => {
            setLarge(n);
            if (n !== settings.largeBrewG && (n == null || (n >= 1 && n <= 5000))) void act(() => saveSettings({ largeBrewG: n }));
          }} />
          <span className="muted">g</span>
        </span>
      </div>
      <p className="hint">Saving a brew with this much water asks how much of it you drank, so a whole pot doesn't all count as your caffeine. A brew for more than one person always asks. Leave this empty to never be asked.</p>
    </section>
  );
}

/** How far from a recipe's target time a brew still counts as on target (the timer, the log, For next time). */
function TargetMarginSettings() {
  const { settings, saveSettings, act } = useData();
  const [v, setV] = useState<number | null>(settings.targetMarginPct);
  useEffect(() => setV(settings.targetMarginPct), [settings.targetMarginPct]);
  return (
    <section className="card stack" data-testid="target-margin-settings">
      <CardHead title="Target time" info={<>A recipe can have a target time: when the brew should finish. A brew within this share of it, either side, counts as on target: at 10%, 3 seconds on a 0:30 shot and 20 seconds on a 3:15 pour-over. Further off, the log says how far (8 s over), and For next time takes it as the water running through too fast or too slow.</>} />
      <div className="pref-row">
        <label htmlFor="target-margin">On target within</label>
        <span className="row">
          <NumInput id="target-margin" className="short" value={v} min={0} max={50} decimals={1}
            onChange={(n) => { setV(n); if (n != null && n >= 0 && n <= 50 && n !== settings.targetMarginPct) void act(() => saveSettings({ targetMarginPct: n })); }} />
          <span className="muted">%</span>
        </span>
      </div>
    </section>
  );
}

function TimeNudgeSettings() {
  const { settings, saveSettings, reloadSetup, act } = useData();
  const [cfg, setCfg] = useState<TimeNudge>(settings.timeNudge);
  const latest = useRef(cfg);
  const pending = useRef(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const saved = JSON.stringify(settings.timeNudge);
  useEffect(() => {
    if (pending.current) return;
    latest.current = settings.timeNudge;
    setCfg(settings.timeNudge);
  }, [saved]); // eslint-disable-line react-hooks/exhaustive-deps
  // Shown at once and saved in order, so quick edits never undo each other; a failed save shows what's stored again.
  const save = (patch: Partial<TimeNudge>) => {
    const next = { ...latest.current, ...patch };
    latest.current = next;
    setCfg(next);
    pending.current++;
    queue.current = queue.current.then(async () => {
      const ok = await act(() => saveSettings({ timeNudge: next }));
      pending.current--;
      if (!ok && !pending.current) await act(async () => {
        const current = await reloadSetup();
        if (!pending.current) { latest.current = current.settings.timeNudge; setCfg(current.settings.timeNudge); }
      });
    });
  };
  const FACTORS: [number, string][] = [[0.5, "½×"], [1.5, "1½×"], [2, "2×"], [3, "3×"]];
  return (
    <section className="card stack" data-testid="time-nudge-settings">
      <CardHead title="Timing for a different dose" info={<>A bigger dose takes longer to pour and drain. When you brew more or less coffee than the recipe, Brew setup can stretch or shorten the step times. Brew setup also has the field, so you can change it for one brew.</>} />
      <div className="pref-row">
        <span>Adjust the timing</span>
        <Switch aria-label="Adjust the timing for the dose" checked={cfg.enabled} onChange={(v) => save({ enabled: v })} />
      </div>
      {cfg.enabled && (
        <>
          <div className="pref-row">
            <label htmlFor="tn-percent">Per doubling of the dose</label>
            <span className="row">
              <NumInput id="tn-percent" className="short" value={cfg.percent} min={0} max={100} decimals={1}
                onChange={(n) => { if (n != null && n >= 0 && n <= 100) save({ percent: n }); }} />
              <span className="muted">% longer</span>
            </span>
          </div>
          <table className="guide" data-testid="time-nudge-table">
            <thead><tr><th>Dose vs recipe</th><th>Step times</th><th>A 3:00 brew</th></tr></thead>
            <tbody>
              {FACTORS.map(([f, l]) => {
                const k = timeFactor(1, f, cfg.percent);
                return <tr key={f}><td>{l}</td><td>{k >= 1 ? "+" : "−"}{Math.round(Math.abs(k - 1) * 100)}%</td><td>{fmtTime(Math.round(180 * k))}</td></tr>;
              })}
            </tbody>
          </table>
          {cfg.percent !== DEFAULT_TIME_NUDGE.percent && <button className="link" onClick={() => save({ percent: DEFAULT_TIME_NUDGE.percent })}>Back to the default ({DEFAULT_TIME_NUDGE.percent}%)</button>}
        </>
      )}
    </section>
  );
}

function DoseNudgeSettings() {
  const { settings, saveSettings, reloadSetup, act } = useData();
  // Shown at once and saved in order, so quick edits (typing, ticking boxes) never undo each other.
  const [cfg, setCfg] = useState<DoseNudge>(settings.doseNudge);
  const latest = useRef(cfg);
  const pending = useRef(0);
  const saved = JSON.stringify(settings.doseNudge);
  useEffect(() => {
    if (pending.current) return;
    latest.current = settings.doseNudge;
    setCfg(settings.doseNudge);
  }, [saved]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = (patch: Partial<DoseNudge>) => {
    const next = { ...latest.current, ...patch };
    latest.current = next;
    setCfg(next);
    pending.current++;
    queue.current = queue.current.then(async () => {
      const ok = await act(() => saveSettings({ doseNudge: next }));
      pending.current--;
      if (!ok && !pending.current) await act(async () => {
        const current = await reloadSetup();
        if (!pending.current) { latest.current = current.settings.doseNudge; setCfg(current.settings.doseNudge); }
      });
    });
  };
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  return (
    <section className="card stack" data-testid="dose-nudge-settings">
      <CardHead title="Grind for a different dose" info={<>
        <p>When you brew more or less coffee than the recipe, Brew setup adjusts the grind. A bigger dose gets a coarser grind because a deeper bed drains more slowly. A smaller dose gets a finer grind. You can always type your own number.</p>
        <p>Set the movement as a percentage of the starting grind setting, per grinder and brew method. For example, at 10% per doubling, going from 30 g to 60 g moves an 85-click setting about 8 clicks coarser. The table shows what that means on your grinder.</p>
      </>} />
      <div className="pref-row">
        <span>Adjust the grind</span>
        <Switch aria-label="Adjust the grind for the dose" checked={cfg.enabled} onChange={(v) => save({ enabled: v })} />
      </div>
      {cfg.enabled && (
        <>
          <GrindPercentageFields
            label="Per doubling of the dose"
            percentages={cfg.percentages}
            automatic={(g, method) => dosePercentagePerDoubling(g, method, cfg)}
            save={(g, method, percent) => save({ percentages: updateGrindPercentages(latest.current.percentages, g.id, method, percent) })}
          >
            {({ grinder, method, amount }) => {
              if (!cfg.methods.includes(method) || amount == null) return null;
              const at = exampleSetting(grinder, method);
              const one = { ...cfg, enabled: true, methods: [method] };
              return (
                <div className="hint" data-testid="dose-nudge-explain">
                  <table className="guide" data-testid="dose-nudge-table">
                    {at != null && <caption className="muted small">{grinder.name} at {fmtGrind(at, grinder)}</caption>}
                    <thead><tr><th>Dose vs recipe</th><th>Grind movement</th>{at != null && <th>On the grinder</th>}</tr></thead>
                    <tbody>
                      {[[0.5, "½×"], [0.75, "¾×"], [1.25, "1¼×"], [1.5, "1½×"], [2, "2×"], [3, "3×"]].map(([factor, label]) => (
                        <tr key={label}><td>{label}</td><td>{grindPercentLabel(amount * Math.log2(Number(factor)))}</td>
                          {at != null && <td>{fmtGrindMove(doseGrindMove(grinder, method, at, 1, Number(factor), one), grinder) || "—"}</td>}</tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            }}
          </GrindPercentageFields>
          <fieldset className="checks">
            <legend>Applies to</legend>
            {METHODS.map((m) => (
              <label key={m} className="check">
                <input type="checkbox" checked={cfg.methods.includes(m)}
                  onChange={(e) => save({ methods: e.target.checked ? METHODS.filter((x) => x === m || latest.current.methods.includes(x)) : latest.current.methods.filter((x) => x !== m) })} />
                {METHOD_LABELS[m]}
              </label>
            ))}
          </fieldset>
          {(Object.keys(cfg.percentages ?? {}).length > 0 || cfg.percent !== DEFAULT_DOSE_NUDGE.percent || JSON.stringify(cfg.coefficients) !== JSON.stringify(DEFAULT_DOSE_NUDGE.coefficients) || [...cfg.methods].sort().join() !== [...DEFAULT_DOSE_NUDGE.methods].sort().join()) && (
            <button className="link" onClick={() => save({ percentages: {}, percent: DEFAULT_DOSE_NUDGE.percent, coefficients: { ...DEFAULT_DOSE_NUDGE.coefficients }, methods: [...DEFAULT_DOSE_NUDGE.methods] })}>
              Back to the defaults
            </button>
          )}
        </>
      )}
    </section>
  );
}
