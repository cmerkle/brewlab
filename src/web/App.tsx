import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Wordmark } from "./Logo";
import { AuthGate, AccountMenu, useMe } from "./Auth";
import { useAidenBrewers } from "./brew/AidenProfile";
import { DataProvider, BackButton, IconButton, Menu, fireAction, useEdgeSwipeBack, anyDialogOpen, useData, useDemo, useTabRow } from "./ui";
import { Setup } from "./Setup";
import type { ReactNode } from "react";
import { Recipes } from "./brew/Recipes";
import { Guide } from "./brew/Guide";
import { Stash } from "./brew/Stash";
import { BrewLog } from "./brew/BrewLog";
import { BrewPage } from "./brew/BrewPage";
import { ItemsHost, importItems } from "./ItemsTransfer";
import { Gear, GearAddMenu, GearTabs, gearEditArg } from "./brew/Gear";
import { Water } from "./brew/Water";
import { Insights, InsightsTabs } from "./insights/Insights";
import { RatioCalculatorPage } from "./brew/RatioCalculator";
import { Discover } from "./discover/Discover";
import { More, Settings, SettingsTabs, brewingGroupTitle } from "./More";
import { NAV_ICONS as I, Icon } from "./icons";
import { ResumeScaleDialog, getActiveBrew, resumesUnderPicker, type ActiveBrew } from "./brew/ScaleDialog";
import { Assistant } from "./brew/Assistant";
import { ASK_EVENT, setAssistantAvailable, type AskFocus } from "./brew/askAssistant";
import { api } from "./api";
import { ErrorBoundary } from "./ErrorBoundary";
import { BrewQueueBar } from "./brew/BrewQueue";
import { usePushUpkeep } from "./Notifications";
import { useCareDue } from "./brew/GearCare";

const DISCOVER_TABS = [
  { id: "board", label: "Board" },
  { id: "archive", label: "Past" },
  { id: "tastings", label: "Tastings" },
  { id: "taste", label: "Taste" },
  { id: "refresh", label: "Refresh" },
];
const BREW_TABS = ["recipes", "stash", "log", "gear", "water", "guide", "insights", "ratio"];

/** A part of the address as text; a broken one ("100%") is used as written instead of failing. */
const decode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
function parseHash() {
  const [, section = "brew", tab = "", arg = ""] = (location.hash || "#/brew/recipes").split("/");
  if (section === "more") return { section: "more", tab: tab === "settings" ? "settings" : "", arg: tab === "settings" ? decode(arg) : "" };
  // The avoid list moved onto Taste: an old #/discover/avoid opens Taste at that section.
  if (section === "discover" && tab === "avoid") return { section, tab: "taste", arg: "avoid" };
  if (section === "discover") return { section, tab: DISCOVER_TABS.some((t) => t.id === tab) ? tab : "board", arg: decode(arg) };
  return { section: "brew", tab: BREW_TABS.includes(tab) ? tab : "recipes", arg: decode(arg) };
}

/**
 * Touch devices always get the bottom tab bar (phones, the iPhone Duo's wide inner screen,
 * tablets); only mouse/trackpad desktops get the top nav. Width alone can't tell a large
 * foldable from a laptop. Sets html.tabbar so CSS can switch the whole layout.
 */
const DESKTOP_QUERY = "(hover: hover) and (pointer: fine) and (min-width: 900px)";
function useTabbar() {
  const [tabbar, setTabbar] = useState(() => !window.matchMedia(DESKTOP_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(DESKTOP_QUERY);
    const on = () => setTabbar(!mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  useEffect(() => {
    document.documentElement.classList.toggle("tabbar", tabbar);
  }, [tabbar]);
  return tabbar;
}

/**
 * The on-screen keyboard on a touch screen. iOS doesn't resize the page for it, it slides the page up so the field shows,
 * which carried the tab bar up to sit above the keyboard (Android shrinks the page, same result); native apps keep the bar
 * behind the keyboard. While a text field has focus and the visible area is much shorter than the screen was before
 * typing, `html.keyboard` hides the bar. A hardware keyboard shrinks nothing, so the bar stays.
 */
const NOT_TYPED = new Set(["checkbox", "radio", "button", "submit", "reset", "range", "color", "file", "image"]);
function useKeyboardHidesTabBar(tabbar: boolean) {
  useEffect(() => {
    const h = document.documentElement;
    if (!tabbar) { h.classList.remove("keyboard"); return; }
    const typing = () => {
      const e = document.activeElement as HTMLElement | null;
      if (!e) return false;
      if (e.isContentEditable || e.tagName === "TEXTAREA") return true;
      return e.tagName === "INPUT" && !NOT_TYPED.has((e as HTMLInputElement).type);
    };
    let base = { w: innerWidth, h: innerHeight };
    const check = () => {
      const shown = window.visualViewport?.height ?? innerHeight;
      if (innerWidth !== base.w || !typing()) base = { w: innerWidth, h: Math.max(innerHeight, shown) }; // not typing, or rotated/folded
      h.classList.toggle("keyboard", typing() && base.h - Math.min(shown, innerHeight) > 120);
    };
    const later = () => setTimeout(check, 0); // focus has moved by then
    document.addEventListener("focusin", later);
    document.addEventListener("focusout", later);
    window.addEventListener("resize", check);
    window.visualViewport?.addEventListener("resize", check);
    return () => {
      document.removeEventListener("focusin", later);
      document.removeEventListener("focusout", later);
      window.removeEventListener("resize", check);
      window.visualViewport?.removeEventListener("resize", check);
      h.classList.remove("keyboard");
    };
  }, [tabbar]);
}

/**
 * iOS home-screen apps can keep stale viewport dimensions after the screen changes size
 * (rotate, fold/unfold) until something forces a re-layout. Nudge one on every such event,
 * and again as iOS settles, and when the app comes back to the foreground.
 */
function useRelayoutOnResize() {
  useEffect(() => {
    const root = document.documentElement;
    const viewport = window.visualViewport;
    const timers: number[] = [];
    let lastViewport: { width: number; height: number; visibleHeight: number } | undefined;
    const nudge = () => {
      // Safari's dynamic viewport units can lag behind the visible browser area after resizing.
      if (viewport?.scale !== 1) {
        // Safari can zoom out on unfold. Use the dynamic layout height instead of the old pixel override.
        root.style.removeProperty("--browser-viewport-height");
      } else if (viewport.height > 0 && !root.classList.contains("keyboard")) {
        const width = root.clientWidth;
        const height = window.innerHeight;
        const visibleHeight = viewport.height;
        // After a fold, the visible viewport can still describe the old panel, even if its width has updated.
        const oldHeight = lastViewport && width !== lastViewport.width && height !== lastViewport.height
          && Math.abs(visibleHeight - lastViewport.visibleHeight) <= 1 && Math.abs(visibleHeight - height) > 1;
        if (Math.abs(viewport.width - width) > 1 || oldHeight) {
          root.style.removeProperty("--browser-viewport-height");
        } else {
          root.style.setProperty("--browser-viewport-height", `${visibleHeight}px`);
          lastViewport = { width, height, visibleHeight };
        }
      }
      const b = document.body;
      b.style.transform = "translateZ(0)";
      void b.offsetHeight; // force layout
      b.style.transform = "";
      // A layout alone can leave stale tiles on screen (WebKit only repaints what it thinks changed; after an unfold the
      // scrolling <main> showed part of the old frame). Giving it its own layer for one frame, then taking it away,
      // makes WebKit repaint all of it.
      root.classList.add("repaint");
      requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("repaint")));
    };
    const schedule = () => {
      timers.splice(0).forEach(clearTimeout);
      requestAnimationFrame(nudge);
      [150, 500, 1200].forEach((ms) => timers.push(window.setTimeout(nudge, ms)));
    };
    const vis = () => document.visibilityState === "visible" && schedule();
    window.addEventListener("resize", schedule);
    window.addEventListener("orientationchange", schedule);
    window.visualViewport?.addEventListener("resize", schedule);
    document.addEventListener("visibilitychange", vis);
    schedule();
    return () => {
      timers.forEach(clearTimeout);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("orientationchange", schedule);
      window.visualViewport?.removeEventListener("resize", schedule);
      document.removeEventListener("visibilitychange", vis);
      root.style.removeProperty("--browser-viewport-height");
    };
  }, []);
}

/** This build's script, whose name changes with every build. */
const ownBuild = document.querySelector('script[type="module"][src*="/assets/"]')?.getAttribute("src") ?? null;
/** The page kept for opening offline is this build's from now on (an old one opened when the server didn't answer at once). */
async function keepShell() {
  try {
    const name = (await caches.keys()).find((k) => k.startsWith("brewlab-shell-")), page = name && await fetch("/", { cache: "no-store" });
    // Only this build's own page: anything else is an old copy, or a newer one that the next opening keeps by itself.
    if (name && page && page.ok && ownBuild && (await page.clone().text()).includes(ownBuild)) await (await caches.open(name)).put("/", page);
  } catch { /* no caches here (plain http), or offline again */ }
}
/**
 * The server's version when it differs from this one's (version null: the same version, built again), else null. iOS keeps a Home Screen app
 * in memory for days (and opens the cached copy when the server can't be reached), so check again whenever the app comes back to the
 * front or back online. An old copy that was only just opened, and not touched yet, reloads by itself: once, so it can't go round.
 */
function useNewVersion(): { version: string | null } | null {
  const [v, setV] = useState<{ version: string | null } | null>(null);
  useEffect(() => {
    let last = 0, touched = false, kept = false, again = 0;
    const opened = Date.now(), touch = () => { touched = true; };
    const check = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 5000) return;
      last = Date.now();
      fetch("/api/about", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((a: { version?: string; build?: string | null } | null) => {
          if (!a?.version) return;
          const other = a.version !== __APP_VERSION__, old = other || (!!a.build && !!ownBuild && a.build !== ownBuild);
          setV(!old ? null : { version: other ? a.version : null });
          if (!old) { if (!kept) { kept = true; void keepShell(); } return; }
          const to = a.build ?? a.version;
          // Still "can't be reached" or loading: nothing here to lose, whatever was tapped.
          const inUse = !document.querySelector(".page-wait") && (touched || Date.now() - opened > 15_000);
          if (inUse || sessionStorage.getItem("brewlab.reloadedFor") === to) return;
          sessionStorage.setItem("brewlab.reloadedFor", to);
          reloadForUpdate();
        })
        // Not reached: again in a moment while it's only just opened (the network can take that long to come up).
        .catch(() => { last = 0; if (Date.now() - opened < 30_000) { clearTimeout(again); again = window.setTimeout(check, 3000); } });
    };
    check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    window.addEventListener("focus", check);
    window.addEventListener("pointerdown", touch, true);
    window.addEventListener("keydown", touch, true);
    return () => {
      clearTimeout(again);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", check);
      window.removeEventListener("focus", check);
      window.removeEventListener("pointerdown", touch, true);
      window.removeEventListener("keydown", touch, true);
    };
  }, []);
  return v;
}

/** What the Back button says on a brew's or bag's page: the page it goes to, when that's one of these. */
const backLabel = (from: string, usual: string): string => {
  const to: [RegExp, string][] = [[/^#\/brew\/insights/, "Insights"], [/^#\/brew\/stash\/bag-\d/, "Coffee"], [/^#\/brew\/log\/brew-\d/, "Brew"], [/^#\/brew\/stash/, "Stash"], [/^#\/brew\/log/, "Log"], [/^#\/brew\/recipes/, "Recipes"]];
  return to.find(([page]) => page.test(from))?.[1] ?? usual;
};

/** Fetch the new service worker too, then load the page from the server. */
function reloadForUpdate() {
  const done = () => window.location.reload();
  const sw = navigator.serviceWorker;
  if (!sw) return done();
  sw.getRegistration().then((r) => r?.update()).catch(() => {}).finally(done);
}

export function App() {
  const tabbar = useTabbar();
  useRelayoutOnResize();
  useKeyboardHidesTabBar(tabbar);
  const [route, setRoute] = useState(parseHash);
  const inAppNavs = useRef(0);
  const cameFrom = useRef<string>(history.state?.brewlabFrom ?? ""); // the page Back goes to, kept on the page's own history entry, so it stays right after going further and coming back // hash navigations this session — is there an in-app page to go back to?
  useEffect(() => {
    // Each page's scroll position is kept for the session, so coming back to a list (the Brew Log from a brew's page,
    // the Stash from a coffee's) returns to where you were; a page not seen yet starts at the top.
    const scrolls = new Map<string, number>();
    const scroller = () => (document.querySelector("main")?.scrollHeight ?? 0) > (document.querySelector("main")?.clientHeight ?? 0) ? document.querySelector("main")! : null;
    const on = (e: HashChangeEvent) => {
      inAppNavs.current++;
      const old = new URL(e.oldURL).hash;
      cameFrom.current = history.state?.brewlabFrom ?? old;
      if (history.state?.brewlabFrom == null) history.replaceState({ ...history.state, brewlabFrom: old }, "");
      scrolls.set(old, scroller()?.scrollTop ?? window.scrollY);
      setRoute(parseHash());
      const to = scrolls.get(location.hash) ?? 0;
      window.scrollTo(0, 0);
      document.querySelector("main")?.scrollTo(0, 0); // with the tab bar, <main> is the scroller
      if (to > 0) requestAnimationFrame(() => requestAnimationFrame(() => {
        const m = document.querySelector("main");
        if (m && m.scrollHeight > m.clientHeight) m.scrollTo(0, to); else window.scrollTo(0, to);
      }));
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  // iOS large title: once the page scrolls, the title shrinks into a translucent bar (styles.css .top.scrolled).
  const topBar = useRef<HTMLElement>(null), scroller = useRef<HTMLElement>(null);
  useEffect(() => {
    const main = scroller.current, top = topBar.current;
    if (!main || !top) return;
    const on = () => top.classList.toggle("scrolled", main.scrollTop > 8);
    on();
    main.addEventListener("scroll", on, { passive: true });
    return () => main.removeEventListener("scroll", on);
  }, [tabbar, route.section, route.tab]);
  const discoverTabs = useTabRow(`${route.section}/${route.tab}`);
  const go = (section: string, tab: string, arg = "") => (location.hash = `#/${section}/${tab}${arg ? "/" + encodeURIComponent(arg) : ""}`);
  const editGrinder = (id: string) => go("brew", "gear", gearEditArg(id));

  const [online, setOnline] = useState(navigator.onLine);
  const newVersion = useNewVersion();
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);

  // A brew that was running when the app was closed (iOS kills backgrounded PWAs) reopens on launch.
  // A brew opened from the Stash's recipe picker is resumed by the Stash, on top of the rebuilt picker.
  const [resume, setResume] = useState<ActiveBrew | null>(() => { const a = getActiveBrew(); return resumesUnderPicker(a) ? null : a; });

  // Tabs reached from More right now: the last ones that don't fit the bar (MainNav measures it, on every device).
  const [inMore, setInMore] = useState<string[]>([]);
  const settingsOn = route.section === "more" && route.tab === "settings";
  const NAV: NavItem[] = [
    { id: "recipes", href: "#/brew/recipes", label: "Recipes", icon: I.cup, on: route.section === "brew" && route.tab === "recipes" },
    { id: "stash", href: "#/brew/stash", label: "Stash", icon: I.bag, on: route.tab === "stash" },
    { id: "log", href: "#/brew/log", label: "Brew Log", short: "Log", icon: I.log, on: route.tab === "log" },
    { id: "gear", href: "#/brew/gear", label: "Gear", icon: I.gear, on: route.tab === "gear" },
    { id: "water", href: "#/brew/water", label: "Water", icon: I.drop, on: route.tab === "water" },
    { id: "insights", href: "#/brew/insights", label: "Insights", icon: I.chart, on: route.tab === "insights" },
    { id: "discover", href: "#/discover/board", label: "Discover", icon: I.compass, on: route.section === "discover" },
    { id: "guide", href: "#/brew/guide", label: "Guide", icon: I.ruler, on: route.section === "brew" && route.tab === "guide" },
    { id: "ratio", href: "#/brew/ratio", label: "Ratio Calculator", short: "Ratio", icon: I.calc, on: route.section === "brew" && route.tab === "ratio" },
    { id: "settings", href: "#/more/settings", label: "Settings", icon: I.sliders, on: settingsOn },
  ];
  // A tab moved into More (Brew tabs, Discover, Settings): More is lit and the page gets a back button.
  const tabInMore = (route.section === "brew" && inMore.includes(route.tab)) || (route.section === "discover" && inMore.includes("discover")) || (settingsOn && inMore.includes("settings"));
  const moreOn = (route.section === "more" && !settingsOn) || tabInMore;
  const MORE: NavItem = { id: "more", href: "#/more", label: "More", icon: I.more, on: moreOn };

  const nav = <MainNav items={NAV} more={MORE} hidden={inMore} tabbar={tabbar} onFit={setInMore} />;


  // Settings → Brewing opens each group as its own page.
  const settingsGroup = settingsOn ? brewingGroupTitle(route.arg) : null;
  const TITLES: Record<string, string> = { recipes: "Recipes", guide: "Grind guide", stash: "Stash", log: "Brew Log", gear: "Gear", water: "Water", insights: "Insights", ratio: "Ratio calculator" };
  const title = route.section === "brew" && route.tab === "stash" && /^bag-\d+$/.test(route.arg) ? "Coffee" : route.section === "brew" && route.tab === "log" && /^brew-\d+$/.test(route.arg) ? "Brew" : route.section === "discover" ? "Discover" : route.section === "more" ? (route.tab === "settings" ? settingsGroup ?? "Settings" : "More") : TITLES[route.tab] ?? "Brewlab";
  // Sub-pages reached from More get a back button (and the left-edge swipe) on touch screens.
  // Settings is always reached from More, so it has one on desktop too.
  // A bag's recipes or brews, opened from its ⋯ menu in the Stash (#/brew/recipes/bag-12): Back returns to the Stash.
  const bagFilter = route.section === "brew" && (route.tab === "recipes" || route.tab === "log") && /^bag-\d+$/.test(route.arg) ? Number(route.arg.slice(4)) : null;
  // A coffee's page (#/brew/stash/bag-12), opened from its Stash or Archive card.
  const coffeePage = route.section === "brew" && route.tab === "stash" && /^bag-\d+$/.test(route.arg) ? Number(route.arg.slice(4)) : null;
  // A brew's page (#/brew/log/brew-40), opened from its Brew Log entry (or a coffee's page).
  const brewPage = route.section === "brew" && route.tab === "log" && /^brew-\d+$/.test(route.arg) ? Number(route.arg.slice(5)) : null;
  const subPage = bagFilter != null || coffeePage != null || brewPage != null || settingsGroup != null || tabInMore;
  const goBack = () => {
    if (inAppNavs.current > 0) history.back();
    else location.replace(settingsGroup ? "#/more/settings/brewing" : brewPage != null ? "#/brew/log" : bagFilter != null || coffeePage != null ? "#/brew/stash" : "#/more"); // opened directly (e.g. relaunch) — don't leave the app
  };
  useEdgeSwipeBack(() => {
    if (!anyDialogOpen()) goBack();
  }, subPage);
  // Title-bar actions come from the route alone (not registered by pages), so they're always there.
  const headerActions = (): ReactNode => {
    if (route.section !== "brew") return null;
    switch (route.tab) {
      case "recipes":
        return <RecipesAddMenu />;
      case "stash":
        if (coffeePage != null) return null;
        return <Menu label="Add a bag" icon="plus" primary items={[{ label: "New coffee…", onClick: () => fireAction("add-bag"), testId: "add-new" }, { label: "Import CoffeeJSON…", onClick: () => fireAction("open-coffeejson"), testId: "add-coffeejson" }, { label: "Import Brewlab JSON…", onClick: importItems, testId: "add-import" }]} />;
      case "log":
        if (brewPage != null) return null;
        return <Menu label="Add to your log" icon="plus" primary items={[{ label: "Log a brew…", onClick: () => fireAction("log-brew"), testId: "add-new" }, { label: "Use coffee…", onClick: () => fireAction("use-coffee"), testId: "add-use" }, { label: "Add caffeine…", onClick: () => fireAction("add-caffeine"), testId: "add-caffeine" }]} />;
      case "gear":
        return <GearAddMenu active={route.arg} onImport={importItems} />;
      case "water":
        return <Menu label="Add water" icon="plus" primary items={[{ label: "New water recipe…", onClick: () => fireAction("add-own-water"), testId: "add-blank" }, { label: "Water library…", onClick: () => fireAction("add-water"), testId: "add-new" }, { label: "Import Brewlab JSON…", onClick: importItems, testId: "add-import" }]} />;
      default:
        return null;
    }
  };
  const pagebar = (
    <div className="pagebar">
      {subPage && <BackButton onClick={goBack} label={brewPage != null ? backLabel(cameFrom.current, "Log") : bagFilter != null || coffeePage != null ? backLabel(cameFrom.current, "Stash") : settingsGroup ? "Settings" : "Back"} />}
      <h1>{title}</h1>
      <div className="head-actions">{headerActions()}<AssistantButton /><AccountMenu /></div>
    </div>
  );

  return (
    <AuthGate>
    <DataProvider>
      <Gate>
      <div className="shell">
      {tabbar ? (
        <header className="top" ref={topBar}>{pagebar}</header>
      ) : (
        <>
          <header className="top">
            <a className="brand" href="#/brew/recipes" aria-label="Brewlab"><Wordmark height={30} /></a>
            {nav}
          </header>
          <div className="desk-pagebar">{pagebar}</div>
        </>
      )}
      <BrewQueueBar online={online} onLog={route.section === "brew" && route.tab === "log" && !route.arg} />
      {newVersion && (
        <div className="update-bar" role="status" data-testid="update-bar">
          <span>{newVersion.version ? `Brewlab ${newVersion.version} is available.` : "An update is available."}</span>
          <button className="small-btn" onClick={reloadForUpdate}>Reload</button>
        </div>
      )}
      <DemoBar />
      {settingsOn && !settingsGroup && <SettingsTabs active={route.arg} />}
      {route.section === "brew" && route.tab === "insights" && <InsightsTabs active={route.arg} />}
      {route.section === "brew" && route.tab === "gear" && <GearTabs active={route.arg} />}
      {route.section === "discover" && (
        <nav className="tabs" aria-label="Discover tabs" ref={discoverTabs}>
          {DISCOVER_TABS.map((t) => (
            <a key={t.id} href={`#/discover/${t.id}`} className={route.tab === t.id ? "on" : ""} aria-current={route.tab === t.id ? "page" : undefined}>{t.label}</a>
          ))}
        </nav>
      )}
      <main ref={scroller}>
        <ErrorBoundary resetKey={`${route.section}/${route.tab}/${route.arg}`}>
        {route.section === "brew" && route.tab === "recipes" && <Recipes onEditGrinder={editGrinder} bagId={bagFilter} />}
        {route.section === "brew" && route.tab === "guide" && <Guide onEditGrinder={editGrinder} />}
        {route.section === "brew" && route.tab === "stash" && <Stash view={route.arg} />}
        {route.section === "brew" && route.tab === "log" && (brewPage != null ? <BrewPage id={brewPage} /> : <BrewLog bagId={bagFilter} />)}
        {route.section === "brew" && route.tab === "gear" && <Gear arg={route.arg} />}
        {route.section === "brew" && route.tab === "water" && <Water />}
        {route.section === "brew" && route.tab === "insights" && <Insights tab={route.arg} />}
        {route.section === "brew" && route.tab === "ratio" && <RatioCalculatorPage />}
        {route.section === "discover" && <Discover tab={route.tab} at={route.arg} />}
        {route.section === "more" && route.tab === "" && <More inMore={inMore} />}
        {route.section === "more" && route.tab === "settings" && <Settings tab={route.arg} />}
        </ErrorBoundary>
      </main>
      {tabbar && nav}
      </div>
      {resume && <ResumeScaleDialog resume={resume} onClose={() => setResume(null)} />}
      <ItemsHost />
      </Gate>
    </DataProvider>
    </AuthGate>
  );
}

/**
 * The assistant's title-bar button: only while it's switched on for you and an AI provider is usable
 * (your own key, or the household's when it's shared with you). Checked again on navigation and focus,
 * so connecting a provider in Settings shows it without a reload.
 */
/** Recipes' "+": new, from the library, Import Brewlab JSON, and Import a brew.link while you have an Aiden. */
function RecipesAddMenu() {
  const aiden = useAidenBrewers().length > 0;
  return <Menu label="New recipe" icon="plus" primary items={[{ label: "New recipe…", onClick: () => fireAction("new-recipe"), testId: "add-new" }, { label: "Recipe library…", onClick: () => fireAction("add-library-recipes"), testId: "add-library" }, { label: "Import CoffeeJSON…", onClick: () => fireAction("open-coffeejson"), testId: "add-coffeejson" }, { label: "Import Brewlab JSON…", onClick: importItems, testId: "add-import" },
    ...(aiden ? [{ label: "Sync with Aiden…", onClick: () => fireAction("sync-aiden"), testId: "add-aiden-sync" }, { label: "Import a brew.link…", onClick: () => fireAction("import-brewlink"), testId: "add-brewlink" }] : [])]} />;
}

function AssistantButton() {
  const { settings } = useData();
  const demo = useDemo();
  const [open, setOpen] = useState(false);
  const [ai, setAi] = useState(false);
  const [canSearch, setCanSearch] = useState(false);
  const [about, setAbout] = useState<AskFocus | null>(null);
  const wanted = !demo && settings.assistantEnabled;
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    const check = () => api.get<{ enabled: boolean; researchSupported?: boolean }>("/api/ai").then((a) => { if (live) { setAi(Boolean(a.enabled)); setCanSearch(Boolean(a.researchSupported)); } }, () => { if (live) setAi(false); });
    check();
    window.addEventListener("hashchange", check); window.addEventListener("focus", check);
    return () => { live = false; window.removeEventListener("hashchange", check); window.removeEventListener("focus", check); };
  }, [wanted]);
  // "Ask the assistant" on a bag, recipe, brew or Brew setup shows only while the assistant can answer, and opens it about that item.
  const usable = wanted && ai;
  useEffect(() => { setAssistantAvailable(usable); return () => setAssistantAvailable(false); }, [usable]);
  useEffect(() => {
    const ask = (e: Event) => { setAbout((e as CustomEvent<AskFocus>).detail); setOpen(true); };
    window.addEventListener(ASK_EVENT, ask);
    return () => window.removeEventListener(ASK_EVENT, ask);
  }, []);
  if (!wanted || (!ai && !open)) return null;
  return <><button type="button" className="assistant-button" aria-label="Brewlab assistant" title="Brewlab assistant" onClick={() => { setAbout(null); setOpen(true); }}><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 3c.7 4.4 2.6 6.3 7 7-4.4.7-6.3 2.6-7 7-.7-4.4-2.6-6.3-7-7 4.4-.7 6.3-2.6 7-7Z"/><path d="M19 15c.3 1.9 1.1 2.7 3 3-1.9.3-2.7 1.1-3 3-.3-1.9-1.1-2.7-3-3 1.9-.3 2.7-1.1 3-3Z"/></svg></button>{open && <Assistant search={canSearch && settings.assistantWebSearch} about={about} onClose={() => { setOpen(false); setAbout(null); }} />}</>;
}

type NavItem = { id: string; href: string; label: string; short?: string; icon: string; on: boolean };
/**
 * Main navigation, the same rule on every device: the tabs keep their order and the last ones that don't fit move into
 * More (onFit), which then comes last; when everything fits there's no More tab. Discover is left out when it's off.
 * Desktop (top bar): a hidden copy of every tab gives the widths. Touch (bottom tab bar): each tab needs `--tab-min`
 * (styles.css), so the bar holds as many as its width allows (about five and More on a phone, more on a foldable).
 */
function MainNav({ items, more, hidden, tabbar, onFit }: { items: NavItem[]; more: NavItem; hidden: string[]; tabbar: boolean; onFit: (ids: string[]) => void }) {
  const { settings } = useData();
  const due = useCareDue();
  const all = items.filter((n) => settings.discoverEnabled || n.id !== "discover");
  const box = useRef<HTMLElement>(null);
  const ruler = useRef<HTMLDivElement>(null);
  const key = all.map((n) => n.id).join();
  const last = useRef("");
  useLayoutEffect(() => {
    const fit = () => {
      const nav = box.current;
      // Hidden (the on-screen keyboard hides the tab bar): keep the last fit until it can be measured again.
      if (!nav || nav.clientWidth === 0) return;
      const ids = all.map((n) => n.id);
      let out: string[] = [];
      if (tabbar) {
        const cs = getComputedStyle(nav);
        const room = nav.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
        const min = parseFloat(cs.getPropertyValue("--tab-min")) || 64;
        const slots = Math.max(2, Math.floor((room + 0.5) / min));
        if (ids.length > slots) out = ids.slice(slots - 1);
      } else if (ruler.current) {
        const room = nav.clientWidth;
        const gap = parseFloat(getComputedStyle(ruler.current).columnGap) || 0;
        const widths = new Map([...ruler.current.children].map((el) => [(el as HTMLElement).dataset.id!, (el as HTMLElement).getBoundingClientRect().width]));
        const w = (id: string) => (widths.get(id) ?? 0) + gap;
        let total = ids.reduce((a, id) => a + w(id), -gap);
        if (total > room + 0.5) {
          total += w("more");
          for (let i = ids.length - 1; i > 0 && total > room + 0.5; i--) { out.unshift(ids[i]); total -= w(ids[i]); }
        }
      }
      const k = out.join();
      if (k !== last.current) { last.current = k; onFit(out); }
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box.current!);
    document.fonts?.ready.then(fit).catch(() => {});
    return () => ro.disconnect();
  }, [tabbar, key]); // eslint-disable-line react-hooks/exhaustive-deps
  // Gear care due: a dot on Gear, or on More while Gear is in there.
  const dot = (n: NavItem) => due > 0 && (n.id === "gear" || (n.id === "more" && hidden.includes("gear")));
  const link = (n: NavItem, live: boolean) => (
    <a key={n.id} href={n.href} data-id={n.id} className={n.on && live ? "on" : ""} aria-current={n.on && live ? "page" : undefined} tabIndex={live ? undefined : -1}>
      <span className="ico"><Icon d={n.icon} />{live && dot(n) && <span className="nav-dot" data-testid="care-dot" />}</span>
      <span className="lbl">{n.short ?? n.label}{live && dot(n) && <span className="sr-only"> (gear care due)</span>}</span>
    </a>
  );
  const shown = all.filter((n) => !hidden.includes(n.id));
  return (
    <nav className="nav" aria-label="Main" ref={box}>
      {shown.map((n) => link(n, true))}
      {shown.length < all.length && link(more, true)}
      {!tabbar && <div className="nav-ruler" ref={ruler} aria-hidden="true" {...{ inert: "" }}>{[...all, more].map((n) => link(n, false))}</div>}
    </nav>
  );
}

/** First-run setup until it's finished or skipped; then the app. */
/** The online demo says what it is, once per visit (dismissable). */
function DemoBar() {
  const demo = useDemo();
  const [hidden, setHidden] = useState(() => { try { return sessionStorage.getItem("demoBar") === "hidden"; } catch { return false; } });
  if (!demo || hidden) return null;
  const hide = () => { setHidden(true); try { sessionStorage.setItem("demoBar", "hidden"); } catch { /* private mode */ } };
  return (
    <div className="update-bar demo-bar" role="note" data-testid="demo-bar">
      <span>
        <strong>Online demo.</strong> Your changes are private and reset after {demo.idleMinutes >= 60 && demo.idleMinutes % 60 === 0 ? `${demo.idleMinutes / 60} h` : `${demo.idleMinutes} min`} idle.{" "}
        <a href={demo.repo} target="_blank" rel="noopener noreferrer">Get Brewlab</a>
      </span>
      <button className="small-btn" onClick={hide} aria-label="Hide the demo note">OK</button>
    </div>
  );
}

function Gate({ children }: { children: ReactNode }) {
  const { setup } = useData();
  const { me } = useMe();
  usePushUpkeep();
  if (!setup) return <div className="shell"><main><p className="muted page-wait">Loading…</p></main></div>;
  if (!setup.onboarded) return <Setup />;
  // Someone new to the household: their own short welcome, once.
  if (me.signin && me.account && !me.account.welcomed && !setup.demo) return <Setup member />;
  return <>{children}</>;
}
