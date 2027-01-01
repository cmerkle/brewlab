# CLAUDE.md — Brewlab

Guidance for Claude Code and other coding agents (and humans) working on this repo: the rules that
are easy to break and the reasons behind them. CONTRIBUTING.md is the short version for gear and
library contributions. A `CLAUDE.local.md` next to this file (git-ignored) can hold notes about
your own deployment.

## What this is

Brewlab is a self-hosted coffee app (one Docker container): **Brew** (recipes with a guided
timer, ratio calculator, grind guide/converter, stash, brew log, gear) and **Discover** (a weekly
board that starts with popular picks and learns from the user's ratings), sharing one SQLite
database. One household per instance: sign-in is off by default (everything is user 1, the admin);
with it on, each person has their own recipes, brews, Discover and settings (see Households below).

## Stack

TypeScript + Vite/React frontend, Node (Express) API, better-sqlite3. Single multi-stage Docker
image (Node 24 Alpine), one service, `restart: unless-stopped`, named volume `brewlab-data:/data`,
SQLite at `/data/brewlab.db`, uploads at `/data/uploads`, port 7642.

## Non-negotiables

- **This repo is public. No personal data** in code, tests, catalog, demo or docs — no real
  addresses, hostnames, emails or someone's coffee history. Tests use fictional names.
  `tests/privacy.test.mjs` checks tracked files against a hashed list of known personal terms.
- Sign-in is optional and off by default: never weaken the network warnings in README/compose
  (sign-in doesn't make Brewlab safe for the open internet), and keep the link importer's
  private-address guard.
- An AI provider is optional. The app must work fully without one (Tesseract / manual
  candidates). Never "research" coffees from model memory — research needs web search.
- Seed import is idempotent (upsert by id). Never duplicate rows on re-import. Never merge or delete
  user rows automatically at startup (the old recipe de-duplication lost favorite/shared state).
- Links from people, imports or AI answers are http(s) only: `linkUrl` (schemas.ts) on save,
  `httpUrl` (src/shared/url.ts) before rendering any `href` from data.
- **Gear is data, never code.** Library ids must not appear in `src/` (a test enforces it).
- If behaviour is ambiguous, ask before guessing. Don't invent behaviour.

## Key domain rules (easy to get wrong)

- Grind conversion is **positional interpolation inside per-method ranges**, NOT microns-per-click
  math. A setting keeps its fractional position in the source range and maps to the same position
  in the target range (halfway through 4.5–5.5 rotations → halfway through 80–100 clicks). Every
  grinder uses its saved `grindRanges` — copied from the gear library when installed, or entered
  by the user. No ranges for a method → "no conversion data yet", and the grinder stays selectable
  with a typed setting. Microns per click is a note only.
- **Grind settings are numbers** (`grindSetting: number | null`) — what you set on the grinder; the unit word comes from the grinder
  (`fmtGrind`). A dial whose step isn't a decimal (the Ode's ⅓: `stepParts`) keeps the exact fraction and shows it as one, "5⅓"; the old way of
  writing those as 5.1 / 5.2 (`notation: "thirds"`) is gone (owner's choice 2026-12-27). `dropThirdsNotation` (startup, restore, seed; before
  `syncGearWithLibrary`) converts what was saved, once; `fromThirds` also reads older items files, unfinished brews (`grindUnitVersion` < 3), queued
  brews (`exactGrind`) and text like "5.1" for such a grinder. Legacy text is converted by `normalizeGrindSettings` (startup, seed, restore) and the API schema.
- **Steps count from the dial's min** (owner's choice 2026-12-29, `stepOffset` in grind.ts): 1 to 9 by 2 is 1, 3, 5, 7, 9. Everything that rounds a setting goes
  through `valueToDial`, `withinDial`, `stepDial` or `safeRecommendedDial`, and the editor's `settingCount` counts the same ones; a move (`fmtGrindMove`) rounds to whole steps.
- **Entering a grind** is always `GrindInput` (owner's choice 2026-12-27; Brew setup, the log, Log a brew / Edit brew, the recipe editor, the converter):
  − / + (`dial-btn`: plain and muted like `row-x`, owner's choice 2026-12-28) move one step (`stepDial`; hold to repeat, ↑/↓ too), typing goes to the nearest step inside the physical min/max (`snapDial`), as you type, so a
  Save straight from the field has it. `grindRanges.stepless` (gear editor *Stepless*, library data; missing = stepped, filled in by
  `syncGearWithLibrary`, yours kept) keeps what's typed. A field must be typable on a phone's number pad (no "/"): *Step* takes 0.33 as exactly 1/3 and 0.17 as 1/6 (`fractionOf`). No step = a plain number. A saved setting between the steps stays until it's changed.
- **Dose nudge** (`doseGrindMove`, `settings.doseNudge`): on by default for rapid, pour-over and batch.
  Set a percentage of the starting grind setting per doubling, per grinder and method. Legacy
  percentage coefficients calibrate the automatic values. The starting setting is read on the
  exact scale, as its distance from **burr contact** (owner's choice 2026-12-21:
  `grindRanges.contactDial`, `grindMagnitude`; library value only where the entry's scale counts from closed burrs, else
  blank; gear editor *Burrs touch at*). Unknown contact = burrs assumed to touch at 0, and Settings' grind sections and
  Brew setup's grind note say so (`contactAssumed`, `ContactAssumedNote`) and point to calibrating it. Method ranges are starting points and conversion data: they never clamp or size a move,
  only the dial's physical/safe limits do; a trial moves at least one step. `syncGearWithLibrary` fills a missing
  `contactDial` into linked grinders once, edited ones too; null (cleared by the person) or their own value is kept.
  Settings and Brew setup show moves in the grinder's units (`fmtGrindMove`).
- **Roast nudge** (`roastGrindMove`, `settings.roastNudge`): off by default. An entered percentage
  is applied to the starting grind setting per roast level. Otherwise the offsets come from the
  vocab or `roastNudge.shifts`.
  The adjustment compares the bag's exact roast level with the recipe's level or the configured
  baseline (medium-light by default). Brew setup combines the dose and roast movements, then
  rounds once within the physical dial and operating limits. You can type a grind or restore the
  recipe's setting. Brew advice sizes its trial from the current feedback and comparable brews.
- **Prefer settings and data over constants.** Brewlab aims to be highly configurable: a
  behaviour with a tunable number or list belongs in `settings` (with a default) or in `catalog/`,
  not hard-coded. Library gear and custom gear share one shape — every field a library entry can
  carry (ranges, per-method notes, stepless, dial divisor, where-from/source/note, estimated rows
  and how they were estimated) is editable in the gear editor. Two tests hold this: every library
  entry POSTed as custom gear matches its installed copy (`tests/setup.test.mjs`), and the
  onboarding e2e rebuilds four entries by hand in the editor. A new catalog field needs an editor
  field too.
- Brew flow: **Brew setup** (dose/water/ratio/temp/bag/grinder) → *Ready to brew* → timer screen
  idle at 0:00 → *Start timer* → *Finish* → log (temp and grind still editable). The active brew
  (`brewlab.activeBrew`) is persisted from Brew setup on, with the screen it's on and the log form as filled in (owner's choice
  2026-12-15: iOS Safari reloads the page when an iPhone Duo folds or unfolds), so a reload reopens setup, the timer at 0:00 or the log as
  they were (`notStarted` before Start); it only counts as a brew in progress (idle sign-out, sign-out prompt) once the timer runs.
  Closing, or leaving without the timer running, clears it. The Brew Log's dialogs (Rating & notes, Log a brew / Edit brew) are kept the
  same way in session storage (`src/web/reopen.ts`: `useKeepForReload` while open, `reopenFor` by the page's `useBrewDialogs`; same hash
  only, cleared on close and sign-out). A dialog that should survive a reload uses that hook. *Log brew* (next to Ready to brew, and next to Brew now in a draft
  recipe: `ScaleDialog startAtLog`) skips the timer: setup's numbers go to the log with no time or timeline,
  and Back returns to setup.
- **Recommend a brew** (`POST /api/inventory/:id/recommend-brew`, `src/web/brew/RecommendBrew.tsx`; AI only, no web search):
  the bag (visible to you), the brewers/grinders picked (visible gear only), notes, freshness (`freshnessAge`, frozen
  time excluded) and that bag's brews go in the prompt; the bag goes without its id, owner or timestamps and gear as its id plus descriptive fields. The answer
  (`BrewRecipeOut`) is refused unless it uses picked gear, a method the grinder can do, a grind inside the dial and safe
  limits, and ordered steps (`validateBrewPlan`); a method without a range gets no grind, and a secondary grind is kept only for a grinder with a separate secondary adjustment. The bag ⋯ menu item shows only while
  `/api/ai` says `enabled` (never in the demo; the endpoint is in `blocked()`). The result opens in `RecipeEditor` as a
  `draft` ("Recommended recipe") — that editor *is* this flow's Brew setup, so *Brew now* opens the timer directly
  (`ScaleDialog startAtTimer`, Back still reaches setup) and nothing is saved unless the user taps Save recipe. Closing an
  unsaved draft asks first. Cancelling aborts the provider call (client `AbortSignal` → server `res` close).
- **Brewlab assistant** (`POST /api/assistant`, `src/web/brew/Assistant.tsx`): a bounded conversation, continued by default: the last one is kept per person on the device only (`assistantStore.ts`, localStorage `brewlab.assistant.<uid>`, last 40 messages with draft edits, focus and unsent text; `settings.assistantKeepDays` per person, default 7, 0 = only while open and closing asks first as before), cleared by New conversation and on any sign-out or at the sign-in screen (`clearAssistantConversations`); restored action buttons are dropped after a day (`ACTION_TTL_MS`, as long as `use_ops` remembers an opId), and a message sent without a reply goes back into the box. The prompt has a small snapshot (`assistantContext(…).snapshot()` in `src/server/assistant-tools.ts`, limited in SQL — `visibleRows` `limit`, `brewLog(…, limit)`, counts via `brewCount`/`recipeCount`; the lookups' full lists load once per request (`once`): visible gear with dial and method ranges, Stash bags not finished with roast/rest/remaining and the coffee page's freshness (`effectiveWindow`, `openDaysLeft`; brews carry their scale answers in words, `stepWord`), recipe names, the 5 latest brews, the person's Brew setup settings (ratio, dose/roast/time nudges, freshness), counts); everything else comes from **read-only lookup tools** in the same file (search_bags, get_bag, search_brews, get_brew, search_recipes, get_recipe, get_gear, convert_grind, brew_stats, dial_in (a bag's Dialing in, like its page: `cups` auto/sameSetup/all (`comparableTo`; auto = Same setup with 4+ rated), `outcome` = rating or a scale id (`outcomeOf`; unanswered left out and counted, no best for a scale), `nextCup`, `bestCup`, settings incl. brew time (grinds off the dial left out, `onDial`), `ratingDrivers`, `comparePair` previous/best, `dialSteps`, recent scales); get_bag carries `bagStats` and the dated Use coffee taps; brews/recipes carry their water (search_brews `waterId`), discover, water_recipes (+ the water library), gear_library, brew_troubleshoot = `adviseFromRules` + stored suggestion (takes scale answers too), brew_setup = Brew setup's own numbers: ratio held (`heldAmounts`, shared with `useHeldRatio`; water alone moves the coffee), another grinder without a method or source grinder gets no grind, `scaleSteps`, `convertSetting`, `dosePercent` + `roastPercent` → `shiftGrind`, `timeFactor`), run as the person (`visibleRows`/`visibleRecipe`/`brewLog`; a new tool must use the same scoping and never write). Each adapter in llm.ts runs the lookup loop (`ToolRunner`: zod-checked arguments, `TOOL_LIMITS` rounds/calls/result size, then the model must answer); openai-compatible falls back to the tools' small `preload` results (only those whose `preloadWhen` matches the question) only when the server refuses tools (`toolsRefused`: a 4xx naming tools/functions and saying they aren't supported; a bad tool schema is reported; auth, rate-limit and server errors are reported, nothing resent); at most 2 requests in flight per person (429); Gemini drops search if it refuses search next to function calling. The reply carries `lookups` (shown as "Looked at …"); with `Accept: application/x-ndjson` it streams (`{type:"lookup",label}` lines, then `done` or `error`; `api.stream` on the client shows "Looking at …"), plain JSON otherwise. *Ask the assistant* (bag ⋯ menu, an expanded recipe, brew details, Brew setup; `askAssistant.ts`: `askAssistant(focus)` event, `useAssistantAvailable`) opens it `about` an item: the request carries `focus` (kind + id, or Brew setup's on-screen values) and `page` (the hash; `ASSISTANT_PAGES` names a coffee page or brew page with its id); the server adds the item's details (`focusDetails`, same tools, visible only) and the page's name to the prompt; the prompt carries today's date and the person's units (answer text only; drafts stay g/°C) and asks for plain text (`plainText` strips stray Markdown). Replies carry lists of drafts (`brews`, `recipes`, `gear`, `bags`, `waters`, `filters`; several per reply; a conversation kept from before a kind existed gets it empty on load) and `actions` (`ACTION_TYPES` in llm.ts: `use_coffee` with grams, `set_remaining` (grams left, 0–bag size, via `/remaining`), `finish_bag`, `open_bag`, `unopen_bag`, `unfinish_bag`, `freeze_bag`/`thaw_bag` (now), `add_caffeine` (name, mg, day, time; no bag); `runBagAction` reads the bag first and refuses a button that no longer fits (kept conversations keep buttons a day), so nothing is re-dated or undone; buttons the person taps, each left out unless the bag is in a state it can change); it never writes data itself. A change draft (an `editId` whose summary has lines) also gets **Apply** (`applyChange`): one tap saves exactly the summary's fields through the editor's own API (bags/brews send only the changes, the server merges; recipes/water/gear send the loaded item plus the changes (a water moved to a library base drops the custom base's name/GH/KH, like the editor); a recipe's new water scales its steps like the editor, and the summary says so); not offered when `needsReview` says the editor must be looked at (gear changing type, new steps failing `validateBrewPlan`, steps with written quantities) or once the draft was edited in its editor. `tests/e2e/assistant-apply.mjs` checks every other field comes back unchanged. A draft with `editId` changes an existing item: only its non-null fields, opened in that item's own editor via `resume` with `aiEdit` (`AI_EDIT_NOTE`); an edit to another grinder without a setting converts the old one like the recipe editor (`grindFor`; empty when it can't) and drops the old secondary; action buttons carry an `opId` made when the reply arrives (Use coffee retries reuse it); each draft carries its own `warnings` (the reply's `warnings` are for what was left out); a change draft shows a before → after summary (`summary` in Assistant.tsx, from the editor's starting state) in the chat and its editor (`changes` in `DraftProps`); in a draft's editor Back returns to the chat keeping the edits (no prompt) and "Start over from the suggestion" (`onDiscard`) drops them; a gear draft the library knows opens the gear editor from the library entry (`GET /api/catalog/gear/:id`, `GearEditor template`), Save installs it from the library and saves any edits; recipe drafts carry `coffee` for a coffee not in the Stash (`CoffeeField`, shared by the recipe editor and Log a brew); edits are refused (left out with a warning) for brews not in the person's own log, others' recipes, and anything not visible; actions for bags not in the Stash or without a size are left out (`checkAssistantDrafts`). Water drafts use library base/additive ids (unknown ones cleared, never guessed strengths); `WaterEditor` takes a draft. Unusable ids (bags, gear, recipes not visible), grinds outside the dial or for a method the grinder can't do (or, for recipes, has no range for), and future `brewedOn` dates are cleared and listed in `warnings` rather than failing the reply. The editors open with the draft (recipe drafts offer Brew now → `ScaleDialog startAtTimer`; a gear draft the library knows (`libraryMatch`) offers "Add … from the library"); saved drafts are marked ✓ and sent back as saved context (the form as saved). Editors opened from a draft take `DraftProps` (`AiDraft.tsx`: `resume`/`onEdit` keep edits across reopening, `warnings` shown in `AiDraftNote`). Brew drafts carry `scales` (`{id, stop}`; unknown or retired ones dropped with a warning; a change merges them into the brew's own `sliders`, one summary line per moved scale in `stepWord`s). Gear drafts never invent ranges. Drafts are asked to fill every field the conversation and records support. Web search: `settings.assistantWebSearch` (per person, default on) and `researchSupported()` → the provider's search tool (`askAssistant(…, search)`); coffee/gear facts only from pages found, listed in `sources` (http(s) only via `httpUrl`, and only pages the provider's search actually returned: each adapter collects them (`Found` in llm.ts: Anthropic search results/citations, OpenAI `web_search_call` sources + url_citation) into `AssistantRun.found.urls`, compared by `normUrl` — same site isn't enough; Gemini's grounding chunks (its redirect links + titles) replace the model's sources); a bag draft's own url is kept only if the search returned it, the person wrote it in the conversation, or the bag already has it (else cleared with a warning), and a new bag without one gets the source only when it's the one new bag and the one source (never Gemini's redirect links); without it the prompt says it can't look things up. The title-bar button shows only while `assistantEnabled` (per person, gates the endpoint too) and `/api/ai` says `enabled`. Log a brew and Edit brew have a Brewed on date (draft `brewedOn`; an edit sends `brewedAt` only when the day changes, so its time is kept). The prompt lists the vocab's roast levels, processes and origins; bag draft dates in the future are cleared like `brewedOn`. The demo blocks the endpoint; Stop and closing abort an in-flight request.
- **Brew setup's pours are editable for that brew** (owner's choices 2026-12-15): each row has edit (`StepDialog`: name, detail,
  grams, start s) and × (`StepList onEdit/onRemove/onAdd`), plus "Add step"; once changed, setup keeps its own copy (`own` = steps + the
  water they were made at, persisted with the active brew) that still scales with the water and the dose timing, kept in time order;
  "Use the recipe's steps" drops it. The recipe never changes. The last pour is the water: changing its grams (or adding/removing
  steps so it moves) moves the water through the ratio card; refused while water is locked. The timer and the log use these steps.
  `tests/e2e/setup-steps.mjs`.
- Pour steps scale off **water**, not dose. In Brew setup, the recipe editor, Log a brew / Edit brew and the ratio calculator (one hook, `useHeldRatio`, one
  card, `RatioFields`) one of coffee, water and ratio is always **locked** (a lock inside each box, `RatioLockButton`, `ratioEdit`; owner's choices
  2026-12-15): the **ratio** to start with (not remembered); tapping another lock moves it, tapping the lit one does nothing. The locked field is
  read-only and editing one of the other two moves the third. Ratio locked: typing coffee moves the water and the other way round; the quick
  ratios (by method, owner's choice 2026-12-29: `quickRatios` in brew-vocab.json, espresso, aeropress, rapid, moka, turkish and coldbrew have their own; the rest 1:13–1:17; no method known: those plus 1:2; the calculator has a Filter / AeroPress / Rapid / Espresso switch, pref `ratio.for`) still change it, holding whichever of coffee/water was edited last (coffee by default). Coffee or water locked: the
  quick ratios move the unlocked amount.
- **Target time** (`src/shared/target.ts`; owner's choice 2026-12-16: one number, not a range, with a margin): recipes and brews have
  `targetSec` (when the whole brew should finish; a recipe PUT without it keeps the recipe's). Within `settings.targetMarginPct` % of the target
  (per person, default 10%: ±3 s on a 0:30 shot, ±20 s on 3:15; Settings → Brewing → Target time; owner's choice over per-method seconds)
  either side counts as on target (`againstTarget`, `marginSec`). The recipe editor's *Target time* sits under
  the temperature; the recipe card, Brew setup (`sd-target`), the timer (`timer-target`: before / on target / past it) and the log show it. It
  scales with the dose timing (`scaleTarget` × `timeFactor`, like the steps) and the brew saves the target it was brewed to (Log a brew takes
  the picked recipe's). Brew facts, the advice prompt and the assistant say the time against it (`targetWords`); past the margin it is a
  `fast`/`slow` lean in For next time (`leansOf`, so it counts as something off). Library templates carry `targetSec` only where the recipe's
  own text states a time (a stated range → its middle); assistant recipe drafts and Recommend a brew may suggest one (missing = none).
  CoffeeJSON's `finish_s` is the target time both ways (without one, the end of `finish_window_s`, said and kept in the notes; the window rides along until the target changes; owner's choice 2026-12-16; an old *Finish* step without water still goes out as it).
- **Timing for a different dose** (`timeFactor`/`scaleStepTimes` in `src/shared/brew.ts`, `settings.timeNudge`, Settings →
  Brewing; off by default, 20%): step times × (1 + percent/100)^log2(dose / recipe dose). Brew setup shows a "Timing per 2×
  dose" field whenever the dose differs and the recipe has timed steps (the setting fills it; empty/0 = recipe times; the note's *Use recipe timing* clears it); the value persists with the
  active brew and the logged steps carry the scaled times. The recipe editor also scales the steps' water targets with the water, always from the
  steps as last edited by hand (never keystroke by keystroke, which would round them away). Recommendations apply timing relative to the original suggested dose before saving or brewing; step times beyond the API limit block starting. Both editors warn about unscaled written quantities and incomplete numeric water targets. A recommendation with no water targets at all is flagged in its editor (`noWaterTargets`; hand-written recipes may have none). Switching grinders in the recipe editor converts the setting or clears it when conversion is unavailable.
- The brew timer reads **grams only**, even when the water field is in oz.
- Stash status is derived from dates: unopened → open → finished. Logging a brew from an unopened bag opens it
  (`openOnBrew`: `openedDate` = the brew's local day, not before `roastDate`; open or finished bags are left alone).
  **Coffee page** (`#/brew/stash/bag-<id>`, `src/web/brew/Coffee.tsx`; the card's name is a link stretched over the card, its
  buttons above it): header (*Brew* = the Stash card's recipe picker, `BagRecipePicker`; *Log brew* = the form), Freshness and Remaining, Dialing in, stat cards, Brews and Recipes, then Timeline, notes and Details.
  Stat cards use `bagStats` in coffee.ts (used, cups left and cost per cup at `serving` = the median of dose × your share, so a shared pot isn't one cup, and neither shown when every brew was for others; pace, last brewed, usual recipe).
  *Dialing in* (`DialIn.tsx`, logic in `src/shared/dialin.ts`; tabs
  Best / Settings / Compare / Compass / Progress, a per-device pref: *Next cup* (`nextCup` over the cups like the latest = same brewer
  and grinder (`comparableTo`, owner's choice; recipe and water vary): repeat / back to the best (`changesBetween`) / same (the best had the latest's exact settings: brew it again) / adjust = the first change `adviseFromRules` gives, the rest
  held; supporting cups; a warning when the latest changed 2+ things; on Best and Compass), `bestCup` (latest of the best rated, + *Brew it this
  way* = `rebrew`); Settings = scatter charts (`scatterOf`: dot per cup, mean where 2+ share a value, `bestGroup`) per number (grind per grinder
  on its linear scale, never mixed; temp, ratio, dose, days off roast, brew time) against an outcome (`outcomesOf`/`outcomeOf`: the rating or a
  scale; unanswered = left out and counted, never 3), over `useDialFilter` cups (Same setup / All / Choose by brewer, grinder, recipe, water:
  `applyFilter`, `filterOptions`), settings off their dial (`onDial`: range, Ode thirds) left out and counted, never rewritten; `ratingDrivers`
  for the choices; Compare = `comparePair` (previous like it / best like it) side by side via `cmpRows` (shared with Next cup's go-back table; each row's `change` in words) + scale tracks; `DialSummary` = average / best / latest; DialIn is keyed by bag; `compassPoints`
  (extraction × strength, clarity ring; last 8 numbered), `dialSteps`/`changesBetween` numbering the Progress chart and its rows alike; Progress overlay (pref `coffee.progressOverlay`): one setting or scale over the rating line, dashed in `--muted` on its own right-hand scale — the owner chose this over aligned plots (2026-12-14); one overlay at a time); `useWidth` is a callback ref (a chart that mounts after its component still gets measured), brews (`BrewEntry`), recipes, timeline (`bagTimeline`), all from loaded
  data plus `/api/coffee-uses`. A bag's buttons/menu/dialogs are `useBagActions` (card and page share it; Edit is in the ⋯ menu on both); brew dialogs are
  `useBrewDialogs` (Brew Log and page). Freshness logic is `src/shared/coffee.ts`: `effectiveWindow` = the bag's own
  `restWindow` as is, else its level's (with `restWindows`) widened — never narrowed — to brews rated ≥ `settings.freshness.goodRating`
  when `fromRatings` (off by default; through the whole day of the latest good cup past the window, `Math.floor`, the day the page names) (the Stash card and its rest filter use the same window); `openAge` leaves frozen time out; `openDays` is an
  open-bag rule of thumb (null = none). Bags also have `variety`, `producer` (free text; `varietiesOf` splits variety
  for the Variety facets) and **elevation as numbers** (`src/shared/elevation.ts`; owner's choices 2026-12-16): `elevationLow` + an
  optional `elevationHigh`, always metres (REAL; components too), shown and typed in the person's `settings.elevationUnit` (m | ft,
  `useElevation`, `ElevationInput`). Old text (`elevation` column, components, item files, older clients) is read by `parseElevation`
  (no unit = metres, feet converted; only a plain number or range with one unit, never a range written top first; a hedge
  like "around 1,600 m" is read and its wording kept in the notes; the API refuses a top below the bottom or a top without a bottom) — `migrateElevations` at startup/restore, once — and text it can't read goes to the bag's notes,
  never guessed. A range counts by its middle (`elevationMid`); Insights' Brewing charts and the stash table use it, a blend's cup once
  per component (`elevationsOf`). Where values are grouped (Stash / Brew Log / Taste filters, Taste's group-by, Your coffee, What you rate
  highest) elevation is **bands** in the person's unit (`elevationBand`, every `settings.elevationBand`, null = 250 m / 1,000 ft; owner's
  choice 2026-12-16): pages pass bags through `useBandedBags` (`withElevationBands`); `elevationBandsOf` falls back to metres in the
  default band (metrics); facets with `order: "band"` and `groupsOf(…, "band")` list them low to high. Finished bags leave the Stash for
  its Archive (`#/brew/stash/archive`); "Back to stash" clears `finishedDate`; an open bag's ⋯ *Mark unopened* (asks first)
  clears `openedDate` (its brews stay; a brew or Use coffee opens it again). A Stash card's primary Brew button always opens a picker of your recipes.
  Recipes linked to the bag come first, then recipes you use with it most. Picking one opens Brew setup with that
  recipe and bag. Back from Brew setup returns to the picker, also after a reload (the active brew keeps `origin`: the Stash rebuilds the picker with its search and resumes setup on top). Mark opened stays on unopened bags and Thaw… on frozen bags; a finished or frozen bag's card leads with Back to stash / Thaw… and Brew comes second (owner's choice 2026-12-18); an empty bag leads with Mark finished, frozen or not. Portions brewed straight from the freezer are brews (or Use coffee) on the frozen bag: it stays frozen, no portion tracking (owner, 2026-12-29). The coffee page's photo opens large on a tap. An empty bag leads with Mark finished, Brew second (owner's choice 2026-12-27); *Finish bag* logs a Discover verdict only if one is picked. Mark finished and Use coffee… are in
  the card's ⋯ menu, along with Recipes and Brews (the Recipes / Brew Log tab filtered to that bag, `#/brew/recipes/bag-<id>`,
  with a ‹ Stash back button), Freeze… and Recommend a brew…. Stash cards use the shared freshness bar with a compact label. Freshness bars are coloured like ratings (`--rate-*`: resting amber → green, peak green, past amber → red; owner's choice 2026-12-18, an exception to the one-hue rule).
  Purchase and opened details and the person's notes are on the coffee page. Edit bag's dates each have a × (*Clear*, disabled while empty)
  (phones' date pickers often can't empty a date; `""` saves as null). Remaining =
  `amountG` − logged brew doses − `unloggedG` (set by "edit what's left",
  `POST /api/inventory/:id/remaining`; can be negative; kept when the bag size changes). *Use coffee* (`POST /api/inventory/:id/use` `{ grams, opId? }`: an `opId` already applied (`use_ops`, pruned after a day) answers without taking more (one used for another bag is a 409); a finished bag is a 409; both buttons disable while it runs; bag ⋯ menu and "Use some" by Remaining) adds grams to `unloggedG` and opens an unopened bag like `openOnBrew` (on the day written in `usedAt`, which carries the phone's offset); each use is also kept dated in `coffee_uses`
  (personal: `userId`, bag + name, grams, `usedAt`; a deleted bag keeps them with the name; `GET /api/coffee-uses`, `?who=` like `/brews`;
  *Usage history* (`UsageDialog`, bag ⋯ menu or a "Used N g" in the coffee page's timeline) changes or removes your own via `PUT`/`DELETE /api/coffee-uses/:id`, which move `unloggedG` by the difference; it reads `GET /api/inventory/:id/usage`: everyone's uses of the bag (names only with `sharing.insights`; own ones editable), dated corrections and `undatedG` (no entry), always adding up to `unloggedG`)
  so Insights can count it. "Edit what's left" is a correction: dated in `bag_corrections` (grams less, signed; undone via `DELETE /api/bag-corrections/:id`), never counted as coffee used. Sorting and
  search are client-side (`src/shared/stash.ts`: `BAG_SORTS`, `sortBags` with missing values last; *Last brewed*
  reads `lastBrewed`, which the Stash fills from the viewer's brews,
  `bagMatches` = every word must match); each tab's sort is a per-device pref.
- **Coffee words are data** (`catalog/coffee-vocab.json`, `GET /api/vocab`): roast levels (id, label,
  aliases, rest, peakEnd), species, processes, origins, tasting-note suggestions. Roast level is a list
  (`normalizeRoastLevel` matches aliases on save; unknown text kept "as entered"); process/origin
  are lists + Custom. Bags, Discover picks and blend components store `decaffeination` alongside
  `processMethod`. `separateDecaffeination` moves recognized legacy decaf labels into the separate field
  and keeps the original process when it was recorded. Brewlab exports preserve both fields. CoffeeJSON
  carries whole-bag decaf status. `settings.restWindows` = your overrides by level id (defaults from the vocab);
  `freshnessNote` uses the nearest level. Bags have `tastingNotes` tags (JSON array); imports and
  Discover adds split tasting-note text into tags; `tidyBags` (startup, restore) matches roast
  levels and moves a "Tasting notes: …" notes part into tags once. Tags feed `ratedCoffees` as notes.
- **Species and blends** (`src/shared/composition.ts`; owner's choices 2026-12-16): bags have `species` (vocab list + Custom; blank =
  unknown, never assumed Arabica) and, for a blend, `components` (JSON, two or more, ≤ `MAX_COMPONENTS`): each with name?, origin, process,
  variety, species, producer, elevationLow/High and an optional `pct`. `componentsProblem`: every component needs an origin or a name; shares are
  optional, all given = 100 (±0.5), some given < 100 (the rest "not stated"). A single origin has `components` NULL and keeps its own fields
  (one component left becomes them); a blend's own origin/process/variety/species/producer/elevation are `summaryOf` its components (each value
  once), so code reading one value keeps working. Counting code reads the lists (`originsOf`, `processesOf`, `speciesOf`, `bagVarieties`,
  `blendOrSingle`; an origin "Blend (several origins)" counts as a blend): Stash and Brew Log facets (Species, Blend), Insights' Your coffee
  (`byValue`/`coffeeValues`; subtitles count each brew once, "a blend counts under each") and What you rate highest, Taste groups, metrics
  (`bags_by_species_total`, `bags_by_blend_total`, …). Each component's values count once; percentages never weight ratings or grams. The
  bag editor's *Make it a blend* turns its fields into component cards; Variety (bag and component) is `ListTextInput` suggesting `varietySuggestions` =
  the Stash's own varieties (most used, their spelling) then the vocab's `varieties` (name, aliases, species; aliases find it, `suggestMatches`);
  roaster/producer/coffee name (bag editor, Discover's Add and Tried) and gear brand/burrs use `ListTextInput single` with `useUsedValues` =
  `GET /api/suggestions` (`ranked`; visible bags/gear, your own picks/tastings/avoids, the gear library; read-only, so not in `blocked()`); a blend
  shows `bf-blend-summary` (the `summaryOf` its components) above the cards (the shares line counts every card); the Stash card says
  `blendWords`, the coffee page lists components. The assistant sees and drafts both (shares only when stated; `checkAssistantDrafts`
  drops shares that don't add up, then components that still fail).
- Deleting a bag keeps linked recipes/brews (name kept, link nulled). Same for gear.
- Add-to-inventory dedupes on name + roaster.
- **Discover preferences are tags** (`src/shared/prefs.ts`, Discover → Your taste): `settings.prefs`
  = five sections (roasters, processes, roasts, origins, notes) × three lists — `prefer` / `avoid`
  (soft: prompt lines + `scoreCandidate` ±3 with a reason) and `exclude` ("Do not include", hard:
  the refresh drops a match). Tags `{id, label, on, words?}` can be switched on/off and removed;
  built-in ones come from `catalog/taste-defaults.json`, all off (the old always-leave-out presets
  keep their ids and words: cinnamon, coferment, funk, decaf, dark-roast, blends, robusta, smoky).
  A tag matches when one of its words (else its label or the label's singular) starts a word in
  its section's fields (`sectionText`: a roast tag never looks at tasting notes); exclude reasons
  check notes first. `migrateTastePrefs` moved the old ruleDefs/avoidRules/tasteQuiz/tastePrefs
  once (old keys left in the table); an old rule id (also in seed taste.json) switches on every short
  tag that now covers it (`OLD_RULES`). Built-in labels are one or two words. Suggestions offer to
  switch an exclude tag on, never silently. Switching a tag on (or adding it) switches the same word off in the
  section's other lists (with a toast); older clashes are flagged on the section. The avoid list (particular coffees)
  is a section of Taste; `#/discover/avoid` opens Taste there. *Reset preferences* (`POST /api/discover/prefs/reset`, asks
  first; Your taste and setup's Discover step) restores the defaults; running setup again doesn't.
- Discover refresh drops tried, avoided and already-stashed coffees, plus whatever switched-on
  "Do not include" tags match.
- **Discover candidates** (Refresh → Add candidate, `CandidateForm`) use the bag editor's coffee fields: autofill for coffee/roaster/producer,
  origin, process, species, variety (suggestions), elevation (`ElevationInput`), tasting notes as tags (stored as text). Candidates, the AI
  research output (`Candidate` in llm.ts, defaults when left out) and picks carry species/variety/producer/elevationLow/High and a blend's
  `components` (the bag editor's cards, `BlendFields` in Stash.tsx; `picks.components` JSON, `pickRow`; `coffeeWithComponents` makes the own
  fields their summary before matching, scoring and saving; one component's fields go on the coffee). Research seeds include queued
  components; the refresh result lists malformed fields, invalid elevation pairs and shares it leaves out. Board seeds save components.
  Bag and candidate forms submit both elevation bounds for API validation. Bag seeds preserve a lone component's valid pair together
  and keep invalid component ranges in notes. *Add to inventory* (`addToInventory`) puts them on the bag.
- **CoffeeJSON** (docs/COFFEEJSON.md; `src/shared/coffeejson.ts` read/write, `src/server/routes-coffeejson.ts`, `src/web/brew/CoffeeJson.tsx`):
  opened from the + menu on Recipes and the Stash (*Import CoffeeJSON…*, `add-coffeejson` → `fireAction("open-coffeejson")`, next to
  Import Brewlab JSON; also the empty Recipes card), never from inside the blank editors; follow the format's spec (1.x read, 1.4 written) and ask before departing from it; the one deliberate departure is grind conversion
  (owner's decision: the format defines none; Brewlab converts, always showing the sender's setting as written and labelling the result as
  Brewlab's conversion; microns never applied to a dial). `POST /api/coffeejson/read {text, langs, today}` (the device day must be a calendar date, else the server day is used) (links decoded per the format's
  transport rules, never fetched; the format's failure `kind`s; a damaged entry is skipped, said and doesn't count, the rest is read; MAJOR.MINOR gate, major 1) → `{ beans, recipes,
  tastings, generator, warnings }`; `CoffeeJsonFlow` lists coffees (bag editor drafts; `existing` = same name+roaster, not finished) and
  recipes (unsaved `RecipeEditor` drafts linked by `bean_ref`, else the only bean, never a guess). QR codes: `QrScanner` (live camera
  + photo, jsQR lazy-loaded, camera stopped on close); a hosted code (no `?d=`) is explained, never fetched. Coffee words map via `coffeejson` in
  catalog/coffee-vocab.json (data, validated); registry ids/aliases/labels from catalog/coffeejson-gear.json (CC0 copy, replace to update;
  library `coffeejsonId`s must be current ids). Grinder versions (`variants`, the editor's *Version*) compare with `versionMatch` (`src/shared/variants.ts`,
  also items files): two different stated ones are never the same grinder, one missing = used with a note, both missing = no note; a gear PUT without them keeps a grinder's, `[]` clears. Saved recipes/bags keep the element they came from (`coffeejson` column `{raw, base}`, never
  sent to the client: `fromCoffeeJson`); shares overlay only fields changed since opening (present wins, absent strips), else ride raw.
  `GET /api/recipes/:id/coffeejson`, `GET /api/inventory/:id/coffeejson?recipes&notes` (each only with `=1`; coffee only: never size, price, purchase/opened
  dates, ratings, notes). Every share is checked against the format's runtime schema (`catalog/coffeejson-schema.json`, a copy of the test fixture
  `coffeejson-1.0.schema.json`: replace both together; `shareable` + `src/shared/jsonschema.ts`, a small checker the tests compare with ajv):
  Invalid carried values are repaired or left out and listed in `leftOut`, keeping step translations aligned. Link and file use the same
  NFC-normalized document; shares return an error if the checked fresh fallback fails or the schema is missing.
  Source indexes keep extras on identified steps and blend items as they move. New or ambiguous entries are authored fresh.
  Older imports without indexes match unique unchanged entries. Notes-only prep and the legacy Finish cue are handled separately.
  A step's explicit kind stays unless its role changes. All read-only, allowed in the demo. Output must pass the format's schemas (`tests/fixtures/coffeejson`, ajv in
  tests; carried round trips the runtime schema). Broken values read by the format's Repairs table (`repair-vectors.json` in the tests): mL water = 1 g per mL (goes back out as mL), an amount of 0 or below = missing; a numeric grind setting = its text; unknown units = missing.
  Coffees: variety/species/producer/elevation ride on the origin item and `varietals` (species as varietals, owner's choice 2026-12-16: the format
  has none; `speciesWord` reads them back), a blend's components are the origin's items (`percentage` = share; shares failing `componentsProblem`
  are dropped on reading with a warning, kept in the notes), elevation goes out as `altitude` in metres (`altitudeOf`) and comes in from metres or feet (an altitude with only a top, or another unit, goes to the notes). Gear `coffeejsonId` (catalog field + gear editor *CoffeeJSON id*): grinders only for the same grinder and dial (`variants` = the versions the entry covers, gear editor *Version*: both stated and different = not the same grinder, one missing = used with a note, `variantMatch`; library ones filled while NULL, `[]` = cleared), brewers by family (size →
  `variant`); NULL = follow the library (`fillGearCoffeeJson`, startup/restore), `""` = none, kept.
- **Water recipes** (`src/shared/water.ts`, `src/server/routes-water.ts`, Water): base + volume
  + additives (amount + unit). GH/KH (ppm as CaCO₃) come from additive strengths that are **data**
  (`catalog/water-additives.json`: `ref` = what `amount` `unit` adds to `volume`; salts `calculated`
  from molar mass, products `published` with a source). An unpublished value is `null` → shown as
  "—", never guessed; only g↔mg convert. Library recipes `catalog/water/*.json` need an https source;
  `stated` GH/KH must match the computed value (±10%, `check:catalog` and `npm test`). Recipes
  (`waterId`, default) and brews (`waterId`, used) link to `water_recipes`; deleting a water keeps
  `waterName` (same as bags/gear). Seed: optional `water.json` (`{ id, library }` or full rows).
  **Concentrates**: a water with `concentrate=1` is a stock; other waters add it by g/mg/ml
  (`concentrateId` line → stock ppm × stock litres / total litres). One level only (a concentrate
  can't contain one), not brewed with directly, can't be deleted or un-flagged while a water uses it.
  Library concentrates (Barista Hustle's) are additives of kind `concentrate`, calculated from their salts.
- **Saving a brew** (`src/web/brew/brewQueue.ts`, `BrewQueue.tsx`): new brews go through `sendBrew(body, opId, uid)`, never a bare POST. The `opId` lives with the form
  (active brew, `useKeepForReload`); the server's `brew_ops` (90 days) answers a repeat, before any other check, with the brew already made (`repeated`; `changed` =
  the form was edited since, its date too, and the server put that onto the brew in the same transaction via `editBrew`), 409 when the brew was edited in the log
  since (`edited`: a late retry never overwrites that), 410 when it was deleted. `forUser` must be the person signed in (409 `otherPerson`: it stays queued for its own person).
  `repair: true` (*Save without what's gone*) drops only links that no longer exist. `GET /api/brews/ops/:opId` says whether a save got through (Discard asks it) and that the
  server keeps the ids: the queue waits when it's missing (rolled back to 0.22). `brew_ops` is in the JSON export; restore points ids of deleted brews at 0. A deleted gear id isn't
  given to custom gear again (`meta` `gear-gone:<id>`), so a waiting brew can't land on a namesake. `brewedAt` is saved in UTC. No answer (`unreachable`: network, timeout, 502–504) → kept in localStorage
  `brewlab.brewQueue.<uid>`, sent on open / focus / online / every 30 s; a refusal is kept with its reason. It isn't cleared on sign-out and only its person sees it.
  `getActiveBrew` drops an active brew after 3 h unless it's finished and waiting on the log form; the snapshot's `uid` keeps it from anyone else. A brew's `brewedAt`
  is the timer's finish (else the first Save). `tests/brew-ops.test.mjs`, `tests/e2e/offline-brew.mjs`.
- **What should I brew?** (`src/shared/brewnext.ts` rules, `BrewNext.tsx`; `settings.brewNext`: on, `lowCups` 2 (also the Stash card's low note), `lowDays` 7,
  0 = never): no AI, computed in the browser; a resting bag only when nothing else is ready; a bag of unknown size stops the stash-low note rather than being guessed. Only recipes there's enough coffee for; `usualDose` is shared with the Stash card's low note.
- **Gear care** (`src/shared/care.ts`, `src/server/routes-care.ts`, `GearCare.tsx`; tasks and starting intervals in `catalog/gear-care.json`): off by default.
  `settings.gearCare` is per person (`since` = when switched on, set by the server); owner's choice 2026-12-22: two `global` tasks set in Settings (grinders; brewing machines
  = espresso machines and drip coffee makers, never drippers), and `gear_items.care` per piece of gear = an override of its global task (left out follows Settings, both
  numbers null = off) plus added reminders (catalog suggestions such as backflush and descale, or `own-…` ids with a `label`), which come on top of the global one. Usage = every brew on that gear since it was last done (`gear_care` rows), else since the later of
  `since` and the gear being added. A gear PUT without `care` keeps it. Future-dated brews don't count yet; intervals are whole numbers. `useData().care` reloads with gear and brews, when Gear opens, when the app comes back to the front and from a tapped notification (`refreshCare`, latest answer wins). `tests/care.test.mjs`, `tests/e2e/gear-care.mjs`.
- **Notifications** (`src/server/notify.ts`, `src/web/Notifications.tsx`, sw.js `push`/`notificationclick`; owner's choice 2026-12-22): gear care by push (per device,
  `push_devices`) and email (`settings.notifications.email`, only with SMTP set up and an address on the account). `notifyDue` runs hourly: each person once a day from
  `settings.notifications.hour` (server time), one notice per task, count (`since`) and channel (`care_notices`). `notifyAfterBrew` (POST/PUT /brews, after the reply; never in the demo) sends what the
  brew got to its brews or grams unless `settings.notifications.when` is "daily" (owner's choice 2026-12-22: default "due"); days wait for the daily check. A failure is retried the next hour, whatever the daily hour (`meta` `notify-retry:<uid>`); a device that missed what another got is retried alone for a day (`push-missed:<device>` in `care_notices`).
  Push eligibility uses the session rule itself (`sessionLive`), and turning sign-in off takes signed-out devices off the list. `webPush` rechecks the address, reads only the status and ends after 15 s; logs carry a status or code only. VAPID keys are made on first
  use in secrets.json (`vapid`), so not in backups or exports; a device registered for other keys, or answered 404/410, is dropped. A push endpoint is an address the server
  calls: `pushEndpoint` (https, public, default port) and the `guardedLookup` agent; never log it, never return someone else's. With sign-in on a device only counts while its
  session lives; the app re-registers on opening (`usePushUpkeep`, `refresh`), except a device removed from the list. The payload is encrypted, and the VAPID contact is the
  repo's page, never the household's. A new kind of reminder goes through `notifyDue`. `tests/notify.test.mjs`, `tests/e2e/notifications.mjs`.
- **Insights** (`src/shared/insights.ts` pure functions, `src/web/insights/`): computed in the browser
  from the loaded brews and bags, plus Use coffee taps (`/api/coffee-uses`). Owner's choice 2026-12-17:
  `brewsMade` uses the brewer's `userId` and the person selected in Whose brews, including for `?who=`. Activity, ratios,
  streak and What you brew with (Setup tab) use those brews and their full doses. `cupsDrank` includes shared cups and excludes brews
  made for other people only. Coffee used, cost, ratings, coffee charts based on brews, Taste and Brewing use those cups.
  Grams use the person's share plus Use coffee taps where applicable. Household counts each brew once at full dose. The
  assistant's `brew_stats` uses the same split. Owner's choice 2026-12-17: chart marks open a shared `DrillSheet`
  (`FullScreen`) on tap, Enter or Space. The rank groups and date buckets carry the members used to draw the chart.
  The drill gives the period and count, includes Use coffee taps where applicable, and opens the brew or coffee page.
  Coffee used and spending can show per-period columns or running totals. A line's drill shows the selected day's contributions.
  Chart groups and text facets trim and fold case and show the most common spelling. Structured blends group by component
  values, with each brew or bag counted once per group. Free-text origins stay as entered. Charts are hand-built SVG/HTML, one hue `--chart-1` (exception, owner's choice 2026-12-16: the Coffee and Setup tabs' ranked charts switch Bars / Donut per section (prefs `insights.coffeeChart`, `insights.gearChart` (Setup's, kept under the tab's old name); `RankChart`/`Donut` in charts.tsx); donut slices take `--cat-1…8` in fixed order (the dataviz reference palette, validated for colour-blind separation on every theme's cards; light mode leans on the legend and Table view), `rankBy`'s folded Other is `--cat-other`; *Show all N* (`ChartCard showAll`, 2026-12-24; on every ranked chart that folds an Other and on What you rate highest past 12) gives every row its own bar, table row or donut slice, each slice its own colour (owner's choice 2026-12-24: `--cat-1…7`, then `--cat-9…25`, computed to be far apart and 3:1 on cards (theme.test.mjs), starting over past 24; `--cat-8` is too close to orange beside them); the button sits right under the rows, after Other (owner's choice 2026-12-24, over beside Table; by keyboard focus moves to the first row it opened, folding scrolls it back into view, and a card stretched beside a taller one keeps it under its own rows), slivers are widened toward 2 units but by at most 4% of the ring together (`ringShares`), each group's one keyboard stop is its legend row, and a share is its own rounded percent (`pct` in insights.ts, "<1%"), so labels may not add to exactly 100, kept per card until the app reloads; where a blend counts in several groups the slices are shares of the memberships (they add to 100%: `sliceValue`/`sliceBasis`, Other by its folded value) and the drill, hover/focus or the Table gives the share of brews/bags/coffee (`coverage`; owner's choice 2026-12-17), a legend names every slice in text colours and a focused/hovered slice shows in the middle)
  (from the person's accent via `palette()`: 3:1 on cards and chroma ≥ 0.1 (`chartBase`) — a muted accent is too low-chroma for marks;
  Copper's (the default) hand-tuned light #a85a22 / dark #cf7f3e), bars ≤ 24px with 4px rounded data ends, solid hairline grid on
  `niceTicks`, a hover/focus tooltip on every mark, and a Table view per card. Card grids are at most two columns with paired cards the same height (Overview: eight half-width cards in pairs — Brews per day + When you brew, Coffee used + Spent on beans, Cost per day + Average rating per day, Brew ratings + Brew ratios; Day/Week/Month sits with the period); an odd Setup card out is `wide`. **Cost of your coffee** (owner's choice 2026-12-16): `pricePerGram` = bag price ÷ size; Overview's *Cost per cup* tile = `costPerCup` (your
  share of each brew's coffee priced by its bag ÷ your cups; a brew you made for someone else (`share` 0) isn't your cup; taps aren't cups; the household's = full doses ÷ brews, guests included) and the
  *Cost of your coffee per day/week/month* card = `costTimeline` (brews' share + Use coffee taps); coffee without a price or size is left out
  and counted, never guessed. Running totals
  (`cumulative`: grams from cups and Use coffee taps, spend from bag prices on their purchase date) are 2px lines with a
  10% wash, a snapping crosshair (←/→ when focused) and the total labelled at the end. The top filter row (period) scopes everything;
  the Your coffee scope (brews or grams in the period / bags in the stash / every bag) and the What you brew with
  measure (brews / grams: `rankBy(…, weight)`) sit on their sections. Days are local; "all time" starts at the first brew or Use coffee tap.
  *Bags in your stash* (Coffee tab, `StashTable.tsx`): open and unopened bags as a table (*Archived* adds finished ones, pref `insights.stashArchived`; Freshness is the Stash card's `MiniFreshness` bar, none for finished or frozen bags, and sorts along it: resting, peak, past, by day within each (a column's `sort`)), columns picked per device (`insights.stashColumns`, `STASH_COLUMNS`; Coffee always shown; default Coffee, Roaster, Roast, Status, Left), any heading sorts (numbers highest first, missing values last) and its funnel filters (`ColFilter`/`passes`: picked values for text, min/max for numbers, from/to days for dates; `insights.stashFilters`; only shown columns' filters apply; the panel sits above the table so the sideways-scrolling table can't clip it); numbers from `bagStats`/`effectiveWindow`/`restState` like the coffee page and Stash. *What you rate highest* = `bestRated(…, 1)` per group (bag fields, coffee, variety split by `varietiesOf`, recipe, brewer, grinder,
  water) drawn as `DriverList` against the same brews' average (fewer than 3 cups paler); its recipe filter hides while rating recipes.
  **Tabs** (`#/brew/insights/<tab>`, `INSIGHT_TABS`/`InsightsTabs` in Insights.tsx, rendered by App under the title bar like Settings'; owner-approved
  2026-12-15): Overview (headline numbers, activity, running totals, rating/ratio charts), Coffee (Your coffee + What you rate highest), Setup (What you brew with:
  brewers, grinders, recipes, grind categories, waters, puck prep tools (`prepToolNames`: a brew counts under each tool, so always bars; next to Filters; owner's request 2026-12-29), accessories (`accessoryNames`, the same way), drinks, milks; owner's choice 2026-12-21, renamed from Gear: `#/brew/insights/gear` still
  opens it and is replaced by `…/setup`), Taste, Brewing. Switching tabs replaces the history entry (Back leaves Insights); the period and whose brews carry across tabs.
  Person views use their decorated log and their Use coffee taps. Gear and brew activity use full doses from brews they made.
  `decorateBrews(..., whole: true)` keeps one full dose per household brew and combines ratings and scale answers from its drinkers
  at the usual half-star and whole-stop precision. Household and other-person details are read-only. Bag spend, finished bags and
  the stash table follow stash visibility. The stash table always uses the signed-in person's brew log and settings.
  **Taste and Brewing** (`src/web/insights/Taste.tsx` `TasteSection view`, math in `src/shared/taste.ts`, owner-approved from a prototype, 2026-12-14)
  share their filters (`BREW_FACETS` less rating/tasted/went, no dates; pref `insights.tasteFilters`; the other tabs ignore them) and the weighting
  toggle (`insights.tasteWeight`: each cup / each coffee = mean of coffee means). A coffee = its bag, else its folded name (`knownCoffee`); a cup with
  neither is never counted as a coffee (`coffeesIn`, also Overview's KPI; `noCoffee` shown as "+ N cups with no coffee recorded") but by coffee averages
  on its own (`coffeeKey`, `Summary.units`; owner's choice 2026-12-15). Weighting changes averages only; scatters, distributions, the compass and
  correlations are per cup. Taste: *What stands out* (deterministic sentences, no AI: `scaleFindings` = |diff| ≥ 0.5 stop, 10+ answers and 3+ coffees a
  side, same sign under both weightings; `pairFindings` = |ρ| ≥ 0.3 over 40+; `FINDING`), taste profile (`comparisonOf`: 4.5★+ vs the rest (default) /
  top vs bottom quarter / 4.5★+ vs all; `MIN_RATED` 8, `MIN_GROUP` 3, ratings that don't split → a reason, no chart; per-scale difference `diffWord`,
  under 0.1 = "about the same"), rating per stop (`stopsOf`; dashed line at the filtered average; axis from ½★ when needed, `ratingFloor`; stops 1–5
  labelled), how answers spread (`distributionOf`; five slots always, dashed when empty; shades `DIST_STEPS` in theme.ts, tested apart on every
  theme; stop and share on the segment in `--dist-ink-N` (`palette().distInk`: text or card colour, else black/white, 4.5:1 on every theme)), scales by group (Average / Against all cups (diverging `--corr-pos/neg`); a column heading opens One scale across groups
  on it), scales that go together (always shown, right under scales by group; owner's choice 2026-12-15), one scale across groups (mean + IQR), compare two (First listed first, grey; difference = Second − First), the 5 × 5 compass (`compassGrid`;
  Cups / Avg rating / 4.5★+ share; summaries only from `MIN_CELL` 5 rated), over time (`overTime`, gaps null, n per period). Brewing: *What stands out* (`settingFindings`: |ρ| ≥ 0.3 with the rating over 40+, dropped
  if it points the other way within coffees), settings vs outcome (one grind chart first, full width, with a
  grinder + method picker or every grinder, then temperature, ratio, dose and brew time as a 2 × 2; days off roast and elevation (also left out of Brewing's What stands out and correlations) are the Coffee tab's
  *The coffee and how cups turned out* (`CoffeeSettings`, the period's cups without Taste's filters), owner's choice 2026-12-18; grind on its linear scale, `onDial`; optional centred = each cup minus its coffee's mean over the cups in
  view (`centredBy`; one-cup coffees and unrecorded cups left out and counted), and Spearman settings × outcomes (`spearman`: tied
  ranks, pairwise, `MIN_PAIRS` 25, null when one side is constant; always shown, owner's choice 2026-12-15). The viewer's own answers; unanswered = left out and counted, never 3; fewer than 3
  cups (by coffee: units) paler. Look follows the owner's reference images (2026-12-14): labelled pickers (`ChartCard controls`), small multiples in bordered panels, filled heatmap tiles, offset two-marker tracks, compass bubbles on the crossings, single-hue scatters (`Scatter mono`). Every mark opens a drill-down list of its cups (`DrillSheet`); a cup closes
  the list, waits for its history pop, then opens the brew (`useBrewDialogs`). Without any scale answers Taste says so and points to Brewing.
- **Search and filters** (`src/shared/filters.ts` engine; facets in `brewfilter.ts` `BREW_FACETS`/`BREW_DATES` and
  `stash.ts` `BAG_FACETS`/`BAG_DATES`; UI in `src/web/filters.tsx`): a facet reads one value or a list (tags);
  OR within a facet, AND across; date fields take local-day ranges (an item without that date is left out);
  `facetOptions` counts each value given the other picks and the search. A facet with one value and nothing
  picked isn't shown. Brews are filtered with their bag (`withBags`). The Stash's rest window is `restState`
  (today + `settings.restWindows`); Stash and Archive keep separate filters.
- **Items files** (`src/shared/items.ts`, `src/web/ItemsTransfer.tsx`; ways in: an item's ⋯ → *Export Brewlab JSON…* = `exportItem(kind, id)`, the item
  plus `linkedChoice` (a recipe's gear/water/coffee, a water's concentrates, a bag's recipes); the title bar's + menu → *Import from Brewlab
  JSON…* = `importItems()`; Settings → Data for everything; `ItemsHost` in App holds the file picker and sheets): `format: "brewlab-items"`, version 1, with
  `gear`/`waters`/`bags`/`recipes` in their editors' shapes plus `id` (to relink) and `catalogId`. `buildItemsFile` picks fields
  (bag history/price/rating/notes only with `personal`; never photos); `readItemsFile` refuses other files with a reason;
  `planImport` matches what you have (gear: library id, else type + name; water: library id, else name; bags: name + roaster;
  recipes: name + brewer); `runImport` saves new items in order through the normal API (library gear via `/gear/from-catalog`
  then PUT), relinking by the file's ids, and a link to an item not imported is dropped (name kept). All in the browser: no new
  endpoint. Tests: `tests/items.test.mjs` (two installs), e2e `items.mjs`. A new item field must be added to `FIELDS` there.
- **Brew page** (`#/brew/log/brew-<id>`, `src/web/brew/BrewPage.tsx`): read-only; the entry's top (`brew-details-open`) opens it
  (`useBrewDialogs().open`; someone else's log keeps the Details dialog). Rating, tags, sliders and notes stay in Details & rating
  (`brew-rate`), the brew in Edit (`edit-brew`, in the page's ⋯ menu), so the page has nothing to leave unsaved. App keeps each hash's scroll
  position for the session, so Back returns to the same place in a list.
- The Brew Log draws in batches (`BATCH`, `LoadMore`; the count per address is kept for the session so Back lands in the same place; printing draws all). Month counts stay whole.
  The flavour radar (`FlavourRadar.tsx`, from three rated scales) sits above the scales, or left of them on wide screens; both stay (owner's choice 2026-12-28).
- **Photos** (Brew Log's List / Photos switch (pressed buttons), per-device pref `log.view`; `PhotoLibrary.tsx`): one tile per brew photo of the brews the log
  shows (its search and filters apply), newest first by instant, by month (`byMonth`), the date and rating on each; a tap opens it large (`FullScreen`) with
  Newer / Older (←/→, a sideways swipe away from the Back edge) and *Open brew* (`afterDrill` closes it first, then `useBrewDialogs().open`).
  The viewer follows the photo (brew + file), not its place in the list, and reopens after a reload (`useKeepForReload("photo")`, owner's
  choice 2026-12-21); short landscape puts the photo beside its caption.
  `tests/e2e/photo-library.mjs`.
- **Duplicate** (every item's ⋯ menu; owner's choice 2026-12-29): opens that item's own editor as a new entry (`copyOf`), named by `copyName` (a bag and a brew keep
  theirs); nothing is saved until Save. What belongs to the one piece starts empty: date acquired and No longer used, a filter's packs (a counted one starts at a full
  pack), a bag's opened/finished dates and rating, a recipe's favorite, brew.link and place on the Aiden, a brew's date (today), rating, scales, tags, notes and photos.
  A duplicate of library gear is installed from the library, so it stays linked. A new item type needs `copyOf` in its editor and a case in `tests/e2e/duplicate.mjs`.
  Someone else's recipe keeps *Copy to my recipes* (`POST /recipes/:id/copy`), which saves at once.
- **Baskets and caps** (`src/shared/basket.ts`, `BasketSelect.tsx`; owner's choices 2026-12-29): a brewer's `baskets` (JSON `[{id, name, grams, fits, mode?}]`; NULL = follow the library,
  filled with `fillGearFilterFits`, which also takes the basket and cap words out of older copies' sizes; `[]` = none) and the one a recipe or brew used (`basket` JSON `{id, name, grams}`, NULL = not recorded).
  Any brewer can have as many as you like, each with its own filters: `fits` (null = never said, so any the brewer takes). The brewer's `filterFits` is then worked out from them on save (`fitsOf`), never edited apart.
  The editor (`useBasketFields`): without baskets a plain *Filters it takes* list and *Add a basket*; with them *Baskets and filters*, a group per basket. Offered on every brewer (owner, 2026-12-29: no list
  of which kinds may have them); nothing else asks about baskets until a brewer has some. What they're called is the brewer's own (`basketName`, the *Called* dropdown: the vocab's `basketWords` or Custom…; null = the
  usual word for its method, `basketNames`: an AeroPress has caps): `basketNoun`, plurals with `nouns`, one label for several brewers' with `useBasketLabels`. Never write "basket" or "cap" into the UI for one.
  An Aiden's are ordinary entries that also say how it runs with them (`mode` ss / batch, `aidenBaskets`); its hints name the filters listed under the basket (`useBasketFilters`): the picked basket's mode sets the profile's amounts and grind category (`inMode`), and another basket of the same mode keeps the water. `mode` is dropped on any other brewer. The server links
  a basket to its brewer's own by id, else by name (`basketValue`); renaming follows on recipes and brews, a corrected size only on recipes (a brew keeps the size it was made with, owner's choice 2026-12-29; `sameBasket` and Dialing in go by name), removing keeps the name (`followBaskets`), another brewer without
  a basket sent clears it. A brew starts with `startBasket` (recipe's, last on that brewer, its only one). More than `basketRoomG` (1 g, from VST's published range) over its
  size shows `BasketNote`: said, never blocked; advice never asks for more (`maxDoseG`). `withBasket` narrows filter suggestions to the basket's `fits`, and the picked filter follows the basket (`otherBasketOnly`). Another basket is
  another setup in Dialing in and trials, one not recorded counts as the same (like filters). Library baskets need `basketsSource` (the maker's page) and are never guessed (Suggest to the library asks for it, and leaves the baskets out without it).
  CoffeeJSON: the `basket` role, label = `basketWords`. `tests/baskets.test.mjs`, `tests/e2e/baskets.mjs`, `tests/e2e/basket-sections.mjs`.
- **Puck prep** (`src/shared/puckprep.ts`, `PuckPrep.tsx`; owner's design 2026-12-29): recipes and brews have `puckPrep` (JSON `[{step, id, name}]`, NULL = not recorded): a list in the person's own
  order, each row a step (the vocab's `prepSteps`, or Custom… with a name) beside its gear (None until picked, never filled in), dragged by its handle or moved with the arrow keys (`useDragRows` in
  dragRows.tsx, shared with the filter stack). A step can come twice; another order is another prep. `prepMethods` = espresso; other methods save none. A step's picker (`prepTools`) has its own kinds
  first, then the other puck prep tools and types of your own. Gear is an accessory (`type: "other"`); renaming follows, deleting keeps the name (`followTool`). A brew starts with `startPrep` (recipe's,
  else last on that brewer); the timer shows it before Start. Puck screens stay coffee filters. Another prep is another setup for trials and a change in Dialing in; one not recorded counts as the same.
  It sits right above the steps everywhere (owner's choice 2026-12-29).
  CoffeeJSON has no field: a `Puck prep: ….` notes paragraph, read back only when Brewlab wrote it. `tests/puckprep.test.mjs`, `tests/e2e/puck-prep.mjs`.
- **Accessories used** (`src/shared/accessories.ts`, `AccessoryFields.tsx`; owner's design 2026-12-30): recipes and brews have `accessories` (JSON `[{id, name}]`, NULL = none recorded), a record only: never another
  setup in Dialing in or trials, not in the advice, not on log cards. The section (above puck prep) shows once there's an accessory to pick; puck prep tools aren't offered (`usableAccessories`, by the vocab's
  `prepSteps` tools and their group). A brew starts with `startAccessories` (recipe's, else the last brew's on that brewer, less what's retired or deleted). Renaming follows, deleting keeps the name (`followTool`).
  Insights → Setup's Accessories chart counts a brew under each (always bars); `accessory` facet in `BREW_FACETS` (Log filter, metrics). CoffeeJSON leaves them out and says so.
  `tests/accessories-used.test.mjs`, `tests/e2e/accessories-used.mjs`.
- **What a new recipe starts with** (`starts` in catalog/brew-vocab.json): coffee, ratio and its one step by method (espresso 18 g at 1:2, or its basket's size), until the amounts or steps are touched (`starter`, kept through a reload);
  Log a brew takes the ratio. Methods left out start at 20 g to 320 g / the default ratio.
- **Accessories** (`src/shared/gear.ts`, `Accessories.tsx`, `GearOwned.tsx`; owner's choices 2026-12-28): `gear_items` of `type = "other"` with a `kind` (types are data: `accessories` in
  catalog/brew-vocab.json, matched by alias on save, else your own text; `group` = one heading for several), `url` and notes (`details`). A record only: never in recipes, brews or their
  charts, no library, no rating. Care counts days only. An old "Other" item without a kind can still be made a grinder or brewer; one with a kind can't change type. Grinders, brewers and
  accessories have `acquiredDate`, `price` (household currency) and `retiredDate`, filters the first two (`OwnedFields retire={false}`; opened by `#/brew/gear/filter_<id>`) plus `packs` bought since (JSON `[{date, price}]`, from *Add a pack*, whose `opId` makes a retry one purchase (`pack_ops`), removable in the editor; not in items files). Filters are used up (owner, 2026-12-29): `filterSpendEvents` counts every pack as spending over time, and they're never in `gearCost`: a PUT without them keeps them, items files carry them only with personal details.
  Retired gear (`inUse`) is folded away in Gear, has no care reminders and isn't offered for anything new (`offered(list, …picked)` keeps the one already picked); a new gear picker uses it.
  Insights: `gearCost` (Setup: gear in use, any period) and `gearSpendEvents` (Overview's spending chart: Coffee / Filters / Gear / All, retired included, by date acquired); without a price or date =
  left out and counted. The assistant sees and drafts all of it (`accessoryKinds` in the snapshot); a price it looked up needs `priceSource`, a page the search returned, else it's dropped (as is one with no page unless the person wrote the amount: `saysAmount`), and the draft says
  it isn't what was paid. *Apply all* (Assistant.tsx `applicable`) saves every change Apply would, one per item. What a reply offers is cards under its bubble
  (`.assistant-offers`, owner's choice 2026-12-28): one each with short Review / Apply / Confirm buttons side by side along the bottom, whose `aria-label` says the rest; one filled button per card, or only *Apply all* when it shows. `tests/accessories.test.mjs`, `tests/e2e/accessories.mjs`.
- **Milk drinks** (`src/shared/drinks.ts`, `DrinkFields` in Drink.tsx; owner-approved scope 2026-12-21: drink + milk amount + milk type, no
  steaming timer, foam scales or latte-art scores): recipes and brews have `drink`, `milkG`, `milkType` (text). The words are data
  (`catalog/brew-vocab.json` `drinks` (label, aliases, `milk`, a typical `milkG` shown only as a hint, never filled in), `milkTypes`,
  `drinkMethods` = espresso, moka); saving matches aliases to the list's spelling ("oat milk" → Oat), keeps other text as typed, and drops all
  three for a method that isn't a drink method (`drinkValues` in routes-brew.ts: the item's method, else a brew's recipe's, else its
  brewer's `defaultMethod`; Log a brew sends its recipe's method and no drink while its fields are hidden, and the form resolves the
  method the same way). No method known at all (no brewer or recipe left) keeps what was recorded, and a recorded drink counts wherever
  one is (owner's choice 2026-12-21); 0 g milk is saved as no amount (owner's choice 2026-12-21). A drink left from before a method or
  brewer change says saving clears it (`DrinkFields`). The fields show only for drink methods; milk shows for a milk
  drink, a drink of your own, or milk already recorded (`hasMilk`); picking a listed drink without milk (Espresso) clears and hides the milk,
  and a milk drink (or your own) picked again in the same form brings it back (owner's choice 2026-12-21). Recipe editor, Brew setup (persisted with the active brew) → Save to Brew Log,
  Log a brew / Edit brew (prefilled from the picked recipe; another recipe replaces values still as the last recipe left them, never
  ones typed), Re-brew (`planFromBrew`), *Save as a new recipe…* from a trial. A recipe PUT without them keeps the recipe's; copies keep
  them; they're in the duplicate check and items files. Shown by `drinkWords` on the log card, brew facts, the brew page's Brewed with, recipe card and the photo viewer;
  `drink`/`milk` facets (Log, Insights' Taste filters, metrics). The advice prompt says what it was made into and to judge the shot; the
  assistant's briefs, brew/recipe drafts and `brew_setup` carry them. CoffeeJSON: a `milk` addition (amount in grams, note "Latte, Oat milk"); reading takes
  the first milk addition of an espresso/moka recipe into milkG and, when a note part is one of the lists', milkType and drink (`milkTypes`,
  `drinks` in ReadContext; words of your own come back from Brewlab's "<drink>, <milk> milk" note; a fresh share writes "Brewer default" as
  the brewer's method; a milk addition said in full by the fields isn't repeated in the notes; a drink without milk goes out as a `Drink: X.` notes
  paragraph (owner's choice 2026-12-21: the format has no drink) and comes back from it); a carried element's milk changes only when the milk changed (`RecipeBase.milk`), in place on the first milk addition (only the amount
  or the note that changed; its temperature and every other addition stay), and a notes edit doesn't send the paragraphs reading made
  from structured members (`GENERATED_BLOCK`, like the prep steps); a person's own `Drink: …` note is never stripped.
  Also: recipe search and the Recipes Drink / Milk filters; the assistant's search_brews (`drink`, `milk`) and search_recipes; Apply is
  withheld (`needsReview`) for a drink on a method that isn't a drink method, and for a method/brewer change that would clear a saved
  drink (the chat says so); Recommend a brew may suggest a drink (`BrewRecipeOut`, the
  prompt lists the drinks with their typical milk; `drinkValues` applied); Insights → Setup's Drinks card (every brew: its drink, else what its method makes, `drinkKind` over the
  vocab's `methodDrinks`: filter coffee, cold brew, Turkish, black moka; an espresso without a drink or milk = Espresso, also in the drink facets, search, metrics and the assistant (`drinkOrEspresso`), never saved on the brew (owner 2026-12-27); hidden under two kinds; owner 2026-12-27) and Milks card (among milk drinks, shown once one is recorded; a brew with a recorded drink counts even when its brewer isn't visible to the viewer); the Grafana "Milk drinks" row (`none` left out); the timer's summary (`timer-drink`);
  seed files (`seedDrink`). The demo history (`demo/history.mjs`) adds a Bambino, a flat white recipe and espresso drinks; six milk drinks
  get the drawn cup photos in `demo/photos` (`PHOTOS`): the online demo links them in the template and serves exactly those files
  read-only before `blocked()` (only the files `PHOTOS` lists), `screenshot-data.mjs` uploads them through `/api/brew-photos`.
  `tests/drinks.test.mjs`, `tests/e2e/milk-drinks.mjs`.
- **Brew Log's other entries** (`LogExtras.tsx`; owner's choice 2026-12-29): added caffeine and Use coffee show between the brews as short rows (`useLogExtras`, also in
  someone else's log, read-only), a tap edits (`CaffeineDrinkDialog`, `EditUseDialog`), ⋯ duplicates (`copy`, dated now) and deletes. A use may carry `usedAt` when taken (else now). Never counted as brews; search and the date range find them, the *Entry* filter (`LOG_FACETS`: Brew / Caffeine / Use coffee, only there once there are such entries) picks them, any other filter leaves them out, one bag's log
  has its uses. A new one is always your own: saved from someone else's log, it opens yours. Their dialogs are kept through a reload (`ExtraDialog`, kind `log-entry`; a bag's
  `bag-use`) with the `opId` of what was sent (`useOp`), so a retry after a lost answer never saves twice. `tests/e2e/log-extras.mjs`, `tests/e2e/audit-fixes.mjs`.
- **Brew Log is a journal** (`byMonth`, `BrewEntry` in BrewLog.tsx): month groups, a date block, the coffee as title (the recipe on a
  coffee's page), notes in full. **Scales** (the UI's "How it brewed" / "Flavour"; stored as `brews.sliders` / `brew_drinkers.sliders`, JSON `{id: 1–5}`, 3 = the middle,
  each drinker's own like `tasteTags`): data in `catalog/brew-vocab.json` `sliders` (`low`/`high` words, `middle`, `kind` dialIn | flavour,
  `target` middle | high, `lowLeans`/`highLeans` → For next time's `leans` like taste words (`offTarget`, `leansOf`), `retired` = shown on old
  brews, not asked); words per stop are `stepWord`; `SliderFields`/`SliderDots` in Advice.tsx. Forms put the scales right after the stars; lists use `SliderDots compact` (one line of `stepWord`s). Dialing in's scatter and compass dots are coloured by the cup's rating (`rateColor`: `--rate-0…4`, 1★ red → 5★ green, per theme, 3:1 on every preset's cards and `--surface-2` (theme.test.mjs); unrated = hollow; owner's choice) — an exception to the one-hue chart rule (the other: correlations, `--corr-pos` = the chart colour (Copper's for a grey accent) and `--corr-neg` = its opposite hue (`oppositeHue`), each 3:1 on cards, owner's choice; heatmap tiles mix their colour into the card by strength, at most 55%, so the number on them stays in the text colour); Insights' Brew ratings columns and Average rating per day/week/month use the same `rateColor` (charts.tsx; `ColumnChart` `color`/`top`).
- **Ratings are half stars** (0.5–5, step 0.5; `ratingSchema` in schemas.ts, stored as-is in the INTEGER columns).
  `Stars` input: each star has a left (x.5) and right (x) tap zone. Display with `fmtRating`; Insights shows half
  columns only once a half rating exists (`ratingCounts`).
- **Roaster’s tasting notes** use the linked bag’s advertised notes. The brew saves the labels and
  each drinker saves their own optional 1–5 scores. A brew from a bag without notes saves `[]` (notes added later aren't offered on it). Insights averages answered notes within each cup,
  then averages drinkers within a household brew before applying the usual cup or coffee weighting.
- **Caffeine estimates** (`src/shared/caffeine.ts`) are shared by the Brew Log, Insights, the assistant
  and metrics. Each drinker gets an equal share. Daily totals use the server’s configured time zone.
  The linked bag provides species, blend shares and decaffeination where available (components with a 0% share don't count;
  the bag's name guides only components without their own decaf status, owner's choice 2026-12-21). An explicit
  decaffeination value takes precedence over name-based inference. The numbers (mg/g per species, decaf, extraction)
  are data: `caffeine` in catalog/coffee-vocab.json, with sources; `estimateCaffeineMg` takes that model.
  A species or variety measured apart (`species[].source`, `varieties` with a required https source: e.g. Eugenioides, Laurina) replaces
  the species value when the bag or blend component names it (several varieties averaged, unknown ones at the species value); never add
  a value without a measurement to cite (a seller's own claim isn't one).
  **Drinks you didn't brew** (owner's request 2026-12-29): `caffeine_drinks` (personal: name, mg, `drankAt`; `/api/caffeine-drinks`, `?who=` like `/brews`), added from the Brew Log's + (*Add caffeine…*; owner's choice 2026-12-29, not on Insights)
  and changed from a day's list in Insights. `drinkCups` turns them into cups for the caffeine totals only (Insights, after saving a brew, `caffeine_intake`, metrics); never pass them to anything about brews, coffee used,
  cost or ratings. The mg is always the person's, never guessed; the assistant's `add_caffeine` action takes it from them, their photo or a page its search found, and its `opId` makes a retry add nothing twice. `tests/caffeine-drinks.test.mjs`, `tests/e2e/caffeine-drinks.mjs`.
- **How much did you drink?** (owner's choice 2026-12-26: an amount in ml or oz, any brewer): `drankMl` on `brews` and `brew_drinkers`, each drinker's
  own like `tasteTags`; null = all of it, or an even share. `DrankField` (Drank.tsx) shows from `settings.largeBrewG` grams of water (default 600), and for any
  brew with other drinkers (owner's choice 2026-12-26); null = never. An answer already given always shows. `drankShares` turns it into `drankShare` against `beverageMl` (water less `caffeine.keptWaterPerGram` × dose).
  The brewer can enter it for everyone (`DrankAmounts` with *Split evenly*, `drinkerMl` = ml by person id on a brew POST/PUT; the edit form sends only changed ones, so a
  drinker's own correction isn't undone); a drinker changes only their own.
  Only caffeine uses it (`caffeineShareMg`); `share` (coffee used, cost, cups) is unchanged. Amounts under what the brew makes: the hint says about how much
  wasn't drunk (nobody's caffeine). `tests/e2e/how-much.mjs`.
- **Deleting a recipe from the Aiden too** (`POST /api/aiden/recipes/:id/delete`): the Aiden goes first, and the recipe is read again around each call to Fellow: edited meanwhile = 409, the edit is kept (`goneThere` when the Aiden's copy is already deleted).
- **Guests** (owner's choice 2026-12-31): `brews.guests` = how many (no names, at most `MAX_GUESTS`), `guestMl` = what they had together (null = even shares). Set in
  `WhoDrank`, with sign-in off too; only the brewer changes them, a duplicate or re-brew starts with none. They can't rate, and their caffeine is nobody's. Each counts as one
  person in `share`; `usedShare` = your share plus, on your own brews, your guests'. Coffee used, cost over time and what a bag gave use `usedShare` (`gramsOf`, `coffeeBrews`);
  cost per cup, a serving and caffeine use `share` / `drankShare`. Just for guests = `brewerDrank` 0 with nobody else ticked. Grams count "brews", never "cups", since they include guests'. In someone else's log `peopleLine` names its owner, not you. `tests/e2e/guests.mjs`.
- **For next time** (brew improvement suggestions; `src/shared/suggest.ts` rules, `src/server/advice.ts`,
  `src/web/brew/Advice.tsx`): brews have `tasteTags` (each drinker's own; `brew_drinkers.tasteTags`) and
  `processTags` (the brewer's), JSON tag lists, plus `timeline` (planned vs actual step starts from the timer).
  Words and rules of thumb are data: `catalog/brew-vocab.json` (`taste`/`process` words with `leans` → `leans`
  causes with `changes`: automatic grind amounts,
  temperature Δ°C, dose or water %, and technique text), validated in
  catalog.ts and `check:catalog`. `settings.brewAdvice` (per person, off by default): `when` "off" (rated below
  `belowRating` or a tag leans somewhere) / "always", `useAi`. `makeSuggestion` → AI (`adviseBrew`, no web search;
  `checkAiAdvice` keeps the AI-selected grind target within the dial and operating limits and checks direction against the brew feedback and rejects outsized moves) else rules; stored in
  `brew_suggestions` (brewer only; status new → applied/dismissed/kept/declined). Advice proposes one variable at a time.
  `bracketAdvice` can propose an intermediate value when the brewer's scale answers straddle the target across comparable
  brews with only one measured variable changed and the recorded pours are comparable. Brew setup's banner =
  `GET /api/recipes/:id/suggestion` (the latest brew of that recipe); Apply fills fields only and the saved brew
  carries `suggestionFrom` → `followUp` after checking the recorded setup. Re-brew carries the recorded
  grind and pours. Confirm technique trials in the log. The Brew Details follow-up also evaluates
  later ratings from the same taster or tasters. *Save to recipe* (owner's choice 2026-12-21) writes only the tested change onto the recipe as it is
  (`recipeEditsFromTrial`: grind by the trial's step, never the dose/roast-adjusted setting; temperature; the tested ratio at the
  recipe's own amounts; a technique into the notes; on an Aiden the change goes into its settings (`keptProgram`; pulses are a setting, not a note), with the steps and temperature that follow) and lists each field before → after, applied by the server in one transaction with marking the trial kept (`POST /api/brews/:id/follow-up/keep`
  with the edits shown: a stale preview or a repeat is a 409, nothing saved); *Save as a new recipe…* opens `RecipeEditor` with the whole
  brewed setup, coffee and pours (also without a recipe of yours). A trial counts only if the setting moved from the earlier brew as suggested. The follow-up's technique confirmation is stored (`brew_suggestions.techniqueTried`). Tag facets (`tasted`, `went`) are left out of metrics (free text).
- **Brewers that brew by themselves** (gear `automatic`, "Brews by itself" in the gear editor; owner's choice 2026-12-25): drip machines (library `batch-brewer` entries; a new brewer follows its kind, `AUTOMATIC_KINDS`;
  `fillGearAutomatic` fills NULLs from older installs and exports). Not tied to the grind category, and not the OXO Rapid Brewer (steeped and pressed by hand: it keeps the timer). Brew setup leaves out the pours, step timing and a
  temperature the recipe doesn't have; Ready to brew (and a draft's Brew now) opens phase `machine` (`MachineBrewScreen`, MachineBrew.tsx): what to do, the recipe's other steps (`machineSteps`: prep first, and a fill step's label only when it says more than "fill and start"), an optional count-up time that goes in the
  log. No timeline, and no way to the step timer (owner, 2026-12-27: the machine pours, so a pour timer makes no physical sense; *Brews by itself* is the setting for a brewer marked wrongly). Every way back from it (button, title, gesture) goes to Brew setup, asking first while it counts (owner's choice 2026-12-25; the Aiden's screen, phase `aiden`, goes back the same way). Advice, the assistant (`brewsByItself`) and Recommend a brew suggest no pouring techniques. A brewer with `profiles` uses its own flow instead. `tests/automatic.test.mjs`, e2e `machine-brew.mjs`.
- **A recipe for a Fellow Aiden is its brew profile** (owner's choice 2026-12-25: one thing, never a recipe plus a profile; it must fit all of the Aiden's limits). `aidenProfile`
  is only how it's stored (Fellow's shape + link/device state), always saved with the recipe. `asAidenRecipe` (src/shared/aidenfit.ts) gives the recipe as the Aiden brews it: water on the dial, a half-step ratio
  the basket takes (`aidenRatios`), coffee from those, `method` from the basket, steps and `tempC` from the program (`withProgram`; title = the recipe's name), and `notes` = what had to change. `recipeProgram`
  (aiden.ts) keeps the saved program when only the dose or temperature changed, and makes a new one when the pours did. In the editor, brewer = Aiden swaps the ratio card, temperature, category and steps for `AidenAmountFields` /
  `AidenProgramFields` (Hot / Cold brew), lists the notes (`AidenFitNotes`) and offers *Save recipe* and *Save and send to Aiden* (`save-send`). `AidenSendSheet` only sends: by itself (`auto`) when there's nothing to decide,
  and a recipe that had to be fitted is shown first and saved as sent. Nothing is changed until saved or sent. Don't bring back a separate profile form, row or "Make it fit".
  **This is the pattern for every brewer with profiles** (owner's choice 2026-12-25): a new `PROFILE_FORMATS` entry gets its own settings in the recipe editor in place of the standard recipe fields, limited to what that brewer takes, and *Save and send to <brewer>*. The UI says recipe or settings, not "profile" (except the Aiden's own Cold Brew profile and what's on the machine).
- **Brewing on a Fellow Aiden** (owner's feedback 2026-12-25; `AidenSetupCard`, `AidenBrewScreen`, `AidenWaterNote` in AidenProfile.tsx): for a plan
  whose brewer takes Aiden profiles, Brew setup shows where the profile is instead of the pours, its main button is *Send to Aiden* / *Update on Aiden* until
  `onAiden`, and the phase `aiden` (what to do at the machine; persisted like setup) takes the timer's place (no way to the pour timer, owner, 2026-12-27); logged with
  no timeline. Water amounts the dial offers = `settings.aidenWater` (per person: ml | cups, own ranges, ml per cup; defaults in `src/shared/aidenwater.ts`,
  not published by Fellow; ml = 150–450 by 10 and 500–1500 by 50, read off the owner's Aiden 2026-12-27; cups 1–10 by ½, 3 = the single-serve basket's most): the basket is picked right under the brewer in every form (`AidenBasketPick`; owner's choice 2026-12-27: it's the dripper; the filter comes next), the amounts further down; Brew setup picks them like the recipe editor (`AidenAmountFields`, `weighed`; owner's choice 2026-12-25: water and ratio dropdowns, no locks or quick ratios), starting from amounts it can do (`begin`, `aidenMoved` says so). The coffee is filled in but can be typed over: water and ratio (what the Aiden is set to) stay, `aiden-weighed` says what it will ask for. The assistant and Recommend a brew get `aidenWaterText` + `aidenBrewText`; the assistant's `brew_setup` mirrors this card (`aidenSetup` in assistant-tools.ts: change both together) and Brew setup's focus sends `aidenBasket`/`aidenRatio`/`aidenPulses`. The coffee page's Next cup passes `programmed`/`automatic`/`aidenWater` to the rules like `adviceInput` (`fitBracketToAiden` is shared), and Log a brew's method follows the basket its water needs. **Baskets** are picked before the water (`AidenBasketField`, recipe editor and Brew setup; owner's choice
  2026-12-25) and each has its own amounts (`basketRanges`; `mlBatch`/`cupsBatch`; no amount is on both by default, owner 2026-12-27). Fellow's profile holds neither basket nor water: the grind category says which (`basketOf`: batch = batch,
  else by water), so the mode isn't stored; which basket is (`basket`, **Baskets and caps**); Brew setup's pick is `aidenPick`; `basketAt` uses the other basket when only that one has the water. Own lists can overlap; a batch of an amount both have gets the same pulses for both baskets
  (`eitherBasket`/`bothBaskets`: which the Aiden runs there is unknown). The grind category is pour-over /
  batch (`BASKET_METHOD`, Fellow's grind guidance), the batch basket takes 82.5 g of coffee (110 g cold; `maxDose` by basket, never by water; a recipe over it keeps its water and gets a weaker ratio, owner's choice 2026-12-25; Fellow's guide), and `AidenBrewScreen` names the basket, filter, shower-head dots and vessel.
  **A brew keeps what it ran**: `brews.aidenProgram` (the profile fields only; `ranProgram` checks it and drops a bad one, never the brew). **Edit brew / Log a brew** (`BrewForm`; owner's choice 2026-12-27) use `AidenBasketPick`, `AidenAmountFields` (`past`) and `AidenProgramFields` (`logged`) instead of the ratio card, temperature and pours; what's set there saves `aidenProgram`, `steps` (`aidenPours`), `tempC` and `method` together, an untouched brew sends none of them, and a log without a program says nothing until you add it (`tests/e2e/aiden-log.mjs`). Re-brew and trials start from it (`aidenBasis` in ScaleDialog; owner's choice 2026-12-25); older logs fall back to `ratioRan` and `pulsesLogged`. A typed temperature is `tempSet`, not "differs from the recipe's": the other basket can have its own. Dialing in compares pulses (`programWords`).
  **One program per brew** (`programFor`; owner's choices
  2026-12-25): the recipe's usual profile with this brew's ratio (`ratioPick`, from the dropdown or a dose trial, never from the coffee weighed; `ratioRan` reads a logged brew's), temperature (the first pulse of the basket in use; the other phases move with it) and a trial's pulses. The same program is previewed, sent, shown at the machine
  (`AidenRun`, persisted with the active brew) and logged (`aidenPours`: bloom from water ÷ profile ratio, no grams in labels), so never read the recipe's or profile's own temperature or steps for an Aiden's log. Sending another one changes the
  profile on the Aiden and keeps the usual one in `aidenProfile.oneOff`: the next brew's main button puts it back, *Save to recipe* or a plain save clears it, copies and items files take the usual one. Amounts
  (`aidenAmountsFor`): over the coffee limit or the 1.5 L tank, nothing goes to the machine (Log brew stays). Another basket than the recipe's: `method` and the grind move to that basket's range
  (`settingForMethod`). For next time on an Aiden: a dose or water change becomes the coffee for another half-step ratio at the same water (`aidenRatioTrial`), sent as this brew's ratio, so its bloom moves with the coffee (`sameTrialPours` `movesDose`); a technique is a number of `pulses`, judged by what was poured. A shared
  recipe's brew.link is left out while it's older than the settings. Without a Fellow account Ready to brew stays the main button and the program is listed to enter by hand. Cold brew is
  the Aiden's own profile: nothing is sent, and it has no temperature in the editor or setup (the log takes a measured one). Advice for it is `programmed`: no hand techniques. Tests: `tests/aidenwater.test.mjs`, `tests/aidenfit.test.mjs`, e2e `aiden-brew.mjs`, `aiden-log.mjs` (same setup as `aiden.mjs`).
- **Sync with the Aiden** (owner's choice 2026-12-30: two-way; `src/shared/aidensync.ts`, `machineProfiles` in fellow.ts, `GET /aiden/profiles`, `POST /aiden/import`, `POST /aiden/recipes/:id/pull`,
  `AidenSync.tsx`, `tests/aidensync.test.mjs`, `tests/e2e/aiden-sync.mjs`): `readMachineProfile` reads what Fellow lists (folder / `isDefaultProfile` → yours | drops | fellow; a null interval with one pulse is
  fine; type 1 = the Aiden's Cold Brew → a `coldbrew` recipe without settings). `RecipeAiden.onMachine` = what the Aiden had when both were last the same (set by send, import and pull; `movedOn` keeps it when the
  recipe changes), `source` = the profile it was made from. `syncState` compares the three: same / aiden / brewlab / both (also when unknown). Only the person decides: a pull needs `expect` and `ifUpdatedAt`, a send looks at that Aiden first (`profilesOnDevice`; can't look or can't read it = nothing sent), a send over
  a change on the Aiden is a 409 with `onAiden` until it's sent back as `overwrite` (the one that was seen). One write per profile at a time, whoever sends (`writing`). A pull that has to change the water lists it (`waterMoves`). A lost create is linked by its settings (`recipeOnMachine`), and a recipe whose brewer isn't an Aiden is left alone. *Ready to brew* waits up to 3 s for the look (`checking`). **Fellow's own (`fellowsOwn`: a Drop, a built-in one) is never written to or shared**: changing how one
  brews (owner's choice 2026-12-31) asks and saves a copy, the original staying: the recipe editor (`copyForChange`; the copy's name is free here and on the Aiden, `takenNames`: names are unique there), Brew setup's send (`changesFellows`, `onCopied`: the brew becomes the copy's), a better trial (only *Save as a new recipe…*; the
  server refuses the keep). What the Aiden doesn't run (grind, notes, coffee, amounts at the ratio) saves on it, and *Save and send* is only offered when the profile or name isn't what's there (`nothingToSend`; put back = not stale). One changed by an older app is created as the person's, and the send sheet renames the recipe “… (mine)” first (`ownName`; not if it was renamed). Fellow's can then be added again (`recipeOnMachine`: `source` counts only while the recipe's usual settings are still Fellow's, as after a change for one brew). **Deleting** (owner's choice 2026-12-31): `POST /aiden/recipes/:id/delete` (`AidenDeleteSheet`, a switch, off) takes the
  person's own profile off the Aiden first, then the recipe; a change there is shown before (`seen`); never Fellow's own or one another recipe is linked to; never by the assistant. **Opening one asks** (owner's choice 2026-12-31): `AidenKeep` (`AidenKeepCheck` looks itself) in the recipe editor, Brew setup and Log / Edit brew: any difference → which one to keep, once per opening, Back = later; never for Fellow's own, and a logged brew never changes. Listing only happens there (`useOnAidenNow`, a list up to 10 s old), in the sync screen and before a send. A Stash bag is offered (`bagForProfile`), never linked by itself.
- **Fellow Aiden profiles** (`src/shared/aiden.ts`, `src/server/fellow.ts`, `src/server/routes-aiden.ts`,
  `src/web/brew/AidenProfile.tsx`, docs/AIDEN.md): shown only while a visible brewer has `profiles` = `AIDEN_PROFILES`
  (gear column + catalog field, `PROFILE_FORMATS`; brewers only; a gear-editor select; `fillGearProfiles` fills
  library-linked brewers once; a restore fills only exported rows without a `profiles` key, an explicit null is "none"). A recipe keeps `aidenProfile` (`RecipeAiden`: Fellow's fields only via `cleanAidenProfile`,
  `link`, `deviceId`/`deviceProfileId` (stripped from others' recipes), `fromRecipe` = `recipeFingerprint` when filled,
  `stale` once a profile on the Aiden (linked or `linkPending`) changes, `linkPending` = on the Aiden but no link yet, `deviceName`,
  `gen` = which profile it is: new when one is added or added again after removal, kept through edits). Anything from outside
  (browser, brew.link, assistant) is read by `readAidenProfile` first: raw types as they are (no "false" → on, no missing
  switch → off), only `AIDEN_PROFILE_TYPES` (0, hot; cold brew refused). `aidenFromRecipe` maps a recipe and says what it
  changed (`notes`): `aidenSteps` = pours are steps whose water target rises (stir/wait/Finish/prep are
  cues, left out and named); bloom = first pour named bloom or ≤ half the water when more pours follow; pulses = the
  rest, average gap; snapped to `AIDEN_LIMITS` (pulses 1–60 s apart, Fellow's documented range), each move said, plus any gap
  1 s+ off the even spacing, co-timed or untimed pulses, and a first pour after 0:00 (including a bloom). Spacing uses
  only positive gaps between adjacent timed pulses (25 s when none are available).
  `recipeFingerprint` includes whether a step is named a bloom. `recipeFromProfile(p, dose, basket)` goes back for imports
  (Import asks which basket; also in Recipes' + menu, `import-brewlink`). Pulses off: `basketTemp` (the first pulse
  temperature) is the basket's brew temperature, editable and in Copy settings; °F options show a decimal.
  A profile only goes with a recipe whose brewer takes them (`takesAiden`, src/server/aiden-store.ts; at save and send;
  a recipe moved to another brewer or to cold brew keeps it stored but unused, so moving back updates the same one on the device). Recipe POST/PUT take `aiden`
  (`{profile, link?, fromRecipe?}` | null) saved in the same transaction (`nextAiden`): import, the editor and the
  assistant's Apply never leave a recipe without its profile. Items files carry gear `profiles` and a recipe's `aiden`
  (settings only; the result notes when its brewer isn't linked and the profile is left out; retried without it only when the save says the profile is the problem,
  `field: "aiden"` on the 400, and the result's `note` says so).
  Entry points: the recipe ⋯ menu (`recipe-aiden`) and the editor. The assistant: recipe drafts carry `aidenProfile`
  (`AidenDraftOut`, loose; `checkAssistantDrafts` keeps it only for a brewer with `profiles` = aiden and only if
  `checkAidenProfile` passes: Fellow's fields, title made acceptable, every temperature given in range (extras too), the lists then
  fitted to the pulse count, nothing else moved; else cleared with a warning). The prompt gets `aidenLimitsText()` only when the person has such a brewer; the
  snapshot marks `takesAidenProfiles` gear and recipes with a profile, and `get_recipe` returns the profile with
  `hasBrewLink`/`brewLinkOutOfDate` (never device ids). In the app it rides beside the form (`changes()` → `aiden`, the
  editor's `aidenDraft` prop / `resume.aiden`) and fills the editor's own fields; a change to how an Aiden recipe is brewed gets no Apply (`needsReview`), so it goes through the editor. The assistant
  never sends or makes brew.links. Sending (`POST
  /api/aiden/recipes/:id/send`, own recipes, one per person at a time; `deviceId` picks the Aiden: asked for, else the one
  it's on, else the only one on a first send (a profile whose Aiden is gone always asks), else 409 with `devices` before anything
  is saved; one Fellow account for the whole send) PATCHes the same device profile (404 → create; `linkPending` and not `stale` =
  share the device profile as it is, no PATCH, 404 → create), records it at once (`onSaved` → `linkPending`, so a failed share is retried on that profile, never a second
  one), then shares; the answer's `sent` is exactly what went out, and the brew runs that. `expect` (send) and `ifUpdatedAt` (save) refuse a recipe changed elsewhere (409 `changed`); a recipe saved without its settings (an older client) is marked `stale` when they no longer match (`aidenBehind`). Exports and restores keep only `portableAiden` (owner's choice 2026-12-25: a restored recipe is sent again). Each store re-reads the recipe: a profile edited meanwhile is `stale`, one removed or made again (another `gen`), or a recipe
  deleted, meanwhile stays as it is (409 saying where the device copy is); only a `brew.link` address is kept from the answer (rewritten as `https://brew.link/p/<id>`, else refused). Duplicate carries the profile's settings (and `fromRecipe`) with its own generation and no link or device ids. Before calling Fellow, send stores a generation for any older profile that lacks one. Ordinary edits keep it. Fellow has no public API: the client talks to the app's private
  service (`FELLOW_API_URL`), with an honest User-Agent, sign-in again on 401/403, 15 s timeout; never copy GPL code
  from the fellow-aiden library. The account (per person) lives in secrets.json `fellowUsers`, tried before it's saved,
  write-only (`GET /api/aiden/account` → email only), removed with the person; never in exports, backups or logs.
  `/api/aiden/*` is in the demo's `blocked()`. Tests: `tests/aiden.test.mjs` and e2e `aiden.mjs` against
  `tests/fixtures/fellow-stub.mjs` (start the server with `FELLOW_API_URL=http://127.0.0.1:3196/v1`); never the real service.
- **ROADMAP.md** lists only what isn't built (owner, 2026-12-29): the commit that adds an item takes it off the roadmap and puts it in CHANGELOG.md; check the list again before a release.
- **Kept in step** (`tests/in-step.test.mjs`; owner, 2026-12-29): lists every form field, POST endpoint, table column and CoffeeJSON field with where the assistant's drafts, `/metrics`
  or a share has it, or why it doesn't. A new one fails there until it's decided: add it to the other side first, and write a reason only when it doesn't belong.
- **Prometheus metrics** (`src/server/metrics.ts`, `GET /metrics`, text format 0.0.4): off by default
  (`settings.metrics`, Settings → Data); 404 while off. Computed per scrape from the DB; per-dimension
  families reuse `BREW_FACETS`; per-bag gauges only for bags not finished (bounded labels). Missing label
  values are `none`. List facets (variety) count under each value. Coffee used without a brew (Use coffee) has its own families and `coffee_used_all_grams_total` = brews + taps, like Insights; scales are bounded families (scale × stop, with `stepWord`); per-bag gauges mirror the coffee page (`bagStats` cups left / cost per cup, cups' ratings) and `bag_freshness` uses `effectiveWindow` like the Stash. History metrics put time in a label (month, day, weekday/hour) so a dashboard is full from
  the first scrape. Never add anything that identifies the user beyond their own data. The Grafana dashboard
  `grafana/brewlab-dashboard.json` is generated by `scripts/grafana-dashboard.mjs` (edit the script, rerun);
  `tests/grafana.test.mjs` fails if it queries a metric the app doesn't serve. The wordmark at the top is a Canvas icon
  loading `grafana/brewlab-wordmark.svg` from jsDelivr (text panels strip images/styles/SVG; Grafana 12 breaks
  data URIs in canvas); Canvas inlines it, so its own `<style>` follows `body.theme-light`. Instant table queries that get
  merged must drop `Time` and `__name__` per frame first, or rows don't join.
- **About / updates** (`src/server/about.ts`, Settings → App → About): version from package.json (`/api/about`,
  also in `/api/health`), links to the repo's releases and issue forms (`.github/ISSUE_TEMPLATE`;
  the bug link pre-fills version and device). `settings.updateCheck` (off by default) asks GitHub's
  releases API once a day (cron 03:00 + startup, at most daily); "Check now" always works. Repo from
  `LIBRARY_REPO`; tests point `UPDATE_CHECK_URL` at a local stub. Never send anything about the user.
- **Independent review (Codex) before a release:** agents ask the owner first whether to run one; it is optional.
  Done before the release checks, so its fixes get tested with everything else. Steps:
  1. Make a separate worktree of the release branch (`git worktree add --detach ../brewlab-review <branch>`), so the
     main checkout, its build and any running instance aren't touched.
  2. Install its dependencies first (`npm ci`; `tests/e2e`: `npm i && npx playwright install chromium`), because the
     sandbox may block the network.
  3. Write a prompt that:
     - lists every change since the last tag, per branch (`git log <tag>..<branch>`), including branches still waiting;
     - says review only (no commits, pushes or edits to tracked files);
     - says to read this file first and treat owner decisions as intended, with challenges asked as questions;
     - names what to look for: bugs, feature gaps (a field missing somewhere it belongs), UI and consistency on
       phones first, accessibility, security rules, migrations, old-client payloads, and improvements;
     - gives the commands to run, with throwaway servers on 127.0.0.1 only and no personal data;
     - asks for a report outside the repo: findings by severity with `file:line`, steps to reproduce, a fix, and
       verified or suspected; UX notes by screen; merge risk between branches; questions.
  4. Run it in the background:
     `codex exec -C ../brewlab-review --sandbox workspace-write --add-dir <report dir> -c sandbox_workspace_write.network_access=true -c model_reasoning_effort=high -o <dir>/last.md - < prompt.md`
  5. Go through the findings with the owner before fixing any (they decide which to take), then remove the worktree.
- Release: bump the version in `package.json` and `package-lock.json`, add a `## X.Y.Z` section to CHANGELOG.md, run
  `scripts/upgrade-test.sh` (old tag, or `OLD_IMAGE=ghcr.io/…:<version>` for the published image → this
  checkout on the same volume; checks rows, links, ratings, settings, an uploaded photo, household
  ownership, backups, restoring an export into an empty instance, and rolling back to the snapshot) and, for UI changes,
  `tests/e2e/screenshots.mjs`; then push tag `vX.Y.Z`. On GitHub, `release.yml` makes the Release
  from that CHANGELOG section (tag must match package.json) and `docker.yml` publishes the image.
  Then, every release, update the online demo on Fly once `docker.yml` has succeeded:
  `fly deploy -c deploy/fly/fly.toml --ha=false --image ghcr.io/cmerkle/brewlab:<version>` (one machine only, never
  `--ha`), and check `https://<app>.fly.dev/api/health` reports the new version and `"demo":true` (docs/DEMO.md).

## Commands

- Run: `docker compose up -d --build` · logs: `docker compose logs -f` · health:
  `curl -s localhost:7642/api/health` (inside the container use `127.0.0.1`, not `localhost` —
  Alpine resolves it to IPv6 `::1`)
- Build: `npm run build` (Vite → `dist/public`, tsc → `dist/server.js`) · typecheck:
  `npm run typecheck` · unit tests: `npm run build:server && npm test`
- Local dev server (bind localhost!): `npm run build && HOST=127.0.0.1 DATA_DIR=./.dev-data PORT=3100 DISABLE_CRON=1 npm start`
- E2E (Playwright, `cd tests/e2e && npm i && npx playwright install chromium`):
  - first-run setup on an EMPTY install: `BASE=http://localhost:3103 node onboarding.mjs`
  - household (sign-in, two people) and brew suggestions, each on an install with demo data:
    `BASE=… node household.mjs`, `BASE=… node advice.mjs`, `BASE=… node keyboard.mjs` (dialogs and menus
    by keyboard), and Recommend a brew / timing (they stub the AI): `recommend-brew.mjs`,
    `recommend-brew-without-saving.mjs`, `recommend-cancel.mjs`, `recommend-layout.mjs`, `recommend-audit.mjs`,
    `gear-tabs.mjs`, `filters.mjs`, `filters-used.mjs`, `filter-stock.mjs`, `duplicate.mjs`, `menu-delete.mjs`, `log-extras.mjs`, `baskets.mjs`, `basket-sections.mjs`, `puck-prep.mjs`, `accessories-used.mjs`, `caffeine-drinks.mjs`, `review-028.mjs`, `filter-insights.mjs`, `assistant-filters.mjs`, `assistant-photos.mjs`, `time-nudge.mjs`, `aiden-brew.mjs`, `aiden-log.mjs`, `aiden-fixes.mjs`, `aiden-sync.mjs` (server set up as for `aiden.mjs`), `machine-brew.mjs`, `log-without-timer.mjs`, `trial-paths.mjs` (a worse trial → Go back next time, a trial for another coffee, Save to recipe for a water trial, caffeine after saving, the photo-backup toggle), `coffee-page.mjs`, `items.mjs`, `stash-picker-reload.mjs`, `unsaved-edits.mjs` (Gear and Water ask before edits are dropped; Back from an editor opened from a library), `brew-adjust.mjs` (ratio locks, the timer's − / +, steps as brewed), `setup-steps.mjs`, `menus.mjs` (⋯ menus on screen and above other cards), `library-recipes.mjs`, `keyboard-tabbar.mjs` (the tab bar stays behind the keyboard), `gear-fields.mjs` (the gear editor's size and version lists), `reload-back.mjs` (Back after a reload with a dialog open), `fold-swipe.mjs` (a fold or rotation mid-touch isn't the Back swipe), `taste-insights.mjs`, `review-027.mjs` (empty install: gear cost before a brew, 320 px, ratios per brewer), `photo-library.mjs`, `card-rows.mjs` (cards side by side, donuts), `milk-drinks.mjs`, `aiden.mjs` (server started with `FELLOW_API_URL=http://127.0.0.1:3196/v1`; it runs the Fellow stand-in there), `coffeejson.mjs` (open a link and a file, convert, save, share; a roaster's bag into the Stash, its recipe linked, the bag shared) and `coffeejson-scan.mjs` (QR codes: live via Chromium's fake camera, photo, hosted/other codes refused). The layout audit also covers the signed-in screens (it turns sign-in on and off
    again itself; `NO_AUTH=1` skips them).
  - layout audit on an install with demo data (`POST /api/setup/demo` then
    `POST /api/setup/complete`), one viewport per process to avoid OOM kills:
    `ONLY="Duo outer landscape" BASE=… node layout-audit.mjs` (iPhone SE / 6.1 / Pro Max, iPhone
    Duo outer / inner / Split View, large foldable × portrait/landscape, desktop; `ONLY="^fold$"`
    runs a live fold/unfold/rotate sequence). Run it after any UI change.
- Manual refresh from a host cron: `curl -XPOST localhost:7642/api/discover/refresh`

## Implementation notes

- Image runs **Node 24 LTS**; dev works on Node 20, so deps stay on Node-20-compatible majors:
  `better-sqlite3@12` (v13 needs Node ≥22), `openai@6`, `@google/genai@2`. Check `engines` before bumping.
- Link importer has an SSRF guard: `isPrivateAddress` (ipaddr.js; only plain public unicast is
  allowed — mapped IPv4 is judged as IPv4, NAT64/6to4/Teredo refused) and `guardedGet` (node http(s)
  with a `lookup` that refuses private answers, so the address checked is the one connected to: no DNS
  rebinding; used for the page, Shopify and every redirect hop; lookup errors fail closed). Never fetch
  a user-supplied URL with plain `fetch`. Tests need `IMPORT_ALLOW_HOSTS=<fixture host>`. Shopify `/products/<handle>.js` first, then the page
  (JSON-LD / OG / labelled text; "label on one line, value on the next" only in product context).
  Roaster sites rate-limit server-side fetches (429) — don't vary headers to get around it.
- **Photos from a product page** (`src/server/page-photos.ts`; `POST /api/import/page-photos {url}` → tokens, `GET /api/import/page-photos/:token` → the
  picture): JSON-LD product images, Open Graph/Twitter, microdata, Shopify's gallery, on a page that states none the pictures described by the product's name, or an image link itself (a product link that lands on the shop's front page has none), at most `MAX_PAGE_PHOTOS`. Page, redirects and
  pictures all go through `guardedFollow` (the importer's private-address guard on each hop); pictures are size-capped and judged by their bytes
  (`imageKind`). The browser only gets tokens (per person, an hour), never the shop's address, and a page is kept an hour so it isn't asked twice.
  Nothing is saved: the client resizes the picked one (`toJpeg`) and uploads it like any photo. Used by `ImagePicker link` ("From a link") and the
  assistant's cards (`PagePhotoChoices`). An assistant draft for gear, a bag or a filter carries only `photoPages` (up to `MAX_PHOTO_PAGES`, one per site, `photoOf` adding pages the search returned whose address has the item's name, read in turn until one has photos, since many makers' sites refuse automatic requests; a refusal is never worked around), each kept when the search found it, the
  person gave it or it's the item's own link (`photoOf`), never an image address; the card reads it for replies under an hour old, two pages at a time,
  else on a tap. When none of its pages has a photo, or a new gear or filter draft still has no price, the card searches once more by itself (`findPhotos` → `POST /api/assistant/product`:
  its name, brand and the sites tried, nothing about the household; the same checks, so only pages and prices the search returned; `looked` on the draft keeps it to once, *Search again* asks for another).
  A page read for its photos also gives its price (`priceInHtml`: only one stated price with its currency; converted to the household's), which fills a new draft's empty price with a note that it isn't what was paid.
  The prompt asks for a complete draft of new gear (brand, details, price, link, pages) without being asked (owner's request 2026-12-29). `tests/page-photos.test.mjs`, `tests/assistant-search.test.mjs`, `tests/e2e/page-photos.mjs`.
- **Photos in the assistant** (owner's choices 2026-12-29; `ChatPhotos.tsx`, `assistantStore.ts`, `src/shared/brew-photos.ts`): up to `MAX_CHAT_PHOTOS` with a message
  (camera button or paste; the client makes them ≤ 1600 px JPEG), the newest six of the conversation sent as image parts by all four adapters, numbered in `photosSent`.
  Only small previews are kept with the conversation; the pictures stay in session storage for the visit (a fold's reload keeps them) and go with New conversation or sign-out.
  `view_brew_photos` is the only way brew photos leave: the asker's **own** brews, six at most, only when the question needs them; the reply shows which (`photos`).
  Latte art advice describes what it sees and one or two things to try: **no score**, and never extraction from a photo. A draft's `photoNumber` becomes `photoId` (a photo
  sent in this conversation) and is uploaded on Apply or Review, for gear, bags, filters and brews; a screenshot of a cart is never an item's photo. `priceSource: "photo"` keeps a price read
  from a sent photo, with a warning to check it. A model that can't see images says so (`AssistantNoVision`). Nothing is written to `/data` by asking.
  `tests/assistant-photos.test.mjs`, `tests/e2e/assistant-photos.mjs`.
- Nightly backups to /data/backups (03:00). How many are kept: `settings.backupKeep` (Settings → Data → Backups;
  null = `BACKUP_KEEP`, default 14), applied at once via `PUT /api/backups/retention` and after every
  snapshot. More has back up now, download, delete (`DELETE /api/backups/:name`, names only) and export.
- **Layout model:** `html.tabbar` (App.tsx, from NOT `(hover: hover) and (pointer: fine) and
  (min-width: 900px)`) → full-height flex column, `<main>` scrolls, tab bar in normal flow at the
  bottom (never `position: fixed` — iOS PWAs mis-place fixed bars after fold/rotate). Desktop keeps
  the top nav. Both show as many tabs as fit, the rest in More (see **More**). iOS 26 standalone bug (WebKit 301108): in `(display-mode: standalone)` the shell uses
  `100lvh`, html `min-height: 100lvh`; don't pin html/body to `height: 100%`. While the on-screen keyboard is up (a text field focused and the visible area 120px+ shorter than before typing: `useKeyboardHidesTabBar`) `html.keyboard` hides the tab bar, which iOS would otherwise slide up above the keyboard. The tab bar ignores
  side safe-area insets and caps the bottom inset at 34px. After a resize (fold, rotate) `useRelayoutOnResize` forces a layout and gives `<main>` its own layer for
  one frame (`html.repaint`): a layout alone left stale tiles of the old frame on screen. Print (`@media print`, its own section in styles.css) undoes the shell so the document flows (Safari's Print/PDF only takes the document's own height), hides bars and buttons, and keeps cards whole; `beforeprint`/`afterprint` (ui.tsx) switch to the light colours while printing.
- **More** (`#/more`, `More` in More.tsx) and the main tabs (owner's choice 2026-12-18): the tabs, in order, are Recipes, Stash, Log,
  Gear, Water, Insights, Discover (when on), Guide, Ratio Calculator (`#/brew/ratio`, the calculator as a page; Brew setup's own
  ratio card is the same thing, so it has no link to it: owner, 2026-12-29) and Settings (`#/more/settings/<tab>`, `Settings`, every preference card in tabs: Brewing (a list of pages), AI & Discover, Account,
  Household, Data, App). On every device `MainNav` (App.tsx) keeps that order and moves the last tabs that don't fit into More, which
  then comes last; when everything fits there's no More tab. Desktop measures a hidden copy of every tab; the touch tab bar gives each
  tab `--tab-min` (styles.css: 60px, 76px from 600px wide, 96px in short landscape), so a phone shows about five and More. The More
  page lists the tabs in More (`inMore`), in order, plus who's signed in. A tab in More (Discover included) gets ‹ Back. It follows app history, with More as the fallback for a direct visit. The tab bar keeps its last measured fit while the keyboard hides it.
- **Title-bar actions** are rendered by App.tsx from the route (`headerActions()`), never
  registered by pages. "+" on Recipes, Stash, Gear and Water is a menu (`Menu icon="plus"`), always in this order: New …, … library…, imports (testids `add-new`, and
  on Gear and Water `add-new` is the library and `add-blank` the new one) → `fireAction("new-recipe" | "add-bag" | "add-gear" | "add-custom-gear" | "add-water" | "add-own-water")`, and
  Import Brewlab JSON… (`add-import`); the Brew Log's + (*Add to your log*; owner's choices 2026-12-29) has Log a brew… (`add-new`), Use coffee… (`add-use`: `UseCoffeeDialog`, the one Use coffee form: a bag's ⋯ menu and "Use some" open it with `only` that bag, Usage history edits with `EditUseDialog`) and Add caffeine… (`add-caffeine`). Pages handle actions with `useAction(...)`.
  Tests find buttons by aria-label.
- **An item's ⋯ menu always ends with Delete** (`danger`; owner's choice 2026-12-29), which asks first. `useDelete` (`src/web/brew/useDelete.ts`) is the one delete for gear, filters, waters and brews, shared with their editors. `tests/e2e/menu-delete.mjs`.
- **Time fields are m:ss** (`TimeInput` in ui.tsx, `clockDigits`/`fmtDigits`/`digitsToSec`/`fmtClock` in `src/shared/clock.ts`; owner's choices 2026-12-16): shown as m:ss (h:mm:ss from an hour) and typed as digits on the number pad that fill from the right like a microwave (3 → 0:03, 315 → 3:15; a pasted 3:15 works); seconds or minutes past 59 carry over (90 → 1:30 once the field is left); a tap selects the value so typing replaces it (also when a phone drops the selection: the first digit typed at a dropped caret starts a new time and Backspace clears it; paste, autofill and full replacements use the whole value, and composition updates the value on commit). Only the UI: values and the API stay whole seconds. A new seconds field uses `TimeInput`, not `NumInput`.
- A moment (day and time) is `WhenFields` (ui.tsx): a Date row and a Time row, each in the usual column; never one `datetime-local` box, which is wider than the other fields on iPhones.
- A short list of texts is `ListFields` (ui.tsx: a box per entry, ×, *+ Add*; owner's choice 2026-12-25), never one box with commas.
- **Grouped forms** (iOS inset grouped lists): Brew setup, Save to Brew Log, Log a brew / Edit brew, Edit bag, the recipe, gear and water editors are a
  `.stack.grouped` of `.group` blocks; inside a group each `Field` is a row (label left, value right; notes and tag fields
  stack), except numbers edited together (coffee/water/ratio, coffee/water, a step's water/time, bag size/price), which
  share a row as `.cols` columns with the label above, all done in styles.css, so a field keeps its id and label. Put a new field of those forms in the right group. The groups and their
  order are the same in every brew form (owner's choice 2026-12-26), Brew setup and Save to Brew Log included: what it is (name or date, recipe, brewer, filter) · coffee, Beans, roast, water recipe · grinder, grind category,
  grind setting (after the coffee: a pre-ground bag takes the grinder's place, and a roast moves the grind) · amounts, ratio, temperature, time · drink · steps · who drank it, rating, notes, photos. Fields keep one name across them
  ("Coffee", "Water recipe", "Water temperature"). Brew setup and Save to Brew Log share their first two groups (`headGroup`, `coffeeGroup`),
  with the recipe and brewer as `.static-row`s. Pre-ground leaves the grinder group out. "Last time" comes after the steps. In Save the ratio is only said: amounts are corrected one by one. A form that leaves a group out keeps the rest in this order; `tests/form-order.test.mjs` holds it.
- **Brew timer steps move, the clock doesn't:** step start times are `stepTimes(steps, shifts)` (`src/shared/brew.ts`). *Next
  step now* (`nextStepNow`) adds a shift from the next step on, so later steps keep their durations; *Wait* (`waitFor`)
  holds that step past its time (`timerState` → `holding`) until Next step now. The clock is always wall time; shifts
  and waitFor persist with the active brew. While it runs, **− / +** either side of a step's weight (`PourAdjust`, `adjustPour`; `settings.pourStepG`
  grams a tap, default 1, Settings → Brewing → Adjusting a pour; holding repeats) record what was actually poured (`pours`, persisted too). Later
  steps keep their targets (owner's choice 2026-12-15); the log's water = `pouredWater` (moved only by the last pour); the timeline stores
  `plannedG`/`pouredG` per step; the brew's steps stay as planned. **Steps as brewed** (`src/shared/timeline.ts`, `StepRecordFields`;
  owner's choices 2026-12-15): Save to Brew Log and Edit brew can correct each step's start (s) and grams; the last pour (`lastPourGroup`:
  the trailing steps sharing the last target) is the water, both ways (`withWater` from `baseWater`; read-only while water is locked);
  an earlier step moves the steps following it. A brew logged without the timer (Log brew, or Log a brew with a recipe) gets the
  recipe's steps (`plannedTimeline`, `entered: true`), saved only when something differs. The brew page shows one step list with
  the recorded starts, pours and differences from the plan. The Time card falls back to `timeline.finishSec` when the brew has
  no separate duration. The Brew Log card counts changes with `timelineSummary`, while Dialing in's Compare view lists
  individual changes with `timelineDiffs`. These also feed the advice prompt and the assistant (`timelineLines` in get_brew
  `stepsAsBrewed`, `offPlan` in brew briefs).
- **Brew timer:** the dialog body is `pinned` (FullScreen `bodyClassName`): the large clock, current step with its progress bar
  and next step stay on screen. The step list scrolls and follows the active step (`StepList follow`).
- **Service worker** (`src/web/public/sw.js`): pages network-first (offline: the cached `/`), `/assets/` cache-first,
  `/api` and `/uploads` never cached. Every cache write goes in `event.waitUntil`, with the response cloned before
  anything reads it — iOS kills the worker after the response, and a lost write left Home Screen apps opening an old
  page offline. The app compares `__APP_VERSION__` (vite define) and its own script's name with `/api/about` (`version`, `build`) on load, focus,
  visibility and `online`: an old copy only just opened and not touched reloads by itself (once per build), else the update bar shows; a
  current one renews the cached page (`keepShell`). `tests/e2e/stale-app.mjs`.
- **Online demo** (`DEMO=1`, `src/server/demo.ts`, docs/DEMO.md, `deploy/fly/fly.toml`): one in-memory copy of a template DB per
  visitor (cookie `brewlab_demo`; template = `demo/` + `demo/history.mjs`, rebuilt daily; `apiApp(db)` per copy), dropped after
  `DEMO_IDLE_MIN` idle, capped (`DEMO_MAX_SANDBOXES`, `DEMO_NEW_PER_IP`). `blocked()` 403s whatever writes outside the copy or calls
  out (import, AI key, backups, restore, update check, metrics, uploads); a new such endpoint must be added there. The UI reads
  `setup.demo` (`useDemo`) for the banner and to leave those features out. Never writes to `/data`. One machine only.
- **Theme:** dark by default, light per device (Settings → App → Appearance, pref `brewlab.theme`). Colours are per person
  (`settings.appearance`: a preset from `THEME_PRESETS` + an optional accent, `src/shared/theme.ts`; `DEFAULT_APPEARANCE` = Classic + Copper
  (accent null = the hand-tuned Copper), owner's choice 2026-12-15); `palette()` darkens/lightens a
  custom accent until button text (4.5:1), marks and the chart colour (3:1 on cards) are readable, and gives a muted accent's chart colour
  chroma 0.1 (`chartBase`; greys stay grey) (`tests/theme.test.mjs`); the app writes
  both modes' variables to `brewlab.themeVars` so index.html paints them before the first render. Colours are
  tokens on `:root` (light) overridden by `:root[data-theme="dark"]`, equal to the default palette's (a test holds this, and index.html's
  first-paint background); an inline script in index.html sets `data-theme`
  and `theme-color` before the first paint (`applyTheme` after a change). Don't use `prefers-color-scheme` in app CSS.
  README screenshots are all dark (`tests/e2e/screenshots.mjs`).
  Type and cards (owner-approved card design, 2026-12-18): one type scale as `--fs-*` variables (top of styles.css); small
  capitals only for metric-card labels and month/date group headings (section headings and quiet-row labels are sentence case);
  metric cards (`MetricCards`, cards.tsx) sit on a 12-track grid: each card's span per container width keeps rows even (a short row is shared) and a card alone in its row is a strip, label left and number right (owner's choice 2026-12-18; Insights' Overview = a hero group of three with Brews made leading, then six); card tiers plain (`--surface`) / raised (`--surface-2`, nested or selected) / featured (`--card-gradient`: page headers and metric
  cards only), no shadows in dark mode. ⋯ and + menus (`.menu-pop`) and messages (`.toast`, owner, 2026-12-30: with a ✓ or a red !) are glass like iOS's (owner, 2026-12-29): `--menu-tint` over `--menu-glass`, `--card-radius`, a line only between `part`s; nothing they sit in may have its own `backdrop-filter` (the title bar's is on `.top::before`), or the page shows through sharp. What opens over a page (`.menu-pop`, suggestions, the column picker) uses `--pop` with a `--pop-line` outline, lighter than any card (theme.test.mjs). Selection uses the person's accent (segmented controls, tabs, switches, checkboxes, the
  favourite star; `--sel` behind `--sel-text`, a stronger tint in light mode, contrast held by theme.test.mjs); static text stays neutral; ratings stay gold.
- **Pre-ground coffee** (`src/shared/grindsize.ts`, `src/web/brew/GrindFields.tsx`; owner's choices 2026-12-25): bags have `preGround` + optional `grindSize`
  (seven sizes = CoffeeJSON's `grind.size`; labels, what each suits and `sizesFor` per method are cited data in `catalog/brew-vocab.json`). Brews
  snapshot both (`brewValues`: from the bag unless sent; grinder, setting and secondary are then null; an older client's edit keeps them, `groundAfter`).
  Whether it's ground belongs to the coffee (owner's choice 2026-12-26): every brew form has a *Beans* row under Coffee (`GroundFields`). With a Stash bag
  it only says what the bag says (a brew or recipe that says otherwise keeps the switch, to be put right); without one it's the Whole bean / Pre-ground
  switch. A recipe without a bag saves its own (`recipes.preGround`, null = as its coffee is; `recipeGround` = its own, else its bag's, and another bag says
  it for itself; with it on, no grinder is saved). Brew setup keeps a switch for that brew (`groundPick`, dropped when another coffee is picked).
  A ground bag hides the grinder but keeps the values underneath (another bag brings them back; the recipe never changes); `sizeWarning` warns, never blocks; no size = no warning. Show it with `preGroundWords` / `grindLabel`, group with `groundWith`
  ("Pre-ground" among grinders). Nothing may suggest a grind change for it (`AdviceInput.ground`, `checkAiAdvice`, Recommend a brew takes no grinder).
  `groundFrom` reads it from a shop's name/options or a label only when clearly said and not also sold as whole beans. The freshness days are for
  whole beans: the coffee page says so, no numbers invented. CoffeeJSON: `form: "ground"`; the size has no place on a coffee (`leftOut`).
  Tests: `tests/preground.test.mjs`, e2e `pre-ground.mjs`.
- **Blade grinders** (`src/shared/blade.ts`, `BladeFields` in GrindFields.tsx; owner's choices 2026-12-25): a grinder with category `blade-grinder`
  (`isBlade`) has no units, burrs or ranges (saving drops them; the catalog rule refuses them; the gear editor and setup hide them). Its recipes and brews have
  `grindSize` (the pre-ground sizes) + `grindTimeSec` (1–600 s, both optional) instead of `grindSetting` (`bladeValues`, `bladeWords`, `byBlade`). On a brew `grindSize`
  is the bag's when `preGround`, else the blade grinder's. Never work a time out from a dial, a dose or another grinder: to a blade grinder = the method's
  usual size (`usualSize`), from one = an empty setting with the target's range said; another dose = a note; `lastBladeUse` is the hint. It's left
  out of the converter, comparison and dose/roast nudges (`useDialGrinders`). Advice for it is words only ("Grind a little longer (finer)", from/to null).
  Dialing in and Insights chart grind time per blade grinder. CoffeeJSON: `grind.size` + `grind.setting` "12 s", read back only onto your own blade
  grinder (someone else's time isn't yours). A grinder with saved settings can't be turned into one. Tests: `tests/blade.test.mjs`, e2e `blade-grinder.mjs`.
- **Currency** (`src/shared/money.ts`, `src/server/rates.ts`; owner's choices 2026-12-25): one household setting, `settings.currency` (ISO 4217, default
  USD, the admin's; `CurrencyField` in `PrefsForm`). `inventory_items.price` is an amount in it with no currency of its own: changing the setting
  relabels, never converts (it asks first). Show money only with `useMoney()` / `fmtMoney`, always with the currency's own decimals ($18.00, never $18; owner, 2026-12-29; only a chart's scale
  uses `tick`), never a `$`, and type it in `PriceInput`. A price from
  elsewhere carries `priceCurrency`: `settlePrice`/`convertPrice` convert it with the European Central Bank's daily file (fetched only when needed, kept
  6 h, `RATES_URL` for tests; the request says nothing about the household) and set `priceFrom` {amount, currency, rate, date}, shown by `foundPriceNote`.
  No currency stated or no rate = the price is left out and said, never guessed; the AI states a price as found and never converts. Discover's
  picks and candidates keep the roaster's price with `priceCurrency` (rows from before = USD) and convert on Add to inventory. Items files carry
  `currency` with personal details (missing = USD) and convert through `POST /api/import/prices` (its `to` is the currency used: an open page's setting can
  be out of date). The full export has `household` {currency, sharing} (`portableHousehold`), restored with the rows: without them prices change meaning and
  private gear is shown. A page's amount and currency come from the same place (`readAmount`: decimal commas). Tests: `tests/money.test.mjs`, e2e `stash-currency.mjs`.
- **Library recipes** (`templatesByBrewer` in catalog.ts: `compatibleTemplates` per owned brewer, so two V60s each get theirs;
  `GET /api/setup/templates[?brewerId=]`, `POST /api/recipes/from-templates` `{ items: [{id, brewerId}] }` or the older `{ ids }`; never twice
  per name + brewer): one picker, `RecipesStep` (Setup.tsx), in setup's Starter recipes (all ticked), Recipes' + → *From the recipe library…*
  (`add-library`, nothing ticked) and after adding a brewer on the Gear page (`LibraryRecipes brewer`, `hasLibraryRecipes`; library add or a
  new custom brewer via `GearEditor onCreated`; ticked, Not now when none). Its Next/Add row (`.setup-nav`) is sticky at the bottom.
  `tests/e2e/library-recipes.mjs`.
- **Cards side by side fill their row** (owner's choice 2026-12-27): every two-column card list stretches its cards; where cards open in place (Gear, Recipes) they keep
  their own height while one is open. A donut sits in the middle of its card, except next to a card showing every row.
- **Coffee filters**: own table `coffee_filters`
  (`routes-filters.ts`, `Filters.tsx`, shared helpers in `src/shared/coffeefilter.ts`; `filters.ts`/`brewfilter.ts` are the *search* filters), sharing area
  `filters` = the household's **gear** switch. Shapes are data (`catalog/filter-fits.json`); a filter has one (`fits` holds at most one; owner: a filter is one shape however many brewers take it), a brewer `filterFits`
  (`[{fit, methods?}]`; NULL = follow the library, filled by `fillGearFilterFits`; `[]` = none, kept). A mismatch only affects order, never blocks. A brewer's editor and card show a plain list of shapes (owner, 2026-12-29: nothing about grind categories), or each basket's own once it has baskets (**Baskets and caps**). Library:
  `catalog/filters/<id>.json`, one per product line with `sizes`, every entry sourced from the **maker's own page** (retailer listings disagree). A
  maker's speed claim is never used in a calculation. Saving uses the server's answer (`setFilters`), never a reload that can fail and invite a second tap;
  whether you have a size comes from your own list. Seed: `filters.json` (`{id, library, size}` or written out); a reseed keeps a brewer's own `filterFits`. `color` is for paper only (`colorOf`; owner, 2026-12-27) and is white / natural, not bleached: several makers call their white paper bleach-free.
  `tests/filters.test.mjs`, `tests/e2e/filters.mjs`.
  **On recipes and brews** (`filters` JSON, `UsedFilter[]`: the forms offer `MAX_USED` = 3, more that arrive (an import) are kept up to `MAX_KEPT`; owner-approved plan 2026-12-26): three states, NULL = not recorded, `[]` = No filter,
  a list = `{id, name, n, place}` (`place` top/bottom only for `filterPlaceMethods`: always set there, under the coffee by default (`placeFor`; owner's choice 2026-12-27), listed from the bottom of the brewer up, and their order counts (`tidyFilters`, `filtersKey`); older ones without one read as bottom, and only "(top)" is written out). Where it's asked, the field is the **filter stack**
  (`FilterStack.tsx`; owner's choice 2026-12-27: drawn, not text): discs by material and the coffee bed in a glass chamber; drag a disc by its picture, tap = the other side of the coffee, arrow keys = one place; a new one lands
  right under the coffee; the name is its picker. `FilterStackView` draws it on the brew page and an opened recipe, one filter too (`useStack`). Its colours are the `--bed`/`--paper`/`--steel`/`--cloth` tokens.
  `filterValues` (routes-filters.ts) names them server-side; renaming a filter
  updates every recipe and brew with it in the same transaction, deleting keeps the name with a null id. A PUT without `filters` keeps what's there.
  One field, `FilterSelect`, a card of its own right after the recipe and brewer (owner, 2026-12-27; one filter is a plain row, more are a list with a × each) (recipe editor, Brew setup, Save to Brew Log, Log a brew / Edit brew); which methods ask, offer it quietly or never is data
  (`filterNoMethods`, `filterBuiltInMethods` in brew-vocab.json). `startFilters`: the recipe's → last on that brewer and grind category (not one for its other basket) → the only one that fits → nothing; never a guess.
  Brew Log cards leave the filter out (owner's choice 2026-12-27); it's on the brew's page.
  In the other basket than the recipe's (`planMethod`), a filter that only goes in that one is left behind (`otherBasketOnly`; the recipe editor brings it back when you
  switch back). Past Brew setup the filter is settled, so a reload can't pick another. Lines merge by id, never by name (`tidyFilters`), and "No filter" can't be a name.
  A filter no longer shared with someone stays on their brews and recipes that have it (`filterValues` `kept`).
  Comparisons go by name (`sameFilters`): an unrecorded filter counts as the same, a recorded different one is a change, so Same setup, Next cup, trials and
  `bracketAdvice` never credit the grind with another paper's effect. **No automatic grind change per filter.** Facet `filter` ("Coffee filter").
  Files: Brewlab JSON kind `filters` (a brewer's export takes the filters that fit along; older Brewlabs ignore it); CoffeeJSON `filter` = the first one's
  material and name, more than one or a place in a `Filters: …` notes paragraph, read back into the field (only when it says exactly what Brewlab writes) and linked only by exact name. `tests/filters-used.test.mjs`, `tests/e2e/filters-used.mjs`.
  **What's left** (`FilterStock.tsx`; optional per filter, `countable` = not metal or cloth): `stockCount` at `stockFrom`; `left` is **worked out** by
  `filterRow` from everyone's brews made after it, never counted down, so edits, deletions and late offline brews stay right. The editor's *Count what's left* switch and number
  (owner's choice 2026-12-26) save as `count` on the filter: it starts or corrects from now, null stops, left out keeps (the editor sends it only when changed).
  ⋯ → *Add a pack…* = `PUT /filters/:id/stock` `{add, left}`, a 409 when `left` isn't what's left any more (no double adds).
  Removing a person takes what their brews used off first (`keepFilterUse`). `settings.filterLow` (10, per person; Settings → Brewing → Gear care): the
  card and Brew setup's filter note say so. Any reload of the brews refreshes the filters too. The count isn't in Brewlab JSON.
  **Set on past brews…** (`POST /filters/:id/past-brews` `{ids, undo}`; the ids picked in the browser): only your own brews, only where nothing is recorded; what's
  left doesn't move; Undo clears only what still has exactly what was set. **Setup's Filters step** (its own page after Brewers and Grinders) shows only when the library has some for
  the brewers added, and lists only those (`FilterLibraryList setup`). Adding a brewer in Gear offers its recipes, then in the same dialog the
  filters that fit it, when none of yours does (`brewerOffer`/`LibraryRecipes`; owner's choice 2026-12-26). Nothing else teaches filters. `tests/filter-stock.test.mjs`, `tests/e2e/filter-stock.mjs`.
  **What a filter does to the time** (`src/shared/filtertime.ts`): only cups `alike` are compared (same recipe, brewer, grinder and method, grind within one dial step, dose within 10%),
  medians, `MIN_TIMED` 3 a side (`FILTER_FINDING.cups` 5 for What stands out), and under `TIME_DIFF` counts as the same. `drawdownSec` = *Last pour to finish*, the last pour's **start** → finish, from timer
  records only (never `entered`). Insights: Setup's Filters card (always bars, shares of the brews, a tap lists its brews in parts by what it was used with; owner, 2026-12-27), What you rate highest, Taste's groups (a brew with two counts under each) and Brewing's *Filters and brew time* (`FilterTimes.tsx`; one grind
  category, *Same recipe only* on by default; there two filters in one cup are their own row, as its time says nothing about either). Brew setup's note adds `filterTimeLine`: said, never a setting changed.
  **A `filter` change** (`AdviceChange.filters`/`fromFilters`, `filterTrial`): only for a brew *noted* slow or clogged, after a coarser grind was tried on that coffee (or it was bought ground), to a filter that is yours, fits, isn't used up and ran clearly
  faster in your own brews; it comes before technique, and the AI may suggest only that one. `usedFilter` matches by id (renames). A filter trial is the one case where `sameTrialSetup` lets filters differ (`movesFilter`).
  `tests/filter-time.test.mjs`, `tests/e2e/filter-insights.mjs`.
  **Assistant and Recommend a brew** (`tests/filter-assistant.test.mjs`, `tests/e2e/assistant-filters.mjs`): lookup `coffee_filters` (yours, brew times, `filterFindings`, the library and its shapes);
  brews, recipes, brewers, `dial_in`, `brew_stats` (`groupBy: filter`) and `brew_setup` (`filterId`) say the filter, and leave it out when it isn't recorded. Brew and recipe drafts have `filters`
  (null = not said) and a separate `noFilter: true` for No filter, because models fill in empty lists: an empty list alone never becomes No filter. An id that isn't yours is dropped with a
  warning, never kept as a name. `filters` drafts (new, from the library by `libraryId` + size, or a change) open `FilterEditor`; the count is only ever the person's. No Apply when a new brewer leaves the old filter
  on a shape it doesn't take, or a counted filter's material changes. Recommend a brew is sent only filters that fit a picked brewer and aren't used up (`BrewRecipeOut.filterId`); any other answer is refused.
  Metrics: the `filter` dimension, `filter_left`, `filters_running_low`, and the Grafana row *Coffee filters*. The demo history alternates two papers on V60 brews with timer records (made-up times).
- **Gear tabs** (`#/brew/gear/<grinders|brewers|filters>`, `GearTabs`/`gearRoute` in Gear.tsx, rendered by App under the title bar like Insights'): one kind at a
  time; plain `#/brew/gear` opens the tab last used on this device (pref `gear.tab`); *Other* shows only while old items of that type exist.
  `…/edit_<id>` (`gearEditArg`) opens a piece of gear's editor on its tab; a bare id (links from before the tabs) still does. The tab only changes
  once open dialogs and their history entries are gone (`land`): changing the hash under a `FullScreen` breaks its Back. `tests/e2e/gear-tabs.mjs`.
- **Gear library browser** (`src/web/GearLibrary.tsx`, used by Gear's tabs and setup's Brewers / Grinders steps): one `kind` at a time, no tabs of its own
  (every library lists its entries as cards, `.library` + `.lib-list` on the page colour: name (never cut off) and details left, a button saying only Add / ✓ Added right; a filter with several sizes has a line and an Add per size; owner, 2026-12-27)
  (owner, 2026-12-27: brewers, grinders and filters are separate everywhere: the +'s wording, the library, the custom button and the editor
  follow the tab, and the gear editor asks Type only for an item that is neither; a grinder never becomes a brewer or the other way round, refused on save and dropped from an assistant's edit); search, kind chips, brewers grouped by kind and grinders by
  brand. `CATEGORY_LABELS` lives there.
- **Households** (`src/server/auth.ts`, `sharing.ts`, `sso.ts`, `src/web/Auth.tsx`, `Household.tsx`, docs/HOUSEHOLD.md):
  `authenticate(db)` puts `req.user` on every request (user 1, the admin, while `meta.signin` isn't "1");
  routes use `uidOf(req)`. **Personal tables** (`PERSONAL_TABLES`: recipes, brews, board_editions, picks,
  tastings, avoids, refresh_candidates) have `userId` (DEFAULT 1) — every query on them filters by it.
  **Shared areas** (`SHARED_TABLES`: gear, stash, water) have `ownerId`; `visibleRows`/`visibleRow` apply
  the admin's `settings.sharing` (a household setting): shared = everyone's, else your own. Recipes:
  `recipeScope` (off / per-recipe via `recipes.shared` / all); others' are read-only. Brews `?who=` only
  with `sharing.insights`. Settings split: `HOUSEHOLD_SETTING_KEYS` in `settings`, the rest per person
  in `user_settings` (`getSettings(db, uid)`); Discover status in `discover_state`. `settings.sessions` (household):
  `{ minutes }` without use before a device must sign in again (default 180 days; checked in `identify` from
  `lastSeenAt`, so a shorter rule applies to existing sessions; an old `{ days, idleMinutes }` value is read as the
  shorter). `/auth/me` returns it as `idleMinutes`; the app's `useIdleSignOut` signs an open app out too, and keeps
  the session alive with pings while `brewlab.activeBrew` is set (never during a brew). `ADMIN_ONLY` in auth.ts
  lists admin routes; a new household-wide endpoint goes there. Sessions/tokens are stored as SHA-256 (API tokens:
  `expiresAt` chosen when made, `TOKEN_EXPIRY_DAYS` 30/90/180/365 or null = never, the default);
  cookie-auth writes need same-origin (`crossSite`). SSO (OIDC + LDAP, alongside passwords): config in
  secrets.json `sso` or `OIDC_*`/`LDAP_*` env; `personFor` creates/links people (`users.authSource`,
  `externalId`). OIDC uses `openid-client` (discovery, PKCE, ID-token signature via JWKS); https only,
  `OIDC_ALLOW_HTTP=1` allows http for local-network providers. Each flow is bound to the browser
  (`brewlab_oidc` cookie, Path=/api/auth so sign-out receives it; its hash in `pending`), single-use, 10 min; linking is `POST /auth/oidc/link`,
  bound to the session; `forgetOidcFlows` on logout, settings change, user removal. ID-token signatures are checked
  in `verifyProviderJwt` (jose): HS256/384/512 with the client secret (authentik without a signing key) or asymmetric
  via `jwks_uri`; never `none`. Sessions from OIDC store `authSource='oidc'`, `sid`, `idToken`: logout returns
  `logoutUrl` (end-session, `logoutProvider` setting, default on) and `POST /api/auth/oidc/backchannel-logout`
  (public; `oidcBackchannel` checks signature/iss/aud/iat/event/no nonce/jti once) ends sessions by sid or sub. Reset links are
  consumed inside the password transaction; API tokens are only deleted on a password change/reset when
  `revokeTokens` is sent (the UI asks). Uploads: `uploadGuard` (app.ts) — avatars for anyone signed in,
  bag photos per `visibleRow`, unreferenced photos only for their uploader (`bag-u<uid>-<random>`).
  Attaching a photo to a bag (create/edit) uses the same rule (`mayUsePhoto`), so a known photo URL
  can't be "borrowed" onto your own bag to open it.
  A grinder, brewer or coffee filter has one photo (`gear_items.photo`, `coffee_filters.photo`; `GearPhotoField`, shown by `FoldCard`; `POST /api/gear-photos` → `gear-u<uid>-<random>`, `GEAR_PHOTO_PATH`) under the same rule with the item's visibility;
  a PUT without `photo` keeps it, null removes it, and its file goes when replaced, removed or deleted. Not in items files, library entries or prompts. `tests/e2e/gear-photo.mjs`.
  Brew photos are uploaded to `POST /api/brew-photos` under uploader-owned filenames. Only the brewer
  can attach them. Attached photos follow log access (brewer, drinkers and, with Insights sharing,
  the household). The upload sweeper removes unreferenced photos.
  Water usage (`waterRow(db, r, uid)`) counts only the viewer's own log and visible recipes. Shared brews: `brew_drinkers` (other drinkers' own rating/notes; the brew is the brewer's and
  counts once in the stash); `brews.brewerDrank` 0 = made for the others, not drunk by the brewer (owner's choice 2026-12-16: "Who drank
  this?" lets you untick yourself; then `brewValues` keeps no rating/tasteTags/sliders of the brewer's, someone else must be ticked
  (`NOBODY_DRANK`), the brewer is still `drinkers[0]` with `drank: false`, their `share` is 0 and the others' 1 ÷ those who drank;
  Dialing in, Taste and averages leave it out as unrated (option 1, not the drinkers' rating); a last drinker who is removed, or takes the brew out of their own log, sets it back to 1 unless guests had it); `brewLog(db, uid)`/`decorateBrews` add `mine`, `brewedBy`, `drinkers`, `share`
  (Insights grams = `gramsOf`: dose × share). Bag rating/notes are per person in `bag_notes` (`setBagNotes`;
  `moveBagNotes` moves any left on `inventory_items` to the bag's owner at startup/restore/demo).
  Profile pictures: `users.avatar` (`PUT /api/auth/me/avatar`, raw image checked by its bytes; `AvatarCrop` (drag / pinch /
  slider / wheel / keys in a round frame) makes a 256 px JPEG in the browser); `AccountMenu` (Auth.tsx) top right in the title bar while sign-in is on. Settings is in tabs
  (`#/more/settings/<tab>`, `settingsTabs`/`SettingsTabs` in More.tsx; switching tabs replaces the history entry, like Insights': brewing, discover, you, household, data, app).
  Members get a read-only Household tab (`MemberHousehold`; `/auth/me` `household` carries roles) and
  `GET /api/export/mine` (their own data; the full `/api/export` is admin-only). Saving a brew/recipe drops links
  to a recipe or gear you can't see (names kept); a bag or water you can't see is a 400, so Brew setup starts
  without one on a re-brew. Metrics average a shared brew's ratings (brewer + `brew_drinkers`).
  AI keys: `runAs` (llm.ts, AsyncLocalStorage set after `authenticate` and per person in the weekly refresh) picks
  the key — own (`secrets.json` `aiUsers`) else the household's (env / admin's) for admins or when `sharing.ai`.
  Email (`mail.ts`, nodemailer): config in `secrets.json` `smtp` or `SMTP_*`; `password_tokens` (reset 1 h, invite
  7 days, SHA-256); `/api/auth/forgot|reset` are public and answer the same whether or not an account exists.
  Tests: `tests/household.test.mjs`, `tests/sso.test.mjs`, `tests/email.test.mjs`, e2e `tests/e2e/household.mjs` (with
  `smtp-sink.mjs`)
  (on demo data, sign-in off; it turns it off again).
- **Copying** goes through `copyText` (ui.tsx): the clipboard API exists only on https/localhost, and Brewlab is often
  reached over plain http on the LAN, so it falls back to a selected hidden textarea + `execCommand("copy")` (inside the
  open dialog, since the rest is inert). Never copy with `navigator.clipboard.writeText` directly. `Menu` measures itself when it opens
  (shifts back inside the screen; below if it fits, else above if it fits, else the roomier side scrolling inside itself, or below with the page scrolling when both are under 180px).
- **Dialogs** render via a portal to `<body>` (`FullScreen`); a dialog with a footer shows `ErrorBox` errors as a floating card in `.fs-errors`, a zero-height layer between the body and the footer (never inside the footer), hidden after 5–10 s (`errorMs`), on a tap, and shown again on the next footer button tap (owner's choice 2026-12-17); iOS WebKit confines fixed overlays
  inside a scroller. Opening one moves focus inside (the title, unless a field has autoFocus), Tab wraps
  inside it, everything else under `<body>` is `inert` (`applyInert`; toasts are portalled, one at a time (a later one replaces it, another page, dialog or setup step clears it (`SCREEN_CHANGED`), a tap dismisses it) and marked
  `data-dialog-exempt`), and closing restores focus to the opener. `Menu` ("⋯") is an ARIA menu with
  arrow keys; the account menu is a disclosure (plain buttons). `tests/e2e/keyboard.mjs` covers it. Never render a fixed overlay inside `<main>` without a portal; the layout audit
  enforces "dialog directly under body".
- **Fold cards and Settings pages** (owner's choices 2026-12-26): Cards that open in a list (recipes, gear, filters) use `useOneOpen` (ui.tsx): one open at a time, the tapped card keeping its place on screen (owner's choice 2026-12-27). Gear cards are `GearCard` (`.fold-card`): name and one line, the rest on a tap; care that's due always
  shows. Settings → Brewing is a list whose groups open their own page (`BREWING_GROUPS`, `#/more/settings/brewing-<id>`, ‹ Settings): a new brewing setting goes in a group, not on the list.
  Bag photos are 64px on Stash cards; once one bag has a photo, those without get a plain tile. Dialing in's best cup sits on the card itself (no panel inside a card
  except Next cup). Insights keeps a full chart even for a single value (owner: symmetry).
- **Every UI change is checked by eye and by measure** (owner, 2026-12-29: "detailed visual checks like this every time we change the UI"). Any change to a page, dialog, form,
  component or style, however small, isn't done until all of this is:
  1. While working: `npm run build && npm run check:ui -- --page "<screen>"` (names in `tests/e2e/layout-audit.mjs`; under a minute) and look at its sheets.
  2. Before committing: `npm run check:ui`. It starts its own throwaway servers, measures every page, tab, dialog and form with every ⓘ and fold open on six sizes (Split View, the narrowest, among them) (`--all`: every
     size; `--light`: the light theme) and puts full-length pictures on sheets in `.ui-check/`. Findings are fixed in the style or component, never by widening a
     tolerance, adding to `known` or dropping a screen. `npm run check:ui -- --verify` says whether the UI as it is now has passed; CI runs the check too.
  3. **Open the sheets** of what changed, and of every screen that uses a shared piece you changed. The measures can't see wrong emphasis, a cramped heading, a button that doesn't look like
     one, or fields in an odd order. Look for: even space on all four sides, one left edge, numbers and labels lined up across a row, the same thing looking the same on every
     screen, nothing cut or squeezed, tied fields grouped. A finding by eye that could be measured becomes a rule in `spacing.mjs`.
  4. A new page, tab, dialog, form or state gets its own entry in `layout-audit.mjs` in the same commit (`tests/style.test.mjs` fails on a dialog without one; one that only
     another test can open is measured there with `checkSpacing`).
- **Shared pieces** (owner, 2026-12-29: "structured to maximize reuse of visual elements"): pages are put together from components, and `tests/style.test.mjs` fails on a hand-built copy.
  `parts.tsx`: `Seg` (segmented control), `RemoveButton` (×), `ItemHead` (an item being edited, with its ×), `Fold` (a folded part of a form). `ui.tsx`: `FullScreen`, `CardHead`,
  `Field`, `Info`/`useInfo`, `Switch`, `Menu`, `NumInput`, `UnitInput`, `PriceInput`, `TimeInput`, `TempInput`, `DateInput` (`always`: no ×), `ListFields`, `TagInput`, `SearchInput`, `Stars`, `Glyph`.
  `cards.tsx`: `MetricCards`, `StepList`, `FreshnessBar`. `brew/`: `FoldCard`, `LargePhoto`, `RemovablePhoto`. Need something they don't do? Add an option to the component. Markup or
  styling needed in a second place becomes a component then, not at the third. A class is styled in one rule: a second rule with the same selector and property fails the test.
- **Styling rules** (owner, 2026-12-26: no drift; `tests/style.test.mjs` fails on most of these, and the fix is to use the token or component, not to widen the test):
  - A page's section tabs (Insights, Settings, Discover, Gear: `nav.tabs` with `useTabRow`) are one row that scrolls sideways on every device, never wrapped: the open tab stays in view and a mouse
    wheel scrolls the row (owner's choice 2026-12-26; `tests/e2e/section-tabs.mjs`). Chips and the small in-page tabs wrap when there's a mouse.
  - Before styling anything, find the same thing elsewhere in the app and reuse its class or component. A new look for an existing kind of
    element is the owner's decision. Change a look in its one rule, for every place at once, and delete the rule it replaces: no overrides piled up at the end of styles.css. Its last section
    ("where two parts meet") holds the few rules that only win by coming last. When only tidying the stylesheet, keep the built one from before (`dist/public/assets/index-*.css`) and run
    `node tests/e2e/check-ui.mjs --same-css <that file>`: every screen, style and state has to come out exactly the same (`--all` for every size, `--light`).
  - **Boxes in a card** (owner, 2026-12-27): every card on the page has `--card-radius`. A box in a grouped form's row sits `--box-inset` (8px) from the
    card's side, top and bottom, with the corner that follows the card's (22 - 8 = 14px, `--radius`); its label and plain values stay 16px in. Rows that
    bring their own padding don't add it to the card's at the top or bottom. The layout audit measures both on every screen.
  - **Spacing scale** (2026-12-29): padding, margins and gaps are 1, 2, 3, 4, 6, 8, 10, 12, 14, 16, 20 or 24px (more only to leave room for something), better a token (`--gap-*`, `--box-inset`), and
    never in `style={{…}}`, which is only for what's worked out while it runs (a position, a bar's width, a person's colour).
  - **Text sizes** `--fs-*` only; weights 400–700; card titles `--fs-card-title` whatever the heading level. **Corners** `--radius-small` (badges),
    `-control` (thumbnails), `--radius` (text fields, panels, menus), `--card-radius`, `--radius-pill` (buttons, chips, segmented controls, search boxes and `pill-select`; owner's choice 2026-12-26). **Colours** are tokens, never hex in a component.
  - **Text fields** (owner, 2026-12-28): one height (`--field-h`, 44px) and one corner (`--radius`), set once in the base rule for `input, select, textarea`; never per form. In a grouped form every box, picker and switch
    fills one column (`--box-w`, 62% of the row; the label wraps in the rest), whatever it holds: never a width per kind of field. Moving the focus to a field from code goes through `focusField` (ui.tsx): iOS opens a picker that gets the focus. Two fields where one only makes sense with the other (a picker and its *Custom…* text, the coffee picker and a custom name) go in one `.joined` box, a line between them and any × beside the whole (owner, 2026-12-29). A date's × is inside its box; a one-line `AutoTextarea` is a row like any other.
    A **photo in an editor** is `RemovablePhoto` in a `.photo-card`: as wide as the card (owner, 2026-12-28), a × in its corner, no button beside it.
  - **Under a field** (2026-12-29): an ⓘ panel is as wide as the boxes, and it, a hint or a converted grind has `--box-inset` above and below: never a margin of its own. A label over its box sits close to it, the pair evenly between the dividers, which are inset 16px on both sides. A divider is a strip `--hair` high, never a border under 1px on an empty `::before` (Safari rounds some away).
  - **Spacing is measured** (owner, 2026-12-29: "I really want all of these issues found"): the layout audit runs `tests/e2e/spacing.mjs` on every screen, as it
    opens and with every ⓘ and fold open: even space above and below in cards and rows, dividers inset alike, things in a row one height and centred, edges that
    line up, form boxes all `--field-h` high, switches between words too with the same room above as beside, words between cards starting where the cards' words do, words at least 10px from a row's edge, no label wrapping while there's room, date boxes wide enough for an iPhone's long dates (this browser writes shorter ones, and so does Playwright's WebKit), the account picture in line with the cards, no split words, nothing touching, no ⓘ panel squeezed beside a title. Fix the style, don't widen the tolerance; what's meant to differ is listed in
    its `known`. An ⓘ, ⋯ or text button's tap area is made with negative margins or `::before`, never with height that moves what's around it. It can't judge
    taste: `SPACING=<file> SHOTS=<dir>` also saves every screen full length with everything open, to look at.
  - **A picker beside a label** (`.pref-row`, `CardHead` with `Seg className="wide"`; 2026-12-29) keeps its own width while they share a line and fills the row once it drops below (the audit's "picker row").
  - **Shared inputs** (2026-12-28): a number with a unit is `UnitInput` (the unit inside the box, never beside it or in the label; only "Coffee (g)" beside a ratio lock has no room for it; owner, 2026-12-29), a date is `DateInput` (its × clears it). An item in a list being edited (a step, additive, component,
    reminder) has a small heading with a `row-x` at its right, and the list ends in "+ Add a …" (a step: "+ Add step"). Settings few people need are a `details.fold-group`. App text is US spelling (color, flavor, meters).
  - A scale whose stops need their own words lists five `steps` in `catalog/brew-vocab.json` (bitterness), used by `stepWord`.
  - **Spacing in cards** (2026-12-26): `--gap-lines` (4px) between lines that belong together (a bar and its words, a name and its details), `--gap-parts` (12px) between a card's parts, `--gap-cards` (12px)
    between cards in a list; a width worked out from a gap uses the token too (`calc((100% - var(--gap-cards)) / 2)`), or a pair of cards wraps. **Icons** are `Glyph` or `Icon` (icons.tsx sets the line weight), never typed characters like ⋯ or ↑.
  - **Freshness card** (coffee page; owner, 2026-12-27: less text): the bar and at most two short lines, like the Stash card (day and state, days open); the window, days to go, best cup and explanations go in its ⓘ.
  - **Stash card** (owner's choice 2026-12-26): the status sits beside the name, then roaster · origin · process · roast on one line (two at most), each bar with its words right under it.
  - **On/off settings** are `<Switch>` at the right of their row (`small` in a chart's controls). Checkboxes pick from a list or add an option to a one-off action (an export).
    Segmented controls (`.seg`) are for two to five named choices, never On/Off; longer lists are a select.
  - **What's picked** is `--sel` behind `--sel-text`. Tinted buttons (`--accent-soft`) are actions, so the two never look alike.
  - **Buttons:** one filled primary per screen or dialog (in its footer), tinted primary on cards, plain for the rest, `link` for small ones, red for Delete and Remove. A tap area is at least 32px, 44px for main actions.
  - **Words:** sentence case, "None" for an empty choice of an item (a grinder, a water), "Not set" for a fact not given (roast, process, grind size), never "—", m:ss for times, a unit after its number. A settings row is label left, control right, explanation in ⓘ or small muted text under it.
  - Empty states say what goes there and offer the action; an empty chart has no Table link.
  - Check a UI change in dark and light, on the phone and unfolded, before calling it done.
- **Editors ask before dropping edits:** pass the form to `useDiscardGuard` and use what it returns for `onClose` and Cancel.
- **Removing:** × in a tag or chip takes that tag off, × beside a field or row clears or removes it: `className="row-x"`, plain and muted, never a filled circle (two looks, `.row-x` in styles.css; a test holds it); "Delete" is for a saved item, "Remove" for taking something out of one or off a list, both red. A plain "nothing picked" is "None". Every select has the app's own arrow; a card's title is `--fs-card-title` whatever its heading level.
- **Back navigation** (always a way back): every dialog uses `FullScreen` — top-left "‹ Back"
  (aria-label "Back"), a history entry, and the left-edge swipe (`useEdgeSwipeBack`; it only counts if the screen kept its size since the touch began: a fold
  or rotation moves a resting thumb's coordinates, which closed Brew setup on an iPhone Duo). After a reload, `dropLeftoverDialogs` (main.tsx, before the first render) steps off the old dialogs' history entries. Never put the only exit at the
  top-right (Dynamic Island). The swipe only counts if the screen kept its size since the touch began (a fold or rotation moves a resting
  thumb's coordinates; it closed Brew setup on an iPhone Duo). Nested dialogs render as overlays. A page reached from another names it (`backLabel` in App.tsx, from `brewlabFrom` on the history entry). Forward onto a closed dialog's entry steps back.
  A brew or bag opened from an Insights list comes back to that list (`drillLeft`). A message (`toast`) goes with its screen: one from before the last tap is cleared by a new page or `SCREEN_CHANGED`.
  Leaving Save to Brew Log asks once it's timed or something is typed; the same brew saved from a second window is refused (`firstTry` in the body, 409).
- WebKit runs: `docker run --rm --network host -v <e2e>:/e2e -w /e2e -e BROWSER=webkit -e BASE=…
  mcr.microsoft.com/playwright:v1.55.1-jammy node …`. Linux WebKit can't synthesize Touch events
  and emulated-viewport resizes go stale — harness limits, not app bugs.
- UI test hooks: recipe rows are collapsed (`recipe-toggle`), row Brew button is
  `data-testid="recipe-brew"`; its ⋯ menu is at the top right, open or closed (owner's choice 2026-12-29), with Edit (`recipe-edit`) first, then Copy, Share = `recipe-share`,
  Ask the assistant and Delete; an opened recipe also has Brew and Edit buttons at the bottom. Collapsed rows show neutral measurement chips for dose → water, ratio, the
  selected grinder's setting, temperature and target time, plus a line from your own brew history or the linked bag.
  A Brew Log card's top button (`brew-details-open`) opens Details. Re-brew and Rate (when unrated) stay on the card,
  and its ⋯ menu holds Edit (`edit-brew`) for your own brews. The g/oz unit and per-recipe grinder are localStorage prefs.
- **LLM** is provider-agnostic (`src/server/llm.ts`): anthropic | openai | gemini |
  openai-compatible, one provider for both features. No guessed default model ids for
  non-Anthropic providers. openai-compatible has no web search → research stays manual.
  Credentials: in-app (`src/server/secrets.ts` → `/data/secrets.json`, 0600, outside the DB, so
  not in exports/backups; write-only API — `/api/ai` returns `hasKey`, never the key; test errors
  scrub key text) or env vars, which win when `LLM_API_KEY`/`LLM_BASE_URL` is set.
- Seed upserts use `INSERT … ON CONFLICT(id) DO UPDATE`, never `INSERT OR REPLACE` (REPLACE
  deletes first, firing `ON DELETE SET NULL`). Seed runs only on first start (`meta.seededAt`),
  from `SEED_DIR` if it has files (see `seed-data/README.md`); starter recipe ids are 1001+.
  `setup.json` may carry per-install `grindRanges` (first install only) and `units` (always win)
  overrides.
- **Gear & recipe library = data** (`catalog/`): `catalog/gear/<id>.json` (specs + grind ranges
  with `rangeInfo` confidence/source) and `catalog/recipes/<id>.json` (templates; grind = position
  0–1 inside the method range, rendered by `renderTemplate`; optional `family` = one per brewer,
  `genericName` = name on a category-matched brewer). Validated by zod in `src/server/catalog.ts`.
  **Ranges need a cited source** (`manufacturer` or `community`); transcribe per-method values.
  Every method a grinder can do has a range — gaps are filled with
  **estimates** extrapolated from the grinder's own cited ranges, listed in `rangeInfo.estimated`
  with `estimateNote` (shown as "est."); methods it can't do are listed in `grindRanges.unsupported`
  (the per-row "can do" box in the gear editor; `canGrind`, `rangeFor` ignores them, conversions say
  "<grinder> can't grind for <method>") with a `notes` entry saying why. `espressoCapable` is retired
  (`migrateEspressoCapable` at startup/restore; the API maps an old client's `false` to
  unsupported). Never invent ranges without a cited anchor. **Estimates come from rules that are data**:
  `catalog/estimate-rules.json` (per method, alternatives with `needs` + `low`/`high` expressions,
  evaluated by `src/shared/estimate.ts` — a small parser, never `eval`). The gear editor's
  "Estimate the empty rows" applies them; `npm test` checks every rule-made library estimate equals
  what the rules produce (hand-anchored ones are recognised by their estimateNote and skipped). Installed gear keeps its own copy of `rangeInfo` (source/notes
  editable in the gear editor); `syncGearWithLibrary` (startup) brings untouched copies up to a
  newer library version and only adds missing methods to edited ones. Converter tests use
  `tests/fixtures/spec-grinders.json`, not library values.
- Older installs are linked to the library at startup (`linkGearToCatalog`).
- **Contribution rules live in `CatalogGear`'s superRefine** (catalog.ts) — one set of rules for
  loading, `npm test`, `npm run check:catalog` (CI) and the in-app "Suggest to the library"
  (`libraryEntryFor` → `POST /api/gear/:id/library-entry`: new entry for custom gear, version-bumped
  update with the user's ranges for library gear; nothing is sent — the user opens GitHub's
  new-file/edit page, repo from `LIBRARY_REPO`, default `cmerkle/brewlab`).
- Methods (grind categories), finest → coarsest — `METHODS` order is used everywhere (tables,
  pickers, library JSON): turkish, espresso, moka, aeropress, rapid (OXO), pourover, batch (drip
  coffee maker), immersion (French press), coldbrew. Can't-do cells show "—", never a warning box. Every brewer has
  one (`defaultMethod`; library rule; kinds suggest one via `CATEGORY_METHOD`).
- `recipes.method` / `gear_items.defaultMethod`: conversion needs to know which method range a
  setting sits in (e.g. a Switch as pour-over vs immersion).
- **First-run setup** (`src/web/Setup.tsx`, `src/server/routes-setup.ts`; each step is a history entry, `brewlabSetup`): shown while
  `meta.onboarded` isn't "1"; installs with data are marked onboarded at startup. Preferences in
  the `settings` table (`src/server/settings.ts`): tempUnit (DB always °C — use
  `useTemp`/`TempInput`), waterUnit (instance default; per-device g/oz pref wins), defaultRatio,
  discoverEnabled, prefs, palateNotes, dismissedSuggestions, doseNudge, roastNudge, timeNudge, updateCheck, backupKeep, restWindows. Demo data (`demo/`, fictional) and restore
  only go into an empty DB.
- **Discover taste** (`src/server/taste.ts`): summary from Stash ratings, brew ratings and
  tastings → stage popular (0 rated) / mixed (1–4) / tailored (5+), the research prompt, ranking of
  entered candidates without AI, and avoid-rule suggestions (offered, never applied silently).
  `seed-data/taste.json` (optional) is applied once (`applySeedTaste`).

## Definition of done

`npm run typecheck`, `npm test`, the onboarding e2e on an empty install and the layout audit all
pass. For UI changes, `npm run check:ui` passes (`-- --verify`) and you have looked at its sheets.
