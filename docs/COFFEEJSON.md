# CoffeeJSON

[CoffeeJSON](https://coffeejson.org) is an open (CC0) format for coffees and brew recipes: a JSON envelope
`{ "coffeejson": "1.x", "beans": [ … ], "recipes": [ … ] }`, a gear registry of kebab-case ids, and share
links that carry the document in the URL (`https://<host>/r?d=<base64url of the JSON, or of zlib(JSON)>`).
Brewlab reads any 1.x document and writes version `1.4`. The code is `src/shared/coffeejson.ts` (reading and
writing, pure), `src/server/routes-coffeejson.ts` (decoding links, endpoints) and `src/web/brew/CoffeeJson.tsx`
(the sheets).

Brewlab follows the specification (CoffeeJSON 1.4, `docs/spec` in the format's repository) and its
integration guide, with one deliberate difference: **grind conversion**. The format defines no conversion
between grinders. Brewlab converts a setting to your grinder with its usual positional interpolation (see
below), because that is one of its defining features. What the format requires around it still holds: the
sender's setting is always shown as written, a converted value is labelled as Brewlab's conversion and never as
the recipe's own number, and microns are never applied to a dial.

## Opening

*Import CoffeeJSON…* in the + menu on Recipes and on the Stash (also on an empty Recipes page) opens the
same sheet. It takes a link, a QR code or a `.json` / `.coffeejson` file, and the
server decodes it (`POST /api/coffeejson/read {text, langs}`).

**QR codes** (`src/web/brew/QrScanner.tsx`): *Scan…* opens the camera live (the back camera on phones; it needs https)
and reads a code as soon as it's in view. *Choose a photo of the code…* reads one from a photo instead, and is the way in
without a camera. Decoding happens in the browser with jsQR, loaded only when the scanner opens, and the camera turns off
when the scanner closes. A code is a share link, decoded like a pasted one. The spec also allows a *hosted* code: a link
to a page that serves the document (no `?d=`, for example `coffeejson.org/r/?s=…`). Reading one would mean fetching that
page, and Brewlab never fetches CoffeeJSON links, so it says how to get the file from the page instead. A code that
isn't a link, or isn't CoffeeJSON, says so. A document with one recipe and no coffee opens straight
in the recipe editor. Anything else lists its **coffees** (*Add to Stash…*) and **recipes** (*Open*; a
recipe marked `recommended` shows "Roaster's pick"). Nothing is stored until you save in the bag or recipe
editor, and closing an unsaved recipe asks first.

**Decoding** follows `docs/transport.md` exactly, and the format's scan vectors are a unit test:

- Any http(s) host, keyed on `d`. The query is form-decoded, so a bare `+` is a space. ASCII whitespace is
  removed, either Base64 alphabet is read, and padding is ignored.
- The first byte decides: `{` is JSON, a zlib header is inflated with an 8192-byte output bound, and
  anything else is refused.
- Text is strict UTF-8, the document is capped at 8 KB, and a file's BOM is dropped.
- **Links are never fetched**: the document is inside the link.
- Files are capped at 512 KB; at most 50 coffees, 50 recipes and 50 steps are read.

**Failures** carry the format's own kinds (`kind` in the 400 answer), each with its own message:
`no_payload`, `malformed_base64`, `unrecognized_encoding`, `damaged_compression`, `too_large`, `not_utf8`,
`not_json`, `not_a_document`, `unsupported_version`, `empty_document`, `not_a_url`, `not_http`.

**Damaged parts** never cost the rest (the format's *Repairs*): an entry of `beans`/`recipes`/`tastings` that isn't an
object, or a collection that isn't a list, is left out and the sheet says so. It doesn't count, so a recipe beside the
one coffee left is for that coffee. Only a document with nothing left is refused (`empty_document`). A member of the
wrong type and blank text read as absent.

**The envelope:**

- `coffeejson` must be `MAJOR.MINOR` with major 1. A newer minor is read; `"1"`, `"1.0.0"` and `"01.0"` are
  refused.
- A document needs a non-empty `beans` or `recipes`.
- `generator` is shown ("Made with …") and changes nothing.
- Tastings aren't opened (they're someone's own cups); the sheet says how many were left out.

### Recipes → the recipe editor

- **Units:** °F becomes °C and ounces become grams. Brew water in millilitres counts as 1 g per mL, the format's own
  rule, so nothing is said about it. A unit the spec doesn't define makes that value missing, and so does a mass, brew
  water or pressure at 0 or below (or a window with such a bound).
- **Windows:** a window (`min`/`max`) uses its middle, and the note says Brewlab worked it out.
- **Brew time as a window:** `finish_window_s` goes in the notes as given ("Brew time in the recipe: 2:30–3:00"). The
  target time is `finish_s` when the recipe has one, else the window's end (its start when that's all there is), with a
  note. A time longer than a target can be (10 hours) leaves the target empty, and says so. Shared again, the window
  goes as it came; changing the target time replaces it with your `finish_s`.
- **Water and ratio:** water comes from the ratio only when the recipe gives no water. When the amounts and the
  ratio disagree, the amounts win, with a note.
- **Basis:** `basis: "yield"` keeps the yield as the water field, as Brewlab's espresso recipes do. An unknown
  basis is read from what's there.
- **Brewer:** your brewer whose *CoffeeJSON id* matches (former registry ids resolved). Otherwise the recipe
  keeps the brewer's name: the registry's name for a known id, else the sender's label.
- **Grind** (never guessed):
  - your grinder with the same CoffeeJSON id gets the recipe's setting as written;
    When the recipe and your grinder both name a version (`variant`, like "Gen 2") and they differ, it isn't the same
    grinder: the setting is never used as it is. It's converted when Brewlab has ranges for the version the recipe
    names, else left empty. When only one names it, the setting is used, with a note. Case,
    spacing and punctuation don't count;
  - otherwise, when the recipe names a grinder Brewlab has ranges for (yours, or the library's), Brewlab
    converts the setting to your grinder;
  - a setting written as a bare number (`22`) is read as "22";
  - a size or microns only leaves the setting empty;
  - the sender's grinder, setting and size always go into the notes, and the editor's note says which
    happened. Switching grinders converts again.
- **Steps:**
  - Steps keep their order.
  - A step **pours when it has a time and a water target, whatever its kind** (the format's data guard).
    It keeps its kind: a stir to 225 g is named "Stir", with its water target. Only a pour, or a kind Brewlab doesn't
    know, is named as a pour.
    `to_water` is cumulative, and labels like "Bloom", "Pour 2" or "Drawdown" are Brewlab's own names.
  - A water target without a time stays in the step's words. Untimed prep before the first timed step goes
    into the notes ("Before you start"). An unknown kind is a plain step. `finish_s` ("seconds from brew start to the drawdown / brewer-removal cue — for espresso, the target shot time") is the recipe's **target time**, both ways; a recipe saved before target times, whose last step is a *Finish* step without water, still sends that step's time as `finish_s` when it has no target.
  - A recipe with no timed steps (steps are optional in the format) gets one to start from, all the water at 0:00, labelled
    as Brewlab's: a Brewlab recipe needs a step to save or time. Shared unchanged, the recipe still sends no steps.
- **The rest, into the notes:**
  - description and notes;
  - espresso pressure, pre-infusion and basket;
  - additions, each with its amount, temperature and note ("Iced." when ice is one);
  - author and source link.
- **Filter:** `filter` is the recipe's first coffee filter, as its material and name. A second one, or whether it goes under
  the coffee or on top, is a `Filters: …` paragraph in the notes. Reading one links it to a filter of yours only when the
  name is exactly the same; otherwise the recipe keeps the name. A filter
  given only by material goes into the notes.
- **Milk:** on an espresso or moka recipe, the first `milk` addition also fills the recipe's milk (its amount in grams;
  ounces converted) and, when a part of its note names one of Brewlab's milks or drinks ("Latte, Oat milk"), the milk
  type and the drink. Sharing a recipe with milk sends one `milk` addition: the grams, and the drink and milk in its
  note (the format has no drink field). A drink without milk (an Americano, a plain espresso) goes in the notes as its
  own paragraph, `Drink: Americano.`, and reading an espresso or moka recipe takes that paragraph back into the drink. A
  milk addition the milk fields say in full isn't repeated in the recipe's notes.
- **Translations:** a document's own translations (`localizations`) are picked by BCP-47 lookup from your
  browser's languages. The document's own language counts if it comes first. Step wording is used only when
  it lines up with the steps.
- **Its coffee:** a recipe's coffee is its `bean_ref`, matched exactly (a broken or duplicated id links
  nothing and never falls back), else the document's only coffee. If that coffee is in your Stash (or added
  from the sheet), the recipe opens linked to the bag; otherwise it keeps the coffee's name.

### Coffees → the bag editor

*Add to Stash…* opens the bag editor filled in. A bag of yours with the same name and roaster (not finished) is
shown as "In your Stash", with *Add another bag…*. The mapping is data: `coffeejson` in
`catalog/coffee-vocab.json` (`roastTo`/`roastFrom`, `processes`, `decaf`, `origins` with ISO country and
region), validated with the vocab.

| CoffeeJSON | Bag |
|---|---|
| `name`, `roaster.name`, `url` | name, roaster, product link (a nameless coffee is named from its roaster and origin, with a warning) |
| `origin` (one item) | the Stash's origin for its country (and region, e.g. Indonesia (Sumatra)); its producers → producer, altitude → elevation (metres; feet converted; an altitude with only a `max` is kept in the notes); other regions, lot, harvest → notes |
| `origin` (`type: "single"`, several items) | still one coffee: the places' origins, varietals, producers and processes together, elevation from the lowest to the highest, and each place in the notes ("From: …") |
| `origin` (a blend: stated, or several items with no type) | "Blend (several origins)" with one component per item: origin (from country and region), name (the item's, else a region the Stash has no word for), its own process, varietals, producers, altitude and `percentage` as the share. The format has no rule that shares add up; Brewlab's (all given = 100, some given < 100) does, so shares that fail it are left out with a warning and listed in the notes. Harvests → notes |
| `varietals` (bean or item) | variety; a species name among them (CoffeeJSON's varietal registry lists species: Robusta, canephora, Liberica…) is the species instead (owner's choice 2026-12-16: the format has no species field) |
| `process` | a Stash process when the list matches one (`anaerobic` + `natural` = Anaerobic natural), else the words |
| `roast_level` | the Stash's roast level (`light_medium` = Medium-light); an unknown value is ignored |
| `roast_date` | roast date (a future date is left out, with a warning) |
| `rest_days` | both ends → the bag's own rest window; one end only → notes (the other end is never assumed) |
| `roaster_notes` | tasting notes, with "Tasting notes are <roaster>'s" in the notes |
| `description` | quoted in the notes as the roaster's words, never read for facts |
| `decaf` | the bag’s separate Decaffeination setting, independent of Process. CoffeeJSON carries the flag for the whole bag |
| `drying_method`, `roast_agtron`, `production_roaster`, `form`, `preferred_extraction` | notes, as stated |
| `certifications` | notes, as "the roaster states (not checked)" |

### What came in is kept

A recipe or bag saved from CoffeeJSON keeps the element it came from with what it opened as (`coffeejson`
column on `recipes` and `inventory_items`: `{ raw, base }`, ≤ 64 KB, never sent with the recipe or bag, only
`fromCoffeeJson`). Sharing it again sends that element. Only the fields you changed since opening are
replaced: present values win and absent ones are removed. Everything else rides along: windows, millilitres,
author, links, images, additions (a changed milk replaces only the `milk` addition), translations, and members Brewlab doesn't know. The format asks this of a
round trip. Changed wording drops its own translations and keeps the rest (`keepTranslations`):
each step's translated wording follows its step, and `lang` stays. Changed numbers drop none. A
changed grind replaces the grinder and setting and keeps the sender's size and microns. `bean_ref` and a
coffee's `id` aren't sent: a share links its recipes by putting them in the same file. A new dose replaces the sender's
`ratio` too, which would no longer match; their water stays unless it was stated only by that ratio. The share says
`1.4`, so values 1.4's vocabularies don't define (a newer minor's, or a mistake) go out the way the spec reads them:
categorical ones as `other`, ordered scales and claims dropped, `basis` and `origin.type` worked out again, a measurement in
an unknown unit dropped. Members Brewlab doesn't know still ride along. An element over 64 KB isn't kept, so the recipe or
bag saves and is written fresh when shared. Copies and recipes
written in Brewlab are written fresh, and the share sheet says which it is.

## Sharing

- **A recipe:** ⋯ → *Share as CoffeeJSON…* (`GET /api/recipes/:id/coffeejson`).
- **A bag:** ⋯ → *Share as CoffeeJSON…* (`GET /api/inventory/:id/coffeejson?recipes=1&notes=1`). It sends the
  coffee only, never the bag's size, price, the dates you bought or opened it, ratings or notes. Options: include
  your own recipes for it (up to 50 and within the 512 KB file limit, linked to it by being in the same file; a household member's aren't sent), and whether its tasting notes are the
  roaster's (sent as `roaster_notes`; off leaves them out). What CoffeeJSON can't say (a custom origin or
  process, a roast level it lacks) is listed under "Not included".
  Variety and species go out as `varietals` (species after the varieties); producer as a `producers` entry and
  elevation as `altitude` on the origin's item (in metres: `value`, or `min`/`max` for a range). A saved rest window goes out as `rest_days`. A blend goes out as `origin.type: "blend"` with an item per
  component (country/region from the Stash's origin, else the origin as its region; its own process, varietals,
  producer, altitude, and `percentage` when the share is given), and no bean-level `process`.
  CoffeeJSON shares decaf status as a single flag for the whole coffee. Named decaffeination methods and
  component decaffeination details appear under “Not included”. Brewlab’s own data export preserves them.

Both give a **link** on `coffeejson.org` with the document compressed inside it (left out past 8 KB) and a
**file** (`<name>.json`). Whoever opens the link in a browser sends what's in it to that site; Brewlab itself
sends nothing anywhere.

A recipe's water recipe, secondary grind setting, roast level and "for pre-ground coffee" have no place in the format: the share lists them
under "Not included".

Written fresh:

- Gear with a registry id goes as `{ id, label }` with the registry's name (and the size or version as `variant`
  for gear with exactly one), never your own name for it. Anything else goes as `custom` with its name.
- The grind is your grinder's setting as text ("90 clicks"). A blade grinder has no dial: its `size`, and how long it ran as the setting ("12 s").
- Brewlab's default step names are left out, and every string is NFC.
- Output passes the format's runtime and authoring JSON Schemas. A round trip that carries members the authoring
  schema doesn't know passes the runtime schema (`tests/coffeejson.test.mjs`).

The endpoints only read the database, so they work in the demo too.

## Gear ids

Gear has a `coffeejsonId` (the gear editor's *CoffeeJSON id*; catalog field `coffeejsonId`):

- **Grinders:** only when the registry entry is the same grinder with the same dial, because a matching
  grinder's setting is used as it is. Ambiguous registry entries (several dials or burr options under one id)
  are left unmapped.
  An entry whose id covers versions with different dials names its own in `variants` (`["Gen 1"]`; several when they
  share a dial), the gear editor's *Version*. Installed library grinders get it at startup while they have none.
  Two library grinders may share an id when they name different versions (the Ode Gen 1 and Gen 2 are both
  `fellow-ode`): the version the sender names picks which one a setting is converted from.
- **Brewers:** the family id (`hario-v60`), with the size as CoffeeJSON's `variant`.
- Library gear gets the library's id at startup while yours is empty (`fillGearCoffeeJson`). Setting it
  yourself (or clearing it, saved as `""`) wins and stays.

`catalog/coffeejson-gear.json` is CoffeeJSON's gear registry (CC0), copied from the format's repository
(`registries/gear.json`). Update it by replacing the file. It gives known ids their name and resolves former
ids (aliases) to current ones. `npm run check:catalog` and `npm test` fail if a library `coffeejsonId` isn't a
current registry id.

## Tests

- `tests/coffeejson.test.mjs` covers:
  - the format's 44 scan vectors and its BOM file;
  - every valid fixture opening;
  - the format's repair vectors (broken values) and round-trip vectors (the extraction-yield one is skipped: Brewlab
    doesn't open tastings);
  - output against both schemas (ajv, dev only);
  - coffees, association, steps and additions, translations;
  - the carried round trip;
  - the API, including Stash matching and bag shares without personal fields.
- The fixtures and schemas are copied from the format's repository into `tests/fixtures/coffeejson/` (CC0).
- `tests/e2e/coffeejson-scan.mjs` scans a code live (Chromium's fake camera plays a QR the test makes) and from a photo,
  and checks that hosted and non-CoffeeJSON codes are refused.
- `tests/e2e/coffeejson.mjs` covers:
  - opening a link and a file, conversion, save;
  - sharing as it came;
  - a roaster's bag into the Stash, its recipe linked, the bag shared.
