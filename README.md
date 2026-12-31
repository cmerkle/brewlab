<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/brewlab-refined-header.svg">
    <img src="brand/brewlab-refined-header-light.svg" alt="Brewlab" height="64">
  </picture>
</h1>

A self-hosted coffee app for home brewers: one Docker container, one SQLite database, no account.

- **Brew:** recipes with a guided brew timer, ratio calculator, a grind guide that **converts settings between your grinders**, your coffee stash, a brew log, your gear, **water recipes** you can compare in the log, and **Insights**: charts of your brewing habits and what you rate highest.
- **Discover:** a weekly board of coffees to try. It starts with popular picks and learns from what you rate. An AI provider is optional: with one, Brewlab researches roasters' current offerings; without one, you add candidates and Brewlab filters and ranks them.

Brewlab adapts its navigation to phones, foldables, tablets and computers. Open **More** when a tab such as Guide, Ratio or Settings doesn't fit in the bar. Install Brewlab from the browser to use it like an app.

**[Try the online demo →](https://brewlab-demo.fly.dev)** Nothing to install; you get your own private copy of the fictional demo data, reset after an hour idle.

<p align="center">
<img src="docs/screenshots/recipes.png" alt="Recipes, with a recipe opened" width="190">
<img src="docs/screenshots/timer.png" alt="The guided brew timer" width="190">
<img src="docs/screenshots/guide.png" alt="Grind converter: one setting on every grinder" width="190">
<img src="docs/screenshots/discover.png" alt="Discover: the weekly board" width="190">
<img src="docs/screenshots/stash.png" alt="Stash: your bags of coffee" width="190">
<img src="docs/screenshots/coffee.png" alt="A coffee's page: details, freshness, stats and Dialing in" width="190">
<img src="docs/screenshots/dialing-in.png" alt="Dialing in: each setting against the rating, one dot per cup coloured by its stars" width="190">
<img src="docs/screenshots/insights.png" alt="Insights: your brewing in numbers and charts" width="190">
</p>

<p align="center">
<img src="docs/screenshots/desktop-insights.png" alt="Insights on a computer: headline numbers, brews per week, and when you brew by weekday and hour" width="49%">
<img src="docs/screenshots/desktop-log.png" alt="The Brew Log on a computer, filtered by roaster and brew method" width="49%">
</p>

<sub>Recipes · the brew timer · the grind converter · Discover · your Stash · Insights; on a computer, Insights and the Brew Log with two filters on (demo data and made-up history, all fictional). Screenshots are made by <code>tests/e2e/screenshots.mjs</code>.</sub>

To put a demo online that people can try without installing (a private, throwaway copy of the fictional demo data for each visitor), see [docs/DEMO.md](docs/DEMO.md).

> ⚠️ **Sign-in is off until you turn it on.** Out of the box, anyone who can reach Brewlab can read and change everything in it. Turn on sign-in in **Settings → Household** (that's also where you add the people you live with; see [docs/HOUSEHOLD.md](docs/HOUSEHOLD.md)). Even with sign-in on, run Brewlab on your home network or behind Tailscale/WireGuard; it isn't hardened like a public website. If you put it behind a public hostname, use HTTPS and **add authentication in your reverse proxy** too (an access list, Authelia, authentik, Cloudflare Access…). Never forward its port on your router.

---

## Quick start

```bash
git clone https://github.com/cmerkle/brewlab.git
cd brewlab
docker compose up -d
```

Open `http://<server-ip>:7642`. The first visit opens a short setup:

1. **Welcome:** set up your gear, explore with demo data (all fictional), or restore a Brewlab export.
2. **Brewers**, then **Grinders:** choose from the built-in library, or add your own. For a grinder that isn't listed, type the setting you use for a V60 and Brewlab proposes a pour-over range, so conversions work straight away.
3. **Filters** that fit your brewers. This step is left out when none of them takes any.
4. **Preferences:** grams or ounces, °C or °F, default ratio.
5. **Starter recipes** that fit your gear, with grind settings already in your grinder's units.
6. **Discover:** on or off, a few optional taste tags, and an optional AI provider.

Every step can be skipped and redone from **Settings → Data → Run setup again**.

| | |
|---|---|
| Logs | `docker compose logs -f` |
| Health | `curl -s localhost:7642/api/health` |
| Update | `docker compose pull && docker compose up -d` (or `git pull && docker compose up -d --build`). Settings → App → About shows your version and can check for new releases (off by default). |
| Stop | `docker compose down` (keeps your data) |

`docker compose down -v` **deletes the volume and all your data.**

### Network exposure

`docker-compose.yml` publishes port **7642 on every interface**, so devices on your network and a reverse proxy on another machine can reach it. Set `BREWLAB_PORT` in `.env` to use another host port. To keep it on the host only, change the mapping to `127.0.0.1:${BREWLAB_PORT:-7642}:7642`.

### HTTPS and installing the app

Browsers only offer "Install" (and the offline shell) over HTTPS. Put Brewlab behind a reverse proxy with a certificate (Nginx Proxy Manager, Caddy, Traefik, Cloudflare Tunnel, Tailscale Serve…), forwarding to `http://<server>:7642`. Then:

- **iPhone (Safari):** Share → *Add to Home Screen*.
- **Desktop (Chrome/Edge):** the install icon in the address bar.

Brews you save while the app is open but can't reach the server are kept on that device and sent when it answers. The Brew Log shows what's waiting. Starting the app and adding photos still need a connection.

And again: if that hostname is reachable from the internet, turn on sign-in and add authentication in the proxy. Behind a proxy, set `TRUST_PROXY_HOPS=1` so sign-in cookies are marked secure and the sign-in limits see each visitor's address.

## Your gear, not ours

Nothing about specific gear is in the code. The **gear library** (`catalog/gear/*.json`) and **recipe templates** (`catalog/recipes/*.json`) are data:

- Adding a model from the library gives you your own editable copy.
- Grinders come with grind ranges **from a cited source**: the maker's chart or a published community chart, linked in the gear editor. Methods a source leaves out are estimated from the grinder's own ranges (rules in `catalog/estimate-rules.json`) and marked "est."; methods a grinder can't do show "—". A grinder with no ranges (or one you add yourself) says "no conversion data yet" until you type its ranges in *Gear* or use the calibration helper.
- Recipe templates store grind as a *position inside the method's range*, so a template renders onto whatever grinder you have.

**How conversion works:** a setting keeps its position inside the source grinder's range for that brew method and lands at the same position in the target grinder's range. Halfway through one grinder's pour-over range maps to halfway through the other's. Microns-per-click is never used.

In **Brew setup**, the grind can adjust for dose and roast. A larger dose moves coarser, and a lighter roast than the recipe was written for moves finer. In Settings → Brewing, set a percentage of the starting grind setting per doubling of dose or per roast level, for each grinder and method. A 5% increase at 85 clicks lands at about 89 clicks. Leave the percentage on automatic to use the default for that method. The method ranges are starting points. The grinder's dial and operating limits still apply. In Brew setup, tap **Use [recipe grind]** to go back to the recipe's setting. The step times can follow the dose too (*Timing for a different dose*, off by default): a percent per doubling of the dose, set in Settings → Brewing or typed in Brew setup for one brew, with *Use recipe timing* to go back.

**Gear care** (Settings → Brewing, off by default) reminds you of maintenance by grams ground, brews made or days, whichever comes first. Settings has one interval for all your grinders and one for all your brewing machines (not drippers). Any piece of gear can have its own interval in its editor, and more reminders: a backflush and a descale for an espresso machine, say, or anything you name. The starting numbers (`catalog/gear-care.json`) are rules of thumb; follow the gear's manual.

**Notifications** (Settings → Notifications, off by default) send those reminders to you, once each time something comes due. What counts brews or grams is sent right after the brew that gets there, or at the daily check if you prefer; what counts days is sent at the daily check, from the hour you choose:

- **Push**, turned on per device, works while Brewlab is closed. It needs Brewlab's HTTPS address, and on an iPhone or iPad the app on the Home Screen. Your server sends it through the browser maker's push service (Apple, Google, Mozilla or Microsoft), so it needs internet access. The message is encrypted for your device; the service sees only that your server sent something.
- **Email** goes to the address on your account through your own mail server (Settings → Household → Email, or right there while sign-in is off).

Missing gear, or have a source for a grind range? Add it to your own Brewlab, then use **Suggest to the library** in its gear editor: Brewlab checks it and opens a ready-to-submit pull request on GitHub. Details in [CONTRIBUTING.md](CONTRIBUTING.md).

## CoffeeJSON coffees and recipes

[CoffeeJSON](https://coffeejson.org) is an open format for coffees and brew recipes that roasters, apps and sites use. Brewlab opens a link, a QR code (scanned live with the camera, or from a photo) or a `.json`/`.coffeejson` file from the + menu on Recipes or the Stash → *Import CoffeeJSON…*.

- **Recipes** open unsaved in the recipe editor, matched to your gear. You get the recipe's own setting when you have the same grinder, Brewlab's conversion when it knows the recipe's grinder (labelled as Brewlab's), and an empty setting (with the size the recipe gives, like "medium-fine") when it can't tell.
- **Coffees** (a roaster's bag) go to your Stash through the bag editor, and their recipes open linked to the bag.
- **Sharing:** a recipe's or a bag's ⋯ menu has *Share as CoffeeJSON…* for a link or a file. A bag shares the coffee only (never your bag size, price, dates, ratings or notes), with its recipes if you like. What you opened from CoffeeJSON goes on as it came, with your changes.

Brewlab decodes the CoffeeJSON payload embedded in a link on your server. Details in [docs/COFFEEJSON.md](docs/COFFEEJSON.md).

## Accessories

**Gear → Accessories** keeps the rest of your setup: kettle, scale, server, storage, puck prep tools, or any type you name. Each has a photo, brand, link, notes and care reminders. Puck prep tools can be picked in an espresso recipe's or brew's puck prep, and the rest under a recipe's or brew's Accessories, as a record.

Grinders, brewers and accessories can also have the date you got them, what they cost, and **No longer used**, which folds them away and stops offering them for new recipes and brews. Insights shows what your gear cost and what you've spent on coffee, gear or both.

## Coffee filters

**Gear → Filters** keeps the papers, cloths, metal filters and puck screens you brew with. Add them from a library, each with its product page, or enter your own.

- **On recipes and brews:** pick a filter, a stack of up to three, or *No filter*. Brew setup starts with the recipe's, else the one you last used on that brewer.
- **How many are left:** turn on *Count what's left* in a filter's editor and enter how many you have. Each brew takes off what it used, and Brewlab says when you're running low.
- **What a filter changes:** Insights → Brewing compares brew times with each filter for the same recipe, and how long the last pour took to run through when you used the timer. A filter is compared with another only when the recipe, grinder, grind and dose were alike. Brewlab never uses a maker's speed claim and never changes your grind for a filter.
- **Past brews:** *Set on past brews…* in a filter's ⋯ menu fills it in for brews that don't say theirs.

## Water recipes

*Water* holds your brewing waters: a base water (distilled, RO, ZeroWater, tap, bottled or your own), how much, and what you add, each with its amount in g, mg, ml, drops, packets, tsp or capsules.

- **Hardness (GH) and alkalinity (KH)** are worked out as you type, in ppm as CaCO₃. Pure salts (Epsom salt, baking soda, potassium bicarbonate, calcium and magnesium chloride) are calculated from their molar mass. Products use the maker's or a published figure (Lotus drops, Third Wave Water). Anything that isn't published, like Third Wave Water's hardness, shows as "—" and is never guessed. Your own additive can say what it adds, if you know.
- **Concentrates:** mark a water as a concentrate (a stock solution, say 6.8 g calcium chloride in 1 L) and other waters can add it by the gram, with the hardness worked out through it.
- **A library** of cited recipes (`catalog/water/*.json`, additives in `catalog/water-additives.json`): the Third Wave Water profiles, two Lotus drop recipes (Light & Bright, Rao/Perger) and Barista Hustle's concentrate recipes (Melbourne, Budapest, SCA, Barista Hustle Water, Rao, Hendon, Pretty Hard, Hard dot AF, plus the original filter recipe and an espresso one), with their concentrates. Library entries hold only the numbers and a link to the source. Adding one gives you your own copy.
- **Linked to brewing:** a recipe can have a default water, Brew setup lets you pick the water you're using, and each brew records it. The Brew Log filters by water (and anything else), and Insights → Coffee → What you rate highest compares how each water rated (for one recipe too), so you can try one coffee with different waters.

## A page for each coffee

**What should I brew?** at the top of the Stash picks a bag and a recipe for it: open bags before unopened ones, at their peak before past it, with the recipe you rated best with that coffee (else one linked to it, your best with that roast, or the one you use most). It also says when your coffee is running low at your pace. Turn it off or change the limits in Settings → Brewing.

Coffee bought ground? Set the bag to **Pre-ground** and pick its grind size: brewing it leaves out the grinder, and Brewlab says when the size doesn't suit the brewer.

A blade grinder? Add it as one (Gear → Add gear): it has no dial, so recipes and brews use a grind size and a grind time.

In the **Stash**, each card shows the coffee, its freshness and how much is left. **Brew** opens a recipe picker, with recipes linked to the bag first and the ones you use most with it next. Back from Brew setup returns to the picker and keeps your search, even after a reload. The card’s ⋯ menu has **Mark finished** and **Use coffee…** when applicable, and **Usage history** to change or remove coffee you took without logging a brew.

Tap a bag in the Stash or Archive to open its coffee page:
- everything recorded about it (roaster, origin, process, decaffeination, roast, variety, producer, elevation, dates, price, what's left);
- a **freshness bar** with amber for resting, green for the peak window and red for past the peak, and a marker for the current age;
- how long it has been open, leaving out frozen time;
- your best cup with it;
- its brews and linked recipes, plus ratings by age and by recipe;
- a photo you can tap to see full size, if one was uploaded;
- a timeline of everything that happened to it.

The rest and peak windows are rules of thumb you can change (*Settings → Brewing*). Brewlab can also widen a bag's window to include the days of brews you rated well (off by default), and says when it has. The **Brew Log** reads like a journal: brews by month, each with the coffee, stars, recipe, water, where it landed between two words (sour or bitter, weak or strong, muddy or clean, and optionally flat or bright, light or heavy, sweet or not) and your notes in full. Use **Re-brew** to repeat a brew or open its ⋯ menu to edit it. Add up to six photos when logging or editing a brew. Tap a photo on the brew's page to see it full size. A coffee’s **Dialing in** section opens with **Next cup** and **Best so far**. It also plots the settings you tried and tracks how your ratings changed from cup to cup.

## Insights

*Insights* turns your brew log and Stash into charts, for the last 7, 30 or 90 days, a year, or all time:

- **Headline numbers:** Brews made, Average daily caffeine, Coffee used and Average rating lead with small trend lines. More cards show average ratio, coffees, bags finished, money spent on bags and your brewing streak.
- **Brews per day / week / month,** and **when you brew** (weekday × hour).
- **Running totals** of coffee used (grams from your brews) and money spent on beans (bag prices, by purchase date) across the period.
- **Rating and ratio** distributions.
- **Brewers, grinders, recipes, brew methods and waters,** by number of brews or by grams of coffee used.
- **Your coffee by roaster, origin, roast level and process:** counted by brews or grams of coffee used in the period, by bags in your Stash now, or by every bag you've had (a switch on that section).
- **Show all:** a chart that folds its smaller groups into "Other" can show every one, as bars, a donut or a table.
- **What you rate highest:** each coffee, roaster, origin, roast level, process, variety, recipe, brewer, grinder or water against your average rating (values with fewer than three rated brews are drawn paler); optionally for one recipe.
Insights has five tabs: **Overview**, **Coffee**, **Setup**, **Taste** and **Brewing**. The period applies to all of them.

When the household shares Insights, the person picker scopes the brew charts. **Brews made** and the Setup tab use the brewer and the full dose. **Coffee used** in an individual view uses that drinker's share plus their **Use coffee** entries. **Household** counts each brew once and combines the drinkers' ratings and scale answers. Bag spending and the stash table follow stash sharing.

- **Coffee** includes days off roast and elevation against ratings or answered scales for the selected period.
- **Taste and Brewing** share their own filters (coffee, roaster, origin, process, roast, variety, recipe, brewer, grinder, coffee filter, method, water) and a switch between counting each cup or each coffee once (averages only).
  - **Taste:** *What stands out* (a few plain sentences about differences big enough and on enough cups and coffees, worked out without AI, with the sample counts and rules under ⓘ), your taste profile (4.5★+ cups against the rest, or top against bottom quarter, with the difference on each scale), the average rating at each stop of each scale, how your answers spread, scales by group (or each group against all cups), one scale across groups, two groups compared, a 5 × 5 grid of two scales, scales over time, and which scales go together.
  - **Brewing:** *What stands out* summarizes patterns in grind, temperature, ratio, dose and brew time. The charts plot these settings against the rating or a scale and show their correlations. View one grinder and method at a time or all of them, and optionally compare each cup against its coffee’s average.
  - Tap any mark for the cups behind it; each opens its brew. Unanswered scales are left out and counted, never treated as the middle. Correlations are shown from 25 cups and are about what goes together, not what causes what.

Every chart has a *Table* view, and hovering or tabbing to a bar shows its numbers. The assistant can look up estimated caffeine for an individual brew, for today, or for a date range in your log.

**Daily caffeine intake** in Insights → Overview estimates caffeine from the selected person’s logged brews. It follows **Day / Week / Month**. Week and month bars show estimated caffeine per day so you can compare them with the daily limit. Averages include days without a logged cup. **Add** on the chart counts a drink you didn’t brew, such as one from a café. Brew details show the drinker’s estimated share of each brew. A brew is split evenly among the people checked in **Who drank this?**. For a large brew (600 g of water or more, adjustable) or one several people drank, **How much did you drink?** counts only the part you had. Whoever made it can enter it for everyone, and each person can change their own. Set a personal reference line in **Settings → Brewing → Daily caffeine limit**. The default is 400 mg, the FDA’s general reference for most adults. [FDA caffeine guidance](https://www.fda.gov/consumers/consumer-updates/spilling-beans-how-much-caffeine-too-much)

Brewlab estimates caffeine from dose and representative dry-coffee values for Arabica and Robusta. Set **Decaffeination** separately from **Process** on the bag or its blend components. For example, a coffee can be Natural and decaffeinated with sugarcane EA. Each estimate uses the linked bag’s current details. A brew keeps those details for caffeine estimates if the bag is deleted. It also recognizes older decaf and half-caf descriptions, uses any blend shares, assumes Arabica when species is unknown, and adjusts espresso estimates for yield. Daily caffeine totals in Insights, the assistant, and Prometheus use the server’s configured `TZ`. The chart covers logged coffee and the drinks you add, and actual caffeine varies by coffee and preparation. [IARC Coffee monograph](https://www.ncbi.nlm.nih.gov/books/NBK507020/) · [Review of caffeine in brewed coffee](https://pmc.ncbi.nlm.nih.gov/articles/PMC8228209/)

## Search and filters (Brew Log, Stash and Archive)

The search box matches every word anywhere in a brew: recipe, coffee and its bag (roaster, origin, process, roast level, tasting notes), brewer, grinder, grind setting, water, notes, dose ("18g") or date ("november"). The **filter button** in the search box opens filters for coffee, roaster, origin, roast level, process, recipe, brew method, brewer, grinder, coffee filter, water, rating and a date range. Pick several values in one group to see any of them; groups combine. Each value shows how many brews it would leave, given the rest. What's on appears as chips under the search box; × removes one.

The **Stash** and its **Archive** have the same filter button (each tab keeps its own filters): status, rest window (resting / in its peak window / past its peak, from *Rest and peak window* in Settings), roaster, origin, roast level, process, tasting-note tags, rating, and date ranges for roasted, bought, opened and finished. A group with only one value is left out, since it couldn't narrow anything.

**Ratings go in half stars** (½ to 5). Tap the left half of a star for x.5 and the right half for the whole star; tap your rating again to clear it.

With an AI provider connected, **Recommend a brew…** in a Stash bag's ⋯ menu suggests a full recipe using the brewers and grinders you select. Brew it straight away or save it to Recipes. The request sends the bag details, public roaster link, your notes, and the bag’s brews in your log to the provider. The link is context only; the recommendation does not browse the page. Treat the result as a starting point and check it before brewing. Frozen storage pauses the estimated age sent with the request.

**Brewlab assistant** is the chat button next to your profile, shown while an AI provider is connected. It can answer questions about your coffee and prepare drafts of brew logs, recipes, gear, coffee filters, and Stash bags, filling in what it knows. It can also change things you already have (a recipe's dose, a brew's rating, a bag's price, a water's minerals, a grinder's details): the reply lists each change as before → after, and you either tap **Apply** to save exactly those changes or open the item's editor to review and adjust them first. You can send it photos with the camera button: a coffee bag, a piece of gear, a written recipe or a shopping cart, for it to fill in what it reads, and use a photo you sent as an item's own. Ask about your latte art and it looks at the photos on your own milk drinks. It can offer one-tap bag actions too: use 20 g, set what's left (back to full, say), mark it opened or unopened, freeze or thaw it, mark it finished, or put a finished bag back in the Stash. Nothing changes until you tap: a new draft is saved only when you choose Save in its editor, a change only when you tap Apply or Save, and an action only when you tap its button; check AI details before saving. *Ask the assistant* in a bag's ⋯ menu, an expanded recipe, a brew's details or Brew setup opens it about that item. A recipe draft can go straight to the timer, and gear the library knows can be added from the library with its cited grind ranges. The assistant sends your configured AI provider the last 20 messages and a short summary: your gear and coffee filters, the bags in your Stash, your recipe names, your 5 latest brews and your Brew setup settings, plus the item you asked about, which page you're on, and the latest six photos you added. Photos on your brews are sent only when your question is about how they look. It looks up anything else it needs, such as finished bags, older brews, full recipes, Insights, Discover, water recipes, the gear library and grind conversions. It can only look up what you can see in Brewlab, its lookups can't change anything, and each reply lists what it looked at. With an OpenAI-compatible provider whose model can't call tools, it instead gets a few lookups up front when your question is about them: up to 10 finished bags, your 15 latest brews and 20 recipes. With a provider that has web search (not OpenAI-compatible), it can look up what your records don't cover, such as a coffee on its roaster's site, and lists the pages it used; turn that off under the assistant's Web search setting. Opening the assistant continues your last conversation; New conversation starts over. The conversation is kept only on that device (never on the server) for 7 days by default, is cleared when you sign out, and can be set to 1 or 30 days or not kept at all. Turn it on or off for your account in Settings → AI & Discover.

## For next time (brew improvement suggestions)

When you log a brew, mark **How it brewed** on the scales, then add **Tasting notes** (the bag's own notes come first; words like sour, bitter, hollow also count toward For next time) and **How it went** (stalled, fast drawdown, channeling…) as tags. The optional **Flavour** scales include aroma intensity, from faint to pronounced. The timer also records when each step actually started. Both tags are brew-log filters. In a household, everyone a brew was for adds their own taste tags.

When a linked Stash bag lists the roaster’s tasting notes, each drinker can score them from **1 (not detected)** to **5 (dominant)**. Skip any note you didn’t assess. The brew keeps the note names with its ratings. **Insights → Taste → Roaster notes tasted** averages the scores you entered, with one result per cup or household brew. The combined scale also appears throughout Taste and as an **Outcome** on the Coffee and Brewing tabs. Charts that use five stops group each score at its nearest stop.

Turn on **Brew improvement suggestions** in Settings → Brewing → Brew suggestions (off by default) and, after a brew, Brewlab suggests one trial at a time, such as a change to grind, temperature, ratio, or pouring technique. By default it only speaks up when something's off (rated below 4★, or a tag that points to a problem); you can ask on any brew's Details page too.

You can return to a logged brew after tasting it, add your rating, tags and notes, and save without leaving the Details & rating or Edit brew screen. Request a suggestion there after saving; if you make more changes, save them first so the suggestion uses the latest details.

- **Without AI**, Brewlab uses the scales and tags to choose a trial. Sourness and fast flow can point to a finer grind. Uneven flow can point to a change in technique. For filter strength, try changing the dose at the same water weight. A weak, bitter cup can point to less water at the same dose. For espresso strength, try changing yield at the same dose. Try fewer pours or less agitation when the brew record points there. The directions follow the [Coffee Compass](https://www.baristahustle.com/coffee-compass/) and [Espresso Compass](https://www.baristahustle.com/the-espresso-compass/). Grind trials size from the recorded dial setting. The amounts in `catalog/brew-vocab.json` are starting estimates.
- **With AI** and *Use AI* enabled, Brewlab sends the brew details, everyone's feedback and recent comparable brews to the provider. The model chooses the size of the grind move from the brew results and prior attempts. A poor filter brew gets a measurable first move, and a good cup with a minor issue can get a smaller adjustment. Brewlab checks its direction, rounds to a usable dial setting, rejects outsized moves and falls back to rules of thumb if the provider can't give a usable suggestion.
- If two comparable brews of the same coffee differ in one setting and your scale answers fall on opposite sides of the target, Brewlab tries a value between them when the equipment allows it. It checks recorded pours and uses the plan where a pour record is missing.

**Re-brew** starts with the logged grind and pours. **Apply** starts with the previous brew's setup and enters the trial change. For a technique trial, confirm you tried it when saving the brew. If comparable brews get a higher rating from the same taster or tasters, Brewlab offers to save the tested setup and roast as the recipe or a new copy. You can also see the result in Brew Details after adding a rating later.

## Drip coffee makers

A brewer set to **Brews by itself** in Gear (drip coffee makers are) has no pour timer. **Ready to brew** shows what to do at the machine: how much to grind, how much water to fill, start, and anything else the recipe says, like stirring the carafe. *Start timing* is optional and goes in the log.

## Fellow Aiden recipes and brew.links

**Sync with Aiden** brings the profiles on your Aiden into Brewlab, Fellow's Drops and built-in ones included, and keeps your recipes and the Aiden the same, whichever side you changed.

With a **Fellow Aiden** in your gear, a recipe for it is its brew profile: Edit recipe offers only what the Aiden can do (the water on its dial, its ratios, the bloom, pulses and temperatures). **Save and send to Aiden** puts it on your Aiden and gives you its brew.link, to share or open in Fellow's app; change the recipe and send it again to update the same one. **Brew** offers to send it, moves the water to an amount the Aiden can be set to, and shows what to do at the machine instead of the timer. Going the other way, **Import a brew.link** (on the Aiden's recipes, or Settings → Brewing → Fellow Aiden) turns someone's link into a recipe. With an AI provider, the Brewlab assistant can write recipes for your Aiden, or change them, for you to review.

Fellow only makes brew.links for profiles saved on an Aiden, so this asks for your Fellow account once (Settings → Brewing → Fellow Aiden). It uses Fellow's own app service, which isn't public or documented and can change at any time; *Copy settings as text* always works. Details: [docs/AIDEN.md](docs/AIDEN.md).

## Prometheus metrics (Grafana)

Turn on **Settings → Data → Prometheus metrics** and Brewlab serves `GET /metrics` in the Prometheus text format (it's a 404 while off, the default). Scrape it like any target:

```yaml
scrape_configs:
  - job_name: brewlab
    scrape_interval: 60s
    static_configs:
      - targets: ["<brewlab-host>:7642"]
```

All metrics start with `brewlab_`. Among them:

| Metric | What |
| --- | --- |
| `brews_total`, `coffee_used_grams_total`, `water_used_grams_total` | Every brew logged, and what went into them |
| `brews_window{window}`, `coffee_used_window_grams{window}` | Today and the last 7 / 30 / 90 / 365 local days, so a dashboard works from the first scrape |
| `brews_by_<dim>_total`, `coffee_used_by_<dim>_grams_total`, `brew_rating_average_by_<dim>` | Per `coffee`, `roaster`, `origin`, `roast_level`, `process`, `recipe`, `method`, `brewer`, `grinder`, `filter`, `water`, `basket`, `prep` (puck prep steps), `accessory`, `drink`, `milk` and more (`none` = not recorded) |
| `brews_by_prep_tool_total{tool}`, `brew_rating_average_by_prep_tool` | Puck prep tools |
| `brews_by_target_time_total{result}`, `milk_used_grams_total` | Brews on target, short or over; milk used |
| `brews_by_rating_total{rating}`, `brew_rating_average`, `brew_ratio_average`, `brewing_streak_days` | Ratings, ratio, streak |
| `last_brew_*` | Timestamp, dose, water, rating, temperature and duration of the latest brew |
| `bags{status}`, `stash_remaining_grams`, `spent_total`, `spent_by_roaster_total`, `spent_this_year` | The Stash and spending (prices in your household's currency, named by `currency_info{currency}`) |
| `bag_remaining_grams`, `bag_size_grams`, `bag_used_grams`, `bag_brews_total`, `bag_price`, `bag_rating`, `bag_days_off_roast`, `bag_days_open`, `bag_freshness{state}` | Each bag not finished yet, labelled with id, name, roaster, origin, roast level, process and status; `state` is resting / peak / past for its rest window |
| `filter_left{id,name,brand}`, `filters_running_low` | The coffee filters you count |
| `spending_total{kind}`, `spending_by_month_total{month,kind}` | What you spent on `coffee`, `gear` and `filters` |
| `gear_cost{type}`, `accessories{kind}`, `gear_care_due` | What the gear in use cost, accessories by type, and care reminders due now |
| `gear_items{type}`, `coffee_filters`, `recipes{kind}`, `water_recipes`, `discover_*`, `tastings{verdict}`, `avoids`, `backups`, `last_backup_timestamp_seconds`, `database_bytes`, `info{version}` | Everything else |

With sign-in off, `/metrics` is open like the rest of the app: keep Brewlab on your LAN (see *Network exposure*). With sign-in on, Prometheus needs an admin's API token (Settings → Account → API tokens; choose **Never expires** so scraping doesn't stop) in `prometheus.yml`: `authorization: { credentials_file: /etc/prometheus/brewlab.token }` (or `credentials: <token>`) in the scrape job. Settings → Data → Prometheus metrics shows the job for your install. The metrics cover the whole household; a brew someone made for others carries the average of everyone's ratings of it. Caffeine metrics include local-day history, window totals and daily averages, and personal limits in milligrams. The `person_id` label uses numeric account IDs and `household` for the full-brew totals.

| Caffeine metric | What it reports |
| --- | --- |
| `brewlab_caffeine_estimated_by_day_milligrams` | Logged days in the last 400 local days, plus today |
| `brewlab_caffeine_estimated_window_milligrams` | Estimated total by window, such as `window="today"` |
| `brewlab_caffeine_daily_average_window_milligrams` | Average per calendar day in the window, from the first cup logged |
| `brewlab_caffeine_not_brewed_by_day_milligrams`, `brewlab_caffeine_not_brewed_window_milligrams` | The part from drinks you added by hand |
| `brewlab_caffeine_daily_limit_milligrams` | Each account’s configured reference limit |

History metrics carry their time in a label (`brews_by_month_total{month}`, `brews_by_day_total{day}` for the last 400 days, `brews_by_weekday_hour_total{weekday,hour}`, `spent_by_month_total`, `bags_bought_by_month_total`, `coffee_bought_by_month_grams_total`, `coffee_brewed_cost_by_month_total`), so charts show your whole history from the first scrape. Also: `brews_by_ratio_total`, per-method averages (dose, ratio, time, temperature), every bag you've had by roaster / origin / roast level / process with average bag ratings, `bags_by_tasting_note_total`, price per kg, cost per brew, and how long bags last.

### Grafana dashboard

<p align="center"><img src="docs/screenshots/grafana.png" alt="The Brewlab Grafana dashboard: the wordmark, At a glance tiles, brews per day and per month" width="85%"></p>

[`grafana/brewlab-dashboard.json`](grafana/brewlab-dashboard.json) is a ready-made dashboard: at a glance; brewing over time (daily for 400 days, monthly, rolling windows); the latest brew; when you brew (weekday × hour); ratings and ratios; gear (brews, coffee and ratings per brewer, grinder and method, plus method averages); recipes and water; coffee filters (brews, ratings and how many are left); baskets and puck prep; milk drinks; your coffee by roaster, origin, roast level and process (what you brew, how you rate it, every bag you've had, tasting notes); the stash (a table of every open bag with its rest window, coffee left per bag over time); buying coffee (spend and bags per month, bought vs brewed, cost of what you brewed, spend by roaster); everything you buy (coffee, gear and filters per month); caffeine estimates and daily limits; Discover, backups and the instance. In Grafana: *Dashboards → New → Import*, upload the file and pick your Prometheus data source. Money is shown as plain amounts in your household's currency (`brewlab_currency_info`). The file is generated: edit `scripts/grafana-dashboard.mjs` and run `node scripts/grafana-dashboard.mjs`.

## Discover and AI providers

Set a provider in the app under **Settings → AI & Discover → AI provider**: choose one, paste a key, then **Test connection**.

| Provider | Bag photo → fields | Weekly research |
|---|---|---|
| Anthropic | ✓ | ✓ web search |
| OpenAI | ✓ | ✓ web search |
| Google Gemini | ✓ | ✓ Google Search |
| OpenAI-compatible (Ollama, LM Studio, OpenRouter…) | ✓ if the model takes images | ✗ no web search, so research stays manual |

- **The key is write-only.** The app only reports whether one is saved. It's stored in `/data/secrets.json` (owner-only permissions), outside the database, so it's not in exports or backups.
- **Environment variables work too** (see [`.env.example`](.env.example)), and they take precedence when `LLM_API_KEY` or `LLM_BASE_URL` is set.
- **Without a provider everything still works:** bag photos use local OCR (Tesseract), and on *Discover → Refresh* you add candidates yourself (paste or import a roaster link).
- **Suggested coffees:** add candidates on *Discover → Refresh* as leads for the next AI research. The AI considers them alongside other coffees; a suggestion isn't guaranteed a place on the board. Without AI web search, the queued candidates are filtered and ranked directly. Suggestions added to a board leave the queue; the others remain, including when research fails or nothing is published. The refresh result explains what happened.

**Fetching a product link** in the Stash or Discover reads the page directly. With a provider that supports web search, Brewlab also sends the product URL (without its query string or fragment) to the provider to find missing details. Directly read values take priority; AI search results are estimates to check against the product page. If the site blocks automated requests and no details are found, paste details from the page or fill the form yourself.

**Adding a bag from a photo:** take a photo, choose one from your photos or files, paste an image, or drop it in (desktop). The image is converted to a JPEG on your device first, so iPhone HEIC photos and screenshots work. With a provider that has web search, Brewlab then looks the coffee up on the **roaster's own site**:
- it reads the product page with the same importer as a pasted link, falling back to what the search reported from that page;
- it fills only fields that are still empty, so the label and anything you typed always win;
- it shows which fields came from the web, and never guesses. If the coffee isn't found, the form says so.

"Look it up online" also works on a name and roaster you've typed in.

*Discover → Taste* shows what the board is based on. Chips show which coffees or traits you rate highly or low:
- **Ratings:** your Stash stars, brew ratings and tasting log, summarised by origin, process, roast and tasting notes.
- **How personal it gets:** popular picks with no ratings, a mix with 1–4 rated coffees, tailored picks from 5.
- **Your preferences, as tags,** in five sections: roasters, processes, roast level, origins and tasting notes. Each has **Preferred** and **Rather avoid** (soft: they steer the research and the ranking) and **Do not include** (hard: a matching coffee is left out). Tap a tag to switch it on or off, × to remove it, or type your own. Built-in tags start off: flavours (berries, citrus, chocolate …), processes, roast levels, and exclusions such as cinnamon-forward, co-ferments, fermentation funk, decaf, dark roasts, blends and robusta. The app suggests switching an exclusion on when you rate a few matching coffees low, and never does it by itself.
- **Exactly what the research is told,** shown word for word.

## Data and backups

Everything lives in the `brewlab-data` volume at `/data`: the database (`brewlab.db`), bag, gear and brew photos (`uploads/`), nightly snapshots (`backups/`, newest 14 kept unless you change it) and `secrets.json` if you saved an AI key, email or sign-in settings, or a Fellow account (it is never part of an export or snapshot).

Under **Settings → Data → Backups** you can *Back up now*, download or delete a snapshot, set how many to keep, or *Export all data (JSON)*. An export can be restored from the first-run setup of a fresh install. Tick *Include bag and brew photos* to include the image files in the JSON export. Nightly snapshots and standard JSON exports contain only the records. Turn on *Keep a copy of photos with the backups* to keep `backups/uploads/` up to date with each snapshot (only new and changed photos are copied; a deleted photo stays while an older kept snapshot may need it); to restore, put a snapshot back and copy that folder into `uploads/`. If your photos are too large for a JSON export, or you want a copy of the whole installation, copy the data volume:

```bash
docker compose cp brewlab:/data ./brewlab-data-copy
```

**Moving some items, not everything:** an item's ⋯ menu → *Export Brewlab JSON…* saves it (with the gear, water and coffee it uses) as a Brewlab JSON file, and the + on the Recipes, Stash, Gear and Water pages → *Import Brewlab JSON…* adds such a file next to what's already there. *Settings → Data → Move items between Brewlabs* exports any or all of them at once. Items you already have are skipped, and links between items in the file are kept. The file keeps everything Brewlab knows about an item: grind category, grind ranges, water recipes and their concentrates. Personal bag details are only included when you tick them.

To restore a snapshot: stop the app, copy it over `/data/brewlab.db` (delete any `brewlab.db-wal` / `-shm` beside it), make sure it's owned by the app user (uid 1000), and start again:

```bash
docker compose stop
docker run --rm -v brewlab_brewlab-data:/data alpine sh -c 'cp /data/backups/<snapshot>.db /data/brewlab.db && chown 1000:1000 /data/brewlab.db && rm -f /data/brewlab.db-wal /data/brewlab.db-shm'
docker compose start
```

## Configuration

All optional, set as environment variables. Compose reads a `.env` file next to `docker-compose.yml`.

| Variable | Default | Purpose |
|---|---|---|
| `TZ` | `UTC` | Time zone for the Monday 08:00 refresh, nightly backup and "today". |
| `TRUST_PROXY_HOPS` | *(unset)* | How many reverse proxies are in front (usually `1`). Then sign-in cookies are secure over HTTPS and wrong-password limits count each visitor's address, not the proxy's. |
| `OIDC_*`, `LDAP_*` | *(unset)* | Single sign-on set by the server instead of in Settings → Household; see [docs/HOUSEHOLD.md](docs/HOUSEHOLD.md). |
| `SMTP_*`, `PUBLIC_URL` | *(unset)* | Email for password resets, invites and reminders, set by the server instead of in Settings → Household → Email. |
| `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL`, `LLM_BASE_URL` | *(unset)* | AI provider via environment instead of the in-app form. `LLM_MODEL` is required except for Anthropic. |
| `BACKUP_KEEP` | `14` | Snapshots to keep, unless set in Settings → Data → Backups. |
| `DISABLE_CRON` | *(unset)* | `1` turns off the weekly refresh and nightly backup. |
| `FELLOW_API_URL` | Fellow's service | Where Fellow Aiden profiles are sent (tests point it at a stand-in). |
| `IMPORT_ALLOW_HOSTS` | *(unset)* | Hosts the link importer may fetch even though they're private addresses (normally refused). |
| `LIBRARY_REPO` | `cmerkle/brewlab` | The GitHub repo (`owner/name`) used for "Suggest to the library", Settings → App → About's links and the optional update check. Set it if you run a fork. |
| `SEED_DIR` | `/app/seed-data` | Optional starting data for a new install (see [`seed-data/README.md`](seed-data/README.md)). |

## Development

```bash
npm ci
npm run build            # Vite → dist/public, tsc → dist/server.js
npm run typecheck
npm test                 # unit tests (run after build)
HOST=127.0.0.1 PORT=3100 DATA_DIR=./.dev-data DISABLE_CRON=1 npm start
```

Works on Node 20+; the image runs Node 24.

End-to-end checks (Playwright) live in `tests/e2e`:

```bash
cd tests/e2e && npm i && npx playwright install chromium
# first-run setup, on an EMPTY install:
docker run -d --rm --name brewlab-empty -p 127.0.0.1:3103:7642 ghcr.io/cmerkle/brewlab:latest
BASE=http://localhost:3103 npm run onboarding
# layout audit (phones, foldables, desktop), on a fresh install with demo data loaded:
docker run -d --rm --name brewlab-demo -p 127.0.0.1:3104:7642 ghcr.io/cmerkle/brewlab:latest
curl -XPOST localhost:3104/api/setup/demo && curl -XPOST localhost:3104/api/setup/complete
ONLY="iPhone SE portrait" BASE=http://localhost:3104 npm run layout   # one viewport per run keeps memory low
# README screenshots (same demo install):
BASE=http://localhost:3104 node screenshot-data.mjs
BASE=http://localhost:3104 npm run screenshots
```

Before tagging a release, rehearse the update on an older install: `scripts/upgrade-test.sh [old-ref]` builds the old version and this checkout, loads the demo data into the old one, then starts the new one on the same volume and checks nothing was lost (default old-ref: the latest `v*` tag).

## Contributing and bug reports

Gear and grind ranges are the most useful contributions, and they're plain JSON: see [CONTRIBUTING.md](CONTRIBUTING.md). Found a bug? **Settings → App → About → Report a bug** opens a GitHub issue with your version and device filled in. Security problems: see [SECURITY.md](SECURITY.md). Ideas for later releases are in [ROADMAP.md](ROADMAP.md).

## License

[MIT](LICENSE)
