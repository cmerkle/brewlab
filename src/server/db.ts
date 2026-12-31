import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

export const DATA_DIR = process.env.DATA_DIR || "/data";
export const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, "brewlab.db");
export const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(DATA_DIR, "uploads");

export type DB = Database.Database;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);

-- User preferences (units, default ratio, Discover on/off …), JSON values.
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS gear_items (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('grinder','brewer','other')),
  brand TEXT,
  details TEXT,
  units TEXT,
  burrs TEXT,
  espressoCapable INTEGER,
  variants TEXT,           -- JSON array
  grindRanges TEXT,        -- JSON (see src/shared/grind.ts GrindRanges)
  defaultMethod TEXT,      -- brewers: which grind-guide method they use by default
  builtin INTEGER NOT NULL DEFAULT 0,  -- legacy (pre-catalog); no longer used
  catalogId TEXT,          -- library entry this was installed from (catalog/gear/<id>.json)
  catalogVersion INTEGER,
  category TEXT,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS inventory_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  roaster TEXT,
  origin TEXT,
  processMethod TEXT,
  decaffeination TEXT,
  roastLevel TEXT,
  roastDate TEXT,
  purchaseDate TEXT,
  openedDate TEXT,
  finishedDate TEXT,
  amountG REAL,
  price REAL,
  url TEXT,
  rating INTEGER,
  notes TEXT,
  photo TEXT,              -- /uploads/<file> attached from the photo import
  source TEXT NOT NULL DEFAULT 'manual',
  status TEXT NOT NULL DEFAULT 'unopened',
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS water_recipes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  baseId TEXT,
  baseName TEXT,
  baseGh REAL,
  baseKh REAL,
  volume REAL NOT NULL,
  volumeUnit TEXT NOT NULL,
  additives TEXT NOT NULL DEFAULT '[]',
  notes TEXT,
  source TEXT,
  catalogId TEXT,
  catalogVersion INTEGER,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);

-- Coffee filters (Gear -> Filters). fits: JSON list of shape ids (catalog/filter-fits.json).
CREATE TABLE IF NOT EXISTS coffee_filters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  brand TEXT,
  material TEXT NOT NULL DEFAULT 'paper',
  color TEXT,
  size TEXT,
  fits TEXT NOT NULL DEFAULT '[]',
  packSize INTEGER,
  notes TEXT,
  source TEXT,
  catalogId TEXT,
  catalogSize TEXT,
  catalogVersion INTEGER,
  stockCount INTEGER, -- how many there were at stockFrom; null = not counted
  stockFrom TEXT,
  price REAL, -- what a pack cost, in the household's currency
  acquiredDate TEXT,
  packs TEXT NOT NULL DEFAULT '[]', -- packs bought since: JSON [{date, price}]
  ownerId INTEGER NOT NULL DEFAULT 1,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS recipes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  brewerId TEXT,
  brewerName TEXT,
  method TEXT,
  coffee TEXT,
  doseG REAL NOT NULL,
  waterG REAL NOT NULL,
  tempC REAL,
  grinderId TEXT,
  grinderName TEXT,
  grindSetting TEXT,
  grindSecondary TEXT,
  steps TEXT NOT NULL DEFAULT '[]',
  notes TEXT,
  favorite INTEGER NOT NULL DEFAULT 0,
  starter INTEGER NOT NULL DEFAULT 0,
  inventoryId INTEGER REFERENCES inventory_items(id) ON DELETE SET NULL,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS brews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipeId INTEGER,
  recipeName TEXT,
  brewerId TEXT,
  brewerName TEXT,
  method TEXT,
  coffee TEXT,
  doseG REAL,
  waterG REAL,
  tempC REAL,
  grinderId TEXT,
  grinderName TEXT,
  grindSetting TEXT,
  grindSecondary TEXT,
  steps TEXT,
  inventoryId INTEGER REFERENCES inventory_items(id) ON DELETE SET NULL,
  rating INTEGER,
  notes TEXT,
  totalTimeSec INTEGER,
  brewedAt TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS board_editions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  weekLabel TEXT NOT NULL,
  seasonNote TEXT,
  createdAt TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS picks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  editionId INTEGER NOT NULL REFERENCES board_editions(id) ON DELETE CASCADE,
  rank INTEGER,
  kind TEXT NOT NULL DEFAULT 'pick',
  name TEXT NOT NULL,
  roaster TEXT,
  origin TEXT,
  processMethod TEXT,
  tastingNotes TEXT,
  roastLevel TEXT,
  priceAmount REAL,
  priceText TEXT,
  url TEXT,
  whyFit TEXT,
  brewTip TEXT,
  funkRisk TEXT,
  status TEXT NOT NULL DEFAULT 'new',
  inventoryState TEXT NOT NULL DEFAULT 'not_added'
);

CREATE TABLE IF NOT EXISTS tastings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  roaster TEXT,
  origin TEXT,
  processMethod TEXT,
  verdict TEXT NOT NULL,
  notes TEXT,
  createdAt TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS avoids (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  roaster TEXT,
  origin TEXT,
  processMethod TEXT,
  reason TEXT,
  url TEXT
);

CREATE TABLE IF NOT EXISTS refresh_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  lastRunAt TEXT,
  lastStatus TEXT,
  lastNote TEXT
);

-- Manual research step: candidates entered by the user (or an external pass)
-- waiting for the next refresh to apply the matching rules and publish.
CREATE TABLE IF NOT EXISTS refresh_candidates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  data TEXT NOT NULL,
  createdAt TEXT NOT NULL
);

-- The household (one per install). User 1 always exists: it's the admin, and while sign-in is off
-- (meta.signin != '1') every request is user 1 — the app works like a single-person install.
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  username TEXT UNIQUE COLLATE NOCASE,
  passwordHash TEXT,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin','member')),
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);

-- Signed-in browsers: the cookie holds a random token, the table only its SHA-256.
CREATE TABLE IF NOT EXISTS sessions (
  tokenHash TEXT PRIMARY KEY,
  userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device TEXT,
  createdAt TEXT NOT NULL,
  lastSeenAt TEXT NOT NULL,
  expiresAt TEXT NOT NULL
);

-- API tokens for scripts (backups from cron, Prometheus): "Authorization: Bearer <token>".
CREATE TABLE IF NOT EXISTS api_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  tokenHash TEXT NOT NULL UNIQUE,
  hint TEXT NOT NULL,
  createdAt TEXT NOT NULL,
  lastUsedAt TEXT
);

-- Each person's own preferences (the household-wide ones stay in settings).
CREATE TABLE IF NOT EXISTS user_settings (
  userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (userId, key)
);

-- "Who drank this?": the other people a brew was for, each with their own rating and notes. The
-- brew itself (dose, grind, the bag it used) is the brewer's (brews.userId) and counts once.
CREATE TABLE IF NOT EXISTS brew_drinkers (
  brewId INTEGER NOT NULL REFERENCES brews(id) ON DELETE CASCADE,
  userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating INTEGER,
  notes TEXT,
  PRIMARY KEY (brewId, userId)
);

-- "For next time": a suggestion for the brewer from how a brew tasted and went (rules of thumb or
-- AI). status: new → next ("use next time") → applied (a later brew used it; appliedBrewId), or
-- dismissed / kept (saved to the recipe) / declined (didn't save it to the recipe).
CREATE TABLE IF NOT EXISTS brew_suggestions (
  brewId INTEGER NOT NULL REFERENCES brews(id) ON DELETE CASCADE,
  userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  basis TEXT NOT NULL,
  model TEXT,
  advice TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',
  appliedBrewId INTEGER REFERENCES brews(id) ON DELETE SET NULL,
  techniqueTried INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL,
  PRIMARY KEY (brewId, userId)
);

-- Each person's own rating and notes on a bag (the bag itself can be the household's).
CREATE TABLE IF NOT EXISTS bag_notes (
  bagId INTEGER NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
  userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating INTEGER,
  notes TEXT,
  PRIMARY KEY (bagId, userId)
);

-- Emailed links (password reset: 1 hour; invite: 7 days). Only the SHA-256 of the token is kept.
CREATE TABLE IF NOT EXISTS password_tokens (
  tokenHash TEXT PRIMARY KEY,
  userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('reset','invite')),
  createdAt TEXT NOT NULL,
  expiresAt TEXT NOT NULL
);

-- Each "Use coffee" (grams taken from a bag without logging a brew), dated, so Insights can count it as coffee
-- used. The bag's remaining still comes from inventory_items.unloggedG; this is the dated record of the
-- taps only ("edit what's left" is a correction: bag_corrections). A deleted bag keeps its uses (name kept).
CREATE TABLE IF NOT EXISTS coffee_uses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  userId INTEGER NOT NULL DEFAULT 1,
  inventoryId INTEGER REFERENCES inventory_items(id) ON DELETE SET NULL,
  coffee TEXT,
  grams REAL NOT NULL,
  usedAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS coffee_uses_user ON coffee_uses(userId, usedAt);

-- Caffeine from drinks the person didn't brew (a café's). Only the daily caffeine counts them, never brews or coffee used.
CREATE TABLE IF NOT EXISTS caffeine_drinks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  userId INTEGER NOT NULL DEFAULT 1,
  name TEXT NOT NULL,
  mg REAL NOT NULL,
  drankAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS caffeine_drinks_user ON caffeine_drinks(userId, drankAt);

-- Each "edit what's left", dated, for the bag's Usage history: grams = how much less it left (negative = more).
-- Never coffee used: Insights, metrics and the assistant's stats read coffee_uses only. Goes with its bag.
CREATE TABLE IF NOT EXISTS bag_corrections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  userId INTEGER NOT NULL DEFAULT 1,
  inventoryId INTEGER NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
  grams REAL NOT NULL,
  correctedAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS bag_corrections_bag ON bag_corrections(inventoryId);

-- "Use coffee" requests already applied, by the client's operation id, so a retry or a second tap
-- doesn't take the grams twice. Old rows are pruned (a day is plenty for a retry).
CREATE TABLE IF NOT EXISTS use_ops (
  opId TEXT PRIMARY KEY,
  bagId INTEGER NOT NULL,
  createdAt TEXT NOT NULL
);

-- "Add a pack" requests already applied, the same way (a retry doesn't count its cost twice).
CREATE TABLE IF NOT EXISTS pack_ops (
  opId TEXT PRIMARY KEY,
  filterId INTEGER NOT NULL,
  createdAt TEXT NOT NULL
);

-- Brews saved with a client's operation id: a retry (the reply was lost, or a brew kept on the phone while
-- offline) finds the brew it already made instead of adding it twice. Pruned after 90 days.
CREATE TABLE IF NOT EXISTS brew_ops (
  opId TEXT PRIMARY KEY,
  userId INTEGER NOT NULL,
  brewId INTEGER NOT NULL,
  hash TEXT NOT NULL,
  edited INTEGER NOT NULL DEFAULT 0, -- changed in the log since: a late retry doesn't overwrite that
  createdAt TEXT NOT NULL
);

-- Gear care that was done (src/shared/care.ts): one row each time a task was marked done.
CREATE TABLE IF NOT EXISTS gear_care (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  gearId TEXT NOT NULL REFERENCES gear_items(id) ON DELETE CASCADE,
  task TEXT NOT NULL,
  doneAt TEXT NOT NULL,
  userId INTEGER
);
CREATE INDEX IF NOT EXISTS gear_care_gear ON gear_care(gearId, task, doneAt);

-- Devices with push notifications on (src/server/notify.ts). Tied to the session that added it: a signed-out device gets
-- nothing. "removed" was taken off the list from elsewhere (the device itself then turns push off). Not in exports.
CREATE TABLE IF NOT EXISTS push_devices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  serverKey TEXT NOT NULL,
  sessionHash TEXT,
  label TEXT NOT NULL,
  removed INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL
);

-- Care reminders already sent: one per person, task, count ("since": it starts again when marked done) and channel.
CREATE TABLE IF NOT EXISTS care_notices (
  userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  gearId TEXT NOT NULL REFERENCES gear_items(id) ON DELETE CASCADE,
  task TEXT NOT NULL,
  since TEXT NOT NULL,
  channel TEXT NOT NULL,
  sentAt TEXT NOT NULL,
  PRIMARY KEY (userId, gearId, task, since, channel)
);

-- Each person's Discover refresh status (refresh_state was the single-person one).
CREATE TABLE IF NOT EXISTS discover_state (
  userId INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  lastRunAt TEXT,
  lastStatus TEXT,
  lastNote TEXT
);
`;

/** Tables the household can share (each row has an ownerId: who added it). */
export const SHARED_TABLES = ["gear_items", "inventory_items", "water_recipes", "coffee_filters"] as const;

/** Tables whose rows belong to one person (userId; rows from before households are user 1's). */
export const PERSONAL_TABLES = ["recipes", "brews", "board_editions", "picks", "tastings", "avoids", "refresh_candidates", "coffee_uses", "caffeine_drinks", "bag_corrections"] as const;

export function openDb(file = DB_PATH): DB {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(SCHEMA);
  migrate(db);
  db.prepare("INSERT OR IGNORE INTO refresh_state (id, lastStatus, lastNote) VALUES (1, 'never', '')").run();
  migrateHousehold(db);
  return db;
}

/** Additive migrations for databases created by earlier versions. */
function migrate(db: DB) {
  const has = (table: string, col: string) =>
    (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === col);
  if (!has("recipes", "grindSecondary")) db.exec("ALTER TABLE recipes ADD COLUMN grindSecondary TEXT");
  if (!has("brews", "grindSecondary")) db.exec("ALTER TABLE brews ADD COLUMN grindSecondary TEXT");
  // Milk drinks: what an espresso or moka brew was made into (src/shared/drinks.ts).
  for (const t of ["recipes", "brews"]) {
    if (!has(t, "drink")) db.exec(`ALTER TABLE ${t} ADD COLUMN drink TEXT`);
    if (!has(t, "milkG")) db.exec(`ALTER TABLE ${t} ADD COLUMN milkG REAL`);
    if (!has(t, "milkType")) db.exec(`ALTER TABLE ${t} ADD COLUMN milkType TEXT`);
  }
  if (!has("inventory_items", "photo")) db.exec("ALTER TABLE inventory_items ADD COLUMN photo TEXT");
  if (!has("inventory_items", "decaffeination")) db.exec("ALTER TABLE inventory_items ADD COLUMN decaffeination TEXT");
  if (!has("avoids", "origin")) db.exec("ALTER TABLE avoids ADD COLUMN origin TEXT");
  if (!has("avoids", "processMethod")) db.exec("ALTER TABLE avoids ADD COLUMN processMethod TEXT");
  if (!has("gear_items", "catalogId")) db.exec("ALTER TABLE gear_items ADD COLUMN catalogId TEXT");
  if (!has("gear_items", "catalogVersion")) db.exec("ALTER TABLE gear_items ADD COLUMN catalogVersion INTEGER");
  if (!has("gear_items", "category")) db.exec("ALTER TABLE gear_items ADD COLUMN category TEXT");
  if (!has("gear_items", "rangeInfo")) db.exec("ALTER TABLE gear_items ADD COLUMN rangeInfo TEXT"); // JSON: where the ranges come from
  if (!has("gear_items", "grindUnitMigrationFactor")) db.exec("ALTER TABLE gear_items ADD COLUMN grindUnitMigrationFactor REAL");
  if (!has("gear_items", "grindUnitMigratedAt")) db.exec("ALTER TABLE gear_items ADD COLUMN grindUnitMigratedAt TEXT");
  if (!has("gear_items", "grindUnitMigrationVersion")) db.exec("ALTER TABLE gear_items ADD COLUMN grindUnitMigrationVersion INTEGER");
  // The same model's id in CoffeeJSON's gear registry, for opening and sharing CoffeeJSON recipes.
  if (!has("gear_items", "coffeejsonId")) db.exec("ALTER TABLE gear_items ADD COLUMN coffeejsonId TEXT");
  // This gear's own care intervals ({ task: { amount, days } }); a task left out follows Settings.
  if (!has("gear_items", "photo")) db.exec("ALTER TABLE gear_items ADD COLUMN photo TEXT"); // /uploads/gear-u<uid>-…
  // An accessory's kind and link; when any gear was bought, for how much and when it stopped being used (src/shared/gear.ts).
  for (const [c, type] of [["kind", "TEXT"], ["url", "TEXT"], ["acquiredDate", "TEXT"], ["price", "REAL"], ["retiredDate", "TEXT"]]) if (!has("gear_items", c)) db.exec(`ALTER TABLE gear_items ADD COLUMN ${c} ${type}`);
  if (!has("gear_items", "care")) db.exec("ALTER TABLE gear_items ADD COLUMN care TEXT");
  // The CoffeeJSON element a recipe or bag was opened from ({ raw, base }), sent on again when it's shared.
  if (!has("recipes", "coffeejson")) db.exec("ALTER TABLE recipes ADD COLUMN coffeejson TEXT");
  if (!has("inventory_items", "coffeejson")) db.exec("ALTER TABLE inventory_items ADD COLUMN coffeejson TEXT");
  // Water recipes: a recipe's default water and the water a brew used (name kept if the water is deleted).
  // Coffee used without a logged brew (set via "edit what's left"); remaining = size − brews − this.
  if (!has("inventory_items", "tastingNotes")) db.exec("ALTER TABLE inventory_items ADD COLUMN tastingNotes TEXT NOT NULL DEFAULT '[]'"); // JSON tags
  if (!has("coffee_filters", "photo")) db.exec("ALTER TABLE coffee_filters ADD COLUMN photo TEXT");
  if (!has("coffee_filters", "stockCount")) db.exec("ALTER TABLE coffee_filters ADD COLUMN stockCount INTEGER; ALTER TABLE coffee_filters ADD COLUMN stockFrom TEXT");
  for (const [c, type] of [["price", "REAL"], ["acquiredDate", "TEXT"]]) if (!has("coffee_filters", c)) db.exec(`ALTER TABLE coffee_filters ADD COLUMN ${c} ${type}`);
  if (!has("coffee_filters", "packs")) db.exec("ALTER TABLE coffee_filters ADD COLUMN packs TEXT NOT NULL DEFAULT '[]'");
  if (!has("inventory_items", "unloggedG")) db.exec("ALTER TABLE inventory_items ADD COLUMN unloggedG REAL NOT NULL DEFAULT 0");
  if (!has("inventory_items", "frozenPeriods")) db.exec("ALTER TABLE inventory_items ADD COLUMN frozenPeriods TEXT NOT NULL DEFAULT '[]'");
  if (!has("inventory_items", "restWindow")) db.exec("ALTER TABLE inventory_items ADD COLUMN restWindow TEXT");
  // Who grew it, how high and which varieties (free text, like origin).
  for (const c of ["producer", "elevation", "variety"]) if (!has("inventory_items", c)) db.exec(`ALTER TABLE inventory_items ADD COLUMN ${c} TEXT`);
  // Species (Arabica, Robusta …) and a blend's components (JSON list, NULL for a single origin): src/shared/composition.ts.
  for (const c of ["species", "components"]) if (!has("inventory_items", c)) db.exec(`ALTER TABLE inventory_items ADD COLUMN ${c} TEXT`);
  // Elevation as numbers in metres, a low and an optional high (src/shared/elevation.ts); the old text column is read into
  // them once by tidyBags and then left empty.
  for (const c of ["elevationLow", "elevationHigh"]) if (!has("inventory_items", c)) db.exec(`ALTER TABLE inventory_items ADD COLUMN ${c} REAL`);
  // Discover picks carry the coffee's species, variety, producer and elevation (metres) into the Stash.
  for (const c of ["species", "variety", "producer"]) if (!has("picks", c)) db.exec(`ALTER TABLE picks ADD COLUMN ${c} TEXT`);
  for (const c of ["elevationLow", "elevationHigh"]) if (!has("picks", c)) db.exec(`ALTER TABLE picks ADD COLUMN ${c} REAL`);
  // …and a blend's components (JSON, like inventory_items.components).
  // Coffee bought ready ground, and how coarse (src/shared/grindsize.ts). A brew keeps both as they were when it was made.
  for (const t of ["inventory_items", "brews"]) {
    if (!has(t, "preGround")) db.exec(`ALTER TABLE ${t} ADD COLUMN preGround INTEGER NOT NULL DEFAULT 0`);
    if (!has(t, "grindSize")) db.exec(`ALTER TABLE ${t} ADD COLUMN grindSize TEXT`);
  }
  // A blade grinder's grind: a size and how long it ran, in place of a dial setting (src/shared/blade.ts). Brews have the size above.
  if (!has("recipes", "grindSize")) db.exec("ALTER TABLE recipes ADD COLUMN grindSize TEXT");
  // A recipe for coffee bought ground (its size above): 1, or 0 for whole beans; null = as its coffee is.
  if (!has("recipes", "preGround")) db.exec("ALTER TABLE recipes ADD COLUMN preGround INTEGER");
  for (const t of ["recipes", "brews"]) if (!has(t, "grindTimeSec")) db.exec(`ALTER TABLE ${t} ADD COLUMN grindTimeSec INTEGER`);
  if (!has("picks", "components")) db.exec("ALTER TABLE picks ADD COLUMN components TEXT");
  // A pick's price is in the roaster's currency; every one from before was USD.
  if (!has("picks", "priceCurrency")) { db.exec("ALTER TABLE picks ADD COLUMN priceCurrency TEXT"); db.exec("UPDATE picks SET priceCurrency='USD' WHERE priceAmount IS NOT NULL"); db.exec("UPDATE refresh_candidates SET data=json_set(data,'$.priceCurrency','USD') WHERE json_valid(data) AND json_extract(data,'$.priceAmount') IS NOT NULL"); }
  if (!has("picks", "decaffeination")) db.exec("ALTER TABLE picks ADD COLUMN decaffeination TEXT");
  if (!has("water_recipes", "concentrate")) db.exec("ALTER TABLE water_recipes ADD COLUMN concentrate INTEGER NOT NULL DEFAULT 0");
  // The roast a recipe was written for (a roast level label, like bags) — Brew setup's roast grind nudge.
  if (!has("recipes", "roastLevel")) db.exec("ALTER TABLE recipes ADD COLUMN roastLevel TEXT");
  // Brewers that take brew profiles (gear.profiles: "aiden" = Fellow Aiden), and a recipe's Aiden profile + brew.link (JSON).
  if (!has("gear_items", "profiles")) db.exec("ALTER TABLE gear_items ADD COLUMN profiles TEXT");
  // Brewers that brew by themselves once started (1 / 0; NULL = not known yet, filled by fillGearAutomatic).
  if (!has("gear_items", "automatic")) db.exec("ALTER TABLE gear_items ADD COLUMN automatic INTEGER");
  // The filter shapes a brewer takes (JSON; NULL = follow the library, filled by fillGearFilterFits; [] = none said).
  if (!has("gear_items", "filterFits")) db.exec("ALTER TABLE gear_items ADD COLUMN filterFits TEXT");
  // What a brewer calls its baskets (NULL = the usual word for its method).
  if (!has("gear_items", "basketName")) db.exec("ALTER TABLE gear_items ADD COLUMN basketName TEXT");
  // The baskets a brewer has, JSON [{id, name, grams, fits, mode}] (NULL = follow the library, filled by fillGearBaskets; [] = none), and the one a recipe or brew used {id, name, grams}.
  for (const [t, c] of [["gear_items", "baskets"], ["recipes", "basket"], ["brews", "basket"]]) if (!has(t, c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} TEXT`);
  // Puck prep, JSON [{step, id, name}] (the accessory used); NULL = not recorded.
  for (const t of ["recipes", "brews"]) if (!has(t, "puckPrep")) db.exec(`ALTER TABLE ${t} ADD COLUMN puckPrep TEXT`);
  // The accessories used, JSON [{id, name}] (src/shared/accessories.ts); NULL = none recorded.
  for (const t of ["recipes", "brews"]) if (!has(t, "accessories")) db.exec(`ALTER TABLE ${t} ADD COLUMN accessories TEXT`);
  if (!has("recipes", "aidenProfile")) db.exec("ALTER TABLE recipes ADD COLUMN aidenProfile TEXT");
  // Target time: when the brew should finish, in seconds; a brew keeps the target it was brewed to.
  for (const t of ["recipes", "brews"]) if (!has(t, "targetSec")) db.exec(`ALTER TABLE ${t} ADD COLUMN targetSec INTEGER`);
  // Households: personal rows carry their owner; older rows are user 1's (the admin).
  for (const t of PERSONAL_TABLES) if (!has(t, "userId")) db.exec(`ALTER TABLE ${t} ADD COLUMN userId INTEGER NOT NULL DEFAULT 1`);
  // Lookups that otherwise read the whole log: a bag's brews (what's left of it), a person's log, brews made for someone.
  db.exec(`CREATE INDEX IF NOT EXISTS brews_bag ON brews(inventoryId);
    CREATE INDEX IF NOT EXISTS brews_user ON brews(userId, brewedAt);
    CREATE INDEX IF NOT EXISTS brew_drinkers_user ON brew_drinkers(userId);`);
  // Shared areas (gear, stash, water) remember who added each item, for when sharing is off.
  for (const t of SHARED_TABLES) if (!has(t, "ownerId")) db.exec(`ALTER TABLE ${t} ADD COLUMN ownerId INTEGER NOT NULL DEFAULT 1`);
  // A recipe its owner shares with the household (when the admin allows sharing recipe by recipe).
  if (!has("recipes", "shared")) db.exec("ALTER TABLE recipes ADD COLUMN shared INTEGER NOT NULL DEFAULT 0");
  // Single sign-on: which directory a person signs in with (oidc / ldap) and their id there.
  if (!has("users", "authSource")) db.exec("ALTER TABLE users ADD COLUMN authSource TEXT");
  if (!has("users", "externalId")) db.exec("ALTER TABLE users ADD COLUMN externalId TEXT");
  if (!has("users", "ldapOnly")) db.exec("ALTER TABLE users ADD COLUMN ldapOnly INTEGER NOT NULL DEFAULT 0");
  if (!has("users", "localDisabled")) db.exec("ALTER TABLE users ADD COLUMN localDisabled INTEGER NOT NULL DEFAULT 0");
  if (!has("users", "oidcDisabled")) db.exec("ALTER TABLE users ADD COLUMN oidcDisabled INTEGER NOT NULL DEFAULT 0");
  if (!has("users", "ldapDisabled")) db.exec("ALTER TABLE users ADD COLUMN ldapDisabled INTEGER NOT NULL DEFAULT 0");
  if (!has("users", "email")) db.exec("ALTER TABLE users ADD COLUMN email TEXT");
  // A profile picture: /uploads/avatars/<file> (a small square JPEG made in the browser).
  if (!has("users", "avatar")) db.exec("ALTER TABLE users ADD COLUMN avatar TEXT");
  // When someone finished (or skipped) their own short welcome; the admin did the household's setup.
  if (!has("users", "welcomedAt")) db.exec("ALTER TABLE users ADD COLUMN welcomedAt TEXT");
  // When an API token stops working (chosen when it's made); null = never (tokens from before this never expire).
  if (!has("api_tokens", "expiresAt")) db.exec("ALTER TABLE api_tokens ADD COLUMN expiresAt TEXT");
  // A session started by single sign-on: the provider's session id (back-channel logout) and the ID
  // token (the hint when signing out of the provider too).
  if (!has("sessions", "authSource")) db.exec("ALTER TABLE sessions ADD COLUMN authSource TEXT");
  if (!has("sessions", "sid")) db.exec("ALTER TABLE sessions ADD COLUMN sid TEXT");
  if (!has("sessions", "idToken")) db.exec("ALTER TABLE sessions ADD COLUMN idToken TEXT");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS users_external ON users (authSource, externalId) WHERE externalId IS NOT NULL");
  db.exec(`CREATE TABLE IF NOT EXISTS user_identities (userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, source TEXT NOT NULL, externalId TEXT NOT NULL, PRIMARY KEY(source, externalId), UNIQUE(userId, source));
    INSERT OR IGNORE INTO user_identities (userId, source, externalId) SELECT id, authSource, externalId FROM users WHERE authSource IN ('oidc','ldap') AND externalId IS NOT NULL`);
  // How a brew tasted (each drinker's own tags) and how it went (the brewer's), as JSON tag lists,
  // and the timer's record of when each step actually started (JSON; see BrewTimeline).
  if (!has("brews", "tasteTags")) db.exec("ALTER TABLE brews ADD COLUMN tasteTags TEXT NOT NULL DEFAULT '[]'");
  if (!has("brews", "processTags")) db.exec("ALTER TABLE brews ADD COLUMN processTags TEXT NOT NULL DEFAULT '[]'");
  if (!has("brews", "caffeineCoffee")) db.exec("ALTER TABLE brews ADD COLUMN caffeineCoffee TEXT");
  if (!has("brews", "photos")) db.exec("ALTER TABLE brews ADD COLUMN photos TEXT NOT NULL DEFAULT '[]'");
  // The settings a Fellow Aiden ran for a brew (JSON AidenProfile, nothing about the machine or account), for brewing it again as it was.
  if (!has("brews", "aidenProgram")) db.exec("ALTER TABLE brews ADD COLUMN aidenProgram TEXT");
  if (!has("brews", "timeline")) db.exec("ALTER TABLE brews ADD COLUMN timeline TEXT");
  if (!has("brew_drinkers", "tasteTags")) db.exec("ALTER TABLE brew_drinkers ADD COLUMN tasteTags TEXT NOT NULL DEFAULT '[]'");
  // Taste sliders (catalog/brew-vocab.json "sliders"): { acidity: 3, … }, 1–5, each drinker's own like tasteTags.
  if (!has("brews", "sliders")) db.exec("ALTER TABLE brews ADD COLUMN sliders TEXT NOT NULL DEFAULT '{}'");
  // 0 = the brewer made it for others and didn't drink it (no rating of theirs; their share of the coffee is 0).
  if (!has("brews", "brewerDrank")) db.exec("ALTER TABLE brews ADD COLUMN brewerDrank INTEGER NOT NULL DEFAULT 1");
  // How much of the brew this person drank, in ml (NULL = all of it, or an even share). Only their caffeine counts it.
  for (const t of ["brews", "brew_drinkers"]) if (!has(t, "drankMl")) db.exec(`ALTER TABLE ${t} ADD COLUMN drankMl REAL`);
  // Guests who drank it too: how many (no accounts, no ratings), and what they had together, in ml (NULL = an even share).
  if (!has("brews", "guests")) db.exec("ALTER TABLE brews ADD COLUMN guests INTEGER NOT NULL DEFAULT 0");
  if (!has("brews", "guestMl")) db.exec("ALTER TABLE brews ADD COLUMN guestMl REAL");
  if (!has("brew_drinkers", "sliders")) db.exec("ALTER TABLE brew_drinkers ADD COLUMN sliders TEXT NOT NULL DEFAULT '{}'");
  // The coffee's advertised notes are saved with the brew. NULL marks a brew logged before this feature.
  // Whether the brew that applied a suggestion confirmed its technique ("I tried this technique").
  if (!has("brew_suggestions", "techniqueTried")) db.exec("ALTER TABLE brew_suggestions ADD COLUMN techniqueTried INTEGER NOT NULL DEFAULT 0");
  if (!has("brew_ops", "edited")) db.exec("ALTER TABLE brew_ops ADD COLUMN edited INTEGER NOT NULL DEFAULT 0");
  if (!has("brews", "roasterNotes")) db.exec("ALTER TABLE brews ADD COLUMN roasterNotes TEXT");
  for (const t of ["brews", "brew_drinkers"]) {
    if (!has(t, "roasterNoteScores")) db.exec(`ALTER TABLE ${t} ADD COLUMN roasterNoteScores TEXT NOT NULL DEFAULT '[]'`);
  }
  for (const t of ["recipes", "brews"]) {
    if (!has(t, "waterId")) db.exec(`ALTER TABLE ${t} ADD COLUMN waterId INTEGER REFERENCES water_recipes(id) ON DELETE SET NULL`);
    if (!has(t, "waterName")) db.exec(`ALTER TABLE ${t} ADD COLUMN waterName TEXT`);
    // Coffee filters, JSON [{id, name, n, place}]: NULL = not recorded, [] = brewed without one.
    if (!has(t, "filters")) db.exec(`ALTER TABLE ${t} ADD COLUMN filters TEXT`);
  }
}

/**
 * Households: user 1 (the admin) exists from the start and owns everything from before; the
 * personal settings and the Discover status move to it once.
 */
function migrateHousehold(db: DB) {
  const t = new Date().toISOString();
  db.prepare("INSERT OR IGNORE INTO users (id, name, role, createdAt, updatedAt) VALUES (1, 'Me', 'admin', ?, ?)").run(t, t);
  // The admin's setup is the household's first-run setup: no separate welcome for them.
  db.prepare("UPDATE users SET welcomedAt=createdAt WHERE id=1 AND welcomedAt IS NULL").run();
  if (db.prepare("SELECT 1 FROM meta WHERE key='householdMigrated'").get()) return;
  db.transaction(() => {
    const personal = (db.prepare("SELECT key, value FROM settings").all() as { key: string; value: string }[]).filter((r) => !HOUSEHOLD_SETTING_KEYS.includes(r.key));
    const up = db.prepare("INSERT OR IGNORE INTO user_settings (userId, key, value) VALUES (1, ?, ?)");
    for (const r of personal) up.run(r.key, r.value);
    const st = db.prepare("SELECT lastRunAt, lastStatus, lastNote FROM refresh_state WHERE id=1").get() as any;
    db.prepare("INSERT OR IGNORE INTO discover_state (userId, lastRunAt, lastStatus, lastNote) VALUES (1, ?, ?, ?)")
      .run(st?.lastRunAt ?? null, st?.lastStatus ?? "never", st?.lastNote ?? "");
    db.prepare("INSERT INTO meta (key, value) VALUES ('householdMigrated', ?)").run(t);
  })();
}

/** Settings that are the household's (one value for the install), not each person's. */
export const HOUSEHOLD_SETTING_KEYS = ["updateCheck", "metrics", "backupKeep", "backupPhotos", "sharing", "sessions", "currency"];

export const nowIso = () => new Date().toISOString();

/** Today's date (YYYY-MM-DD) in the container's local time zone (TZ). */
export function todayLocal(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** The local calendar day (YYYY-MM-DD) of a timestamp, in the server's time zone (TZ). */
export function localDayOf(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function deriveStatus(i: { openedDate?: string | null; finishedDate?: string | null }) {
  if (i.finishedDate) return "finished";
  if (i.openedDate) return "open";
  return "unopened";
}
