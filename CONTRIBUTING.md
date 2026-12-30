# Contributing

Thanks for helping! The most useful contributions are **gear** and **grind ranges** — they're plain JSON, no code.

No source or no time to write the entry? [Open an "Add gear to the library" issue](https://github.com/cmerkle/brewlab/issues/new?template=gear.yml) (also in Brewlab under Settings → App → About).

## The easy way: from the app

Add the gear to your own Brewlab (Gear → Grinders or Brewers → "+" → *New blank grinder…* / *New blank brewer…*), fill in its details and Kind, and save. Then, in its editor:

- **Suggest this gear to the library…** turns custom gear into a library entry.
- **Suggest a change to the gear library…** (on gear you added from the library) proposes your grind ranges for that entry.

Brewlab checks the entry with the same rules as CI, tells you what's missing (usually a source link for grind ranges), and gives you **Copy**, **Download**, and **Open on GitHub** — which opens a new file in this repo with the entry filled in, so "Propose new file" makes the pull request. Nothing is sent from your Brewlab.

## Add gear to the library

One file per model in `catalog/gear/<id>.json` (the `id` must match the file name, lowercase with dashes):

```json
{
  "id": "acme-hand-grinder",
  "version": 1,
  "name": "Acme Hand Grinder",
  "brand": "Acme",
  "type": "grinder",
  "category": "hand-grinder",
  "details": "Hand grinder; settings counted in clicks from zero.",
  "units": "clicks"
}
```

- `type`: `grinder` or `brewer`.
- `category`: one of `hand-grinder`, `electric-grinder`, `blade-grinder` (no `units`, `burrs` or `grindRanges`), `cone-dripper`, `flat-bottom-dripper`, `hybrid-dripper`, `immersion-dripper`, `aeropress`, `rapid-brewer`, `french-press`, `moka-pot`, `espresso-machine`, `batch-brewer`, `cezve`, `cold-brew-maker`, `siphon`, `other` (a brewer that fits none of these). Recipe templates match brewers by category.
- Brewers must set `defaultMethod`, one of the brew methods below (see "Brewers need a grind category"), and can list `variants`. A grinder lists `variants` only when its `coffeejsonId` covers versions with different dials: the version (or versions, when they share a dial) this entry is for ("Gen 1"). Two grinders may share a `coffeejsonId` only when each names other versions.
- `coffeejsonId` (optional): the model's id in [CoffeeJSON's gear registry](https://coffeejson.org), so CoffeeJSON recipes link to it. A grinder only when the registry entry is the same grinder with the same dial (its settings are used as written); a brewer by family (`hario-v60` for every V60 size). It must be a current id in `catalog/coffeejson-gear.json` (a copy of the registry; `npm run check:catalog` checks it). If the registry has added your model, replace that file with the registry's latest `registries/gear.json`.

## Grind ranges need a source

A grinder may include `grindRanges` — the low/high setting **per brew method** — only with a `rangeInfo` that says where they came from:

```json
"grindRanges": {
  "scale": "settings 1–40", "min": 1, "max": 40, "step": 1,
  "methods": { "pourover": { "low": 13, "high": 14 }, "espresso": { "low": 2, "high": 6 } }
},
"rangeInfo": { "confidence": "manufacturer", "source": "https://…", "note": "What the source says, quoted." }
```

`step` is one click or mark of the dial. If the dial also stops between them, add `"stepless": true`, so a setting someone types is kept as it is.

- `confidence`: `manufacturer` (the maker's manual, chart or site) or `community` (a published community chart). Both **must** cite a `source` URL.
- Brew methods, finest to coarsest: `turkish`, `espresso`, `moka`, `aeropress`, `rapid` (OXO Rapid Brewer), `pourover` (V60), `batch` (drip coffee maker), `immersion` (French press), `coldbrew` — keep this order in `methods`, `notes`, `unsupported` and `estimated`. Give every method the grinder can do a range; list the ones it can't do in `grindRanges.unsupported` (e.g. `["turkish", "espresso"]` for a filter grinder) and say why in a `notes` entry (`npm test` checks every method is one or the other). There's no `espressoCapable` field any more: that's `"espresso"` in `unsupported`.
- Transcribe what the source says per brew method. Don't convert microns or size bands into methods yourself.
- **Estimates** fill the gaps a source leaves (e.g. a chart without cold brew). List them in `rangeInfo.estimated` and say how they were worked out in `rangeInfo.estimateNote` — extrapolated from the grinder's own cited ranges, never invented. The rules live in `catalog/estimate-rules.json` (cold brew = the French press range moved half its width coarser; Rapid Brewer = middle of AeroPress to middle of pour-over; …): in Brewlab, add the grinder with its cited ranges and tap **Estimate the empty rows** in the gear editor, then "Suggest to the library". `npm test` checks rule-made estimates match the rules; a range you anchor by hand (e.g. around a maker's single suggested setting) needs its own sentence in `estimateNote`. The app marks them “est.”. At least one range must come from the source.

```json
"rangeInfo": { "confidence": "manufacturer", "source": "https://…", "note": "…",
  "estimated": ["coldbrew"], "estimateNote": "Estimated by extrapolating the cited ranges: cold brew = the French press range moved half its width coarser." }
```
- Bump `version` when you change an existing entry. Installed copies that still match the library take the new ranges at startup; copies the user edited only gain methods they don't have.

## Brewers need a grind category

Every brewer has a `defaultMethod`: the grind range it uses on the user's grinders (`pourover` for a V60, Chemex or siphon, `immersion` for a French press or Clever, `turkish` for a cezve, `coldbrew` for a cold brew maker …). Recipes can still choose another (a Switch brewed as pour-over).

## Recipe templates

`catalog/recipes/<id>.json`. The grind is a **position** (0–1) inside the method's range on the user's grinder, so one template works on any grinder with ranges. Templates name the brewers they fit by library id and/or category.

## Water recipes

`catalog/water/<id>.json`: a base (`distilled`, `ro` …), a volume (`ml`, `L` or `gal`) and additives by id with an amount and unit. Every water recipe needs an **https** `source`. Optional `stated` holds the source's own GH/KH/TDS. CI checks that it matches what the additives add up to, within 10%.

Bases and additives live in `catalog/water-additives.json`. An additive's `ref` says what `amount` of it adds to `volume` of water (GH and KH in ppm as CaCO₃). Use `null` for a value the maker doesn't publish, never a guess. A `published` strength needs a `source` link. A `calculated` one (pure salts from molar mass, or a published concentrate worked out from its salts) says how in its `note`. Quote only numbers from a source, and link to it. Don't copy its text.

A base water can have a `note` that stays visible in the editor, and optional background `info` that opens from the ⓘ next to Base water.

## Coffee filters

`catalog/filters/<id>.json`: one file per product line, with `name`, `brand`, `material` (`paper`, `cloth`, `metal`, `other`), an optional `color` (`white` or `natural`), its `sizes` (`label`, the one shape it is in `fits`, and the `packs` it's sold in, if the maker says) and an https `source`: the maker's own page, or a shop's product page when the maker has none. A size with its own page can have its own `source`.

Shapes are listed in `catalog/filter-fits.json`. A brewer's `filterFits` says which shapes it takes, for example `[{ "fit": "cone-02" }]`; add `methods` when a shape is only for some grind categories.

An espresso machine can list the baskets it comes with: `"baskets": [{ "id": "double", "name": "Double", "grams": 18 }]`, with `basketsSource` linking to the
maker's page or manual that says how much coffee each holds.

## Coffee words

`catalog/coffee-vocab.json` holds the bag form's lists: roast levels (with other spellings to match and a rule-of-thumb rest / peak window in days), processes, origins and tasting-note suggestions. Add an origin or process there, not in the code.

## Discover's built-in tags

`catalog/gear-care.json` holds the gear care reminders. `global` ones are the maintenance intervals in Settings (one for grinders, one for brewing machines, by `categories`); the others are suggestions people can add to one piece of gear. `amount` counts `g` ground or `brews`; null = not counted. Give a source for the numbers.

`catalog/taste-defaults.json` holds the tags Discover → Taste starts with (all off), per section and list. `words` are extra words that count as a match.

## What CI checks

`npm run check:catalog` (CI runs it on every pull request) explains each problem in plain words:

- the file is valid JSON matching the format, and its `id` matches the file name (ids are unique);
- grind ranges have `rangeInfo` with `confidence` `manufacturer` or `community` and an **https** `source` — drafts aren't accepted;
- each range has low ≤ high and sits inside the grinder's `min`/`max`;
- `type` and `category` agree (grinder ↔ `*-grinder`), only grinders have ranges, only brewers have `defaultMethod`, and every brewer has one;
- methods listed in `rangeInfo.estimated` have a range, come with an `estimateNote`, and aren't all of them;
- recipe templates only refer to gear that exists;
- filters cite an https source, and filters and brewers only use shapes that exist;
- water recipes only use bases and additives that exist, in units their strength can be converted to, cite an https source, and match their stated GH/KH.

## Before you open a pull request

```bash
npm ci && npm run build && npm run check:catalog && npm run typecheck && npm test
```

`npm test` also checks that no gear is hardcoded in `src/` and that no personal data slipped into the repo.

For code changes, run the end-to-end checks in `tests/e2e` too (see the README).
