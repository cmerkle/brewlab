# Sign-in and the household

A Brewlab install is one household. Until you turn sign-in on, there are no accounts: everyone
who opens Brewlab uses it as you, the way it has always worked. Turn it on to add the people you
live with. Each person gets their own recipes, brew log, ratings, Discover board and settings, and
the household shares what you choose (gear, the stash and water by default).

## Turning sign-in on

**Settings → Household → Turn on sign-in.** Pick your name, a username and a password (at
least 8 characters). You become the household's **admin**, everything already in Brewlab is yours,
and you stay signed in on that device.

Once sign-in is on, your picture (or your initial) sits at the top right. Tap it for **Your profile
and picture**, **Household**, **Settings** and **Sign out**. If your screen has a **More** tab,
you can sign out there too.

Settings is in tabs: **Brewing**, **AI & Discover**, **Account**, **Household**, **Data** and
**App**. For someone who isn't an admin, Household shows who's in it and what's shared, read-only,
and Data has **Download my data**: their recipes, brew log (with their ratings of brews made
for them), bag ratings and notes, tastings, avoid list and settings as one JSON file. The full
export, backups and restore are the admin's.

- **Household → Add someone:** their name, a username, and either a starting password you give
  them, or (with email set up) **an emailed invite** to choose their own (the link works for 7
  days). An admin can also rename someone, change their email, make them an admin, set a new
  password (which signs them out everywhere), email them a reset link or the invite again, or
  remove them. Removing someone deletes their recipes, brew log, ratings, Discover board and
  settings. Coffee they logged from a shared bag stays used, and the gear, filters, bags and water
  they added become yours.
- **Account:** your picture (cropped to a square and shrunk in the browser), name, email and
  password, the devices you're signed in on (sign one out, or all the others), linking to single
  sign-on, and API tokens for scripts (see below).

Forgot a password? With email set up, **Forgot your password?** on the sign-in screen emails a link
that works for an hour (the answer is the same whether or not the account exists). Without email,
an admin sets a new one. Turning sign-in off again is possible while you're the only person in the
household (with others in it, *Turn off sign-in…* says to remove them first).

These links reset a **Brewlab password** only. People who sign in solely through OIDC or LDAP use their directory's recovery; a Brewlab reset won't create a local password for them. A person with a Brewlab password and directory sign-in may reset the Brewlab password while local sign-in is enabled and LDAP-only is not required. Disabling local sign-in invalidates pending reset links. Invitations are still available for new local accounts.
An admin can optionally enter a provider password-recovery link in the OIDC or LDAP settings; it appears on the sign-in screen. Server configuration can use `OIDC_RECOVERY_URL` or `LDAP_RECOVERY_URL` instead.

## Sign-in sessions

**Settings → Household → Sign-in sessions** (admins): **Sign out after no use for** 15 minutes up to
a year (180 days by default).

- It's counted from the last use on each phone or computer; using Brewlab starts it again. When it
  runs out, that device has to sign in again. A shorter time applies to devices already signed in.
- It applies even with the app left open: the app signs itself out and says why on the sign-in
  screen. So a short time suits a shared device like a kitchen tablet, and a long one is for your
  own phone.
- **Never during a brew**: while a brew is in progress on the device (the timer, or the screen to
  save it), the app keeps the session alive so the brew can still be saved; the countdown starts
  again afterwards.
- API tokens (scripts, Prometheus) aren't sessions: they keep their own expiry.

Members see the rule on their Household tab.

## What's shared

**Settings → Household → Sharing** (the admin's choice):

| | Choices | Default |
|---|---|---|
| Gear, with coffee filters | Shared / Each their own | Shared |
| Stash | Shared / Each their own | Shared |
| Water | Shared / Each their own | Shared |
| Recipes | Private / Recipe by recipe / All | Recipe by recipe |
| Insights and brew logs | Shared / Private | Private |

- Every bag, gear item and water recipe remembers who added it, so switching an area to *Each their
  own* gives everyone back their own, and *Shared* puts them together again. Anything from before
  the household is the admin's.
- **Recipes:** with *Recipe by recipe*, each person shares a recipe with **Share with household**
  on it. Shared recipes appear under *From <name>*. Anyone can brew from or **Copy to my recipes**;
  only the owner edits one. A copy or a re-brew of someone else's recipe keeps the names of their
  bag and water when those aren't shared with you, but not the links.
- **Insights and brew logs:** when shared, Insights has a *Me / Household / <name>* switch, and the
  Brew Log can show someone else's log (read-only; Re-brew makes it yours).
- **A bag's rating and notes are each person's own**, even on a shared bag. A bag's details show
  what the rest of the household thought of it.
- Always each person's own: settings, ratings, Discover (tastings, avoids, taste and the weekly
  board) and the brew log you write to.
- **Counts follow the same rules.** A shared water's "used in … recipes · … brews" counts the recipes
  you can see and the brews in your own log (with your ratings), never someone else's private ones.

## Who drank this?

When you log a brew (after the timer, or by hand), **Who drank this?** lists the household. Tick
the others it was for. The brew goes in each of their logs too, marked *Alex made it for you*,
where they add their own rating and notes (only the brewer edits the dose, grind and so on).

- The coffee comes out of the bag once.
- In Insights, one brew counts toward **Brews made** for the brewer. **Coffee used** counts each
  drinker's share: 20 g for two people is 10 g each. A drinker's own rating counts toward their
  **Average rating**. The Household view counts each brew once, at its full dose. It averages the
  ratings and scale answers from the people who drank that brew, rounding to the nearest half
  star and scale stop. An unanswered rating or scale is left out of its average.
- Each drinker can score the roaster’s tasting notes from 1 to 5. Insights averages their answered
  notes into a single score per cup. The Household view averages those drinker scores to get
  one score per brew, with the same weight for each drinker who answered.
- **Daily caffeine intake** shows each person’s share of the estimated caffeine from their logged brews.
  Each person sets their own daily limit in Brewing settings. People who can view that person’s
  shared Insights can see the limit on their chart.
- The Coffee tab's bag table uses the stash you can see and your own brew history, even when
  you select someone else. Bag spending and finished counts also follow stash sharing.
- Each drinker's rating feeds their own Discover taste.
- **Made it for someone else?** Untick yourself. The brew stays in your log as one you made (marked
  *Made for Sam*), without a rating, scales or tasting notes of yours, and the coffee counts toward
  the people in the household who drank it, not you (what guests had stays yours, below). It needs at least one person ticked, or a guest. Your averages, Taste and the
  coffee's Dialing in leave it out, since you didn't rate it.
- **Guests** are counted, not named, and work without a household too. They split a brew like anyone else, or
  untick yourself for one that was just for them (*Made for a guest*). They can't rate it. Their coffee counts
  as the brewer's in **Coffee used** and **Cost of your coffee**, never in anyone's cost per cup or caffeine.
- A drinker can **Remove** it from their log; the brewer's **Delete** removes it for everyone.
  A brew made only for someone who then removes it counts as the brewer's own again.
  If someone is removed from the household, the brews they made for others go to the first of
  those drinkers.
- Always the household's: backups, Prometheus metrics, email and the update check, all managed by
  admins. In the metrics, a brew's rating is the average of everyone who rated it.

## AI keys

The admin's AI provider key (Settings → AI & Discover) is the household's. Admins always use it.
Everyone else can add **their own key** in the same place; Brewlab uses it for their bag photos and
their weekly Discover research. With **Let the household use this key** (also in Sharing as *Your AI
key: Shared*), people without their own use the admin's, on the admin's bill. Keys are kept in
`/data/secrets.json` (0600), never in the database, exports or backups, and never shown again.

## Scripts and Prometheus: API tokens

With sign-in on, every request needs a session or a token. Make one under **Settings → Account →
API tokens**. It's shown once and acts as you, so an admin's token can do admin jobs. Choose when it
expires: **Never** (the default, best for Prometheus and cron, so they don't silently stop), or after 30
days, 90 days, 180 days or a year. An expired token stops working and stays in the list, marked
expired, until you delete it. Tokens made before this choice existed never expire.

```bash
# A backup from cron (an admin's token)
curl -XPOST -H "Authorization: Bearer blt_…" http://localhost:7642/api/backups
```

```yaml
# Prometheus
scrape_configs:
  - job_name: brewlab
    authorization: { credentials: blt_… }
    static_configs: [{ targets: ["brewlab:7642"] }]
```

`/api/health` stays open (it then says only that Brewlab is up, and its version), so container
health checks keep working.

## Single sign-on (authentik, or any OpenID Connect or LDAP directory)

**Settings → Household → Single sign-on** (admins). It works alongside Brewlab passwords, so a
directory problem can't lock you out.

- The first time someone signs in this way, they're added to the household as a member, or as an
  admin if they're in the **admin group**. For people added this way, the group is checked again at
  every sign-in.
- An optional **allowed group** limits who may sign in this way.
- On first sign-in, a Brewlab account with the same username or verified OIDC email is linked automatically, including an account already linked to the other provider. LDAP matches the directory username. The existing account keeps its role and data. If username and email point to different accounts, the email matches more than one account, or the matching account is already linked to a different identity from the same provider, sign-in is refused. Automatic linking trusts the directory to control usernames and verify email; turn it off in the provider settings if that isn't appropriate. For environment configuration use `OIDC_LINK_EXISTING=0` or `LDAP_LINK_EXISTING=0`. Existing duplicate people are not merged or deleted automatically.
- Someone who already has a Brewlab account can also link it under **Settings → Account → Link to …**, then
  can use either way. People added by single sign-on can set a Brewlab password too.
- **Settings → Account → Authentication methods** lets each person enable or disable their local password and linked directory methods separately. Disabling a method keeps its credentials linked and blocks new sign-ins through it; existing sessions and API tokens remain valid. OIDC and LDAP can also be unlinked individually; Brewlab requires an available sign-in method to remain and preserves a local-password recovery admin. If LDAP is required by the household admin, LDAP cannot be disabled or unlinked until that requirement is turned off. If automatic matching remains on, a later directory sign-in can link an unlinked identity again.
- The client secret and the LDAP service account's password are kept in `/data/secrets.json`
  (0600), like the AI key: never in the database, exports or backups, and never shown again.

### OpenID Connect (a "Sign in with authentik" button)

In authentik: **Applications → Providers → Create → OAuth2/OpenID Provider**. Use client type
*Confidential*, and set the redirect URI to the one Brewlab shows:
`https://<brewlab>/api/auth/oidc/callback`. Then create an **Application** for Brewlab with that
provider. In Brewlab, enter:

- **Issuer URL**: the provider's *OpenID Configuration Issuer*, like `https://auth.example/application/o/brewlab/`
- **Client ID** and **Client secret**
- **Brewlab's address**: as people open it, like `https://brewlab.example`
- **Button label** ("authentik"), and optionally the **admin group** and **allowed group** (group
  names, from the `groups` claim of authentik's default profile scope).

Brewlab uses the authorization code flow with PKCE (through the maintained `openid-client`
library). It checks the provider's discovery document (its issuer must match), and the ID token's
issuer, audience, authorized party, expiry, nonce and signature: against the provider's published
keys (`jwks_uri`) when it signs with a key (pick a **Signing Key** in the authentik provider; that's
best), or with the client secret (HS256) when it doesn't, which is authentik's default.

**Signing out with authentik:**

- **Signing out of Brewlab also signs out of authentik** (on by default; a checkbox in the
  OpenID Connect settings, or `OIDC_LOGOUT_PROVIDER=0`): if you signed in with authentik, Sign out
  goes on to authentik's sign-out page, which sends you back to Brewlab. Add Brewlab's address with a
  trailing slash (`https://<brewlab>/`, shown in the settings) as a second redirect URI in the
  provider, so authentik will send you back.
- **Logout URI** (back-channel): put `https://<brewlab>/api/auth/oidc/backchannel-logout` (shown in
  the settings) in the provider's *Logout URI*, with the back-channel logout method. When you sign
  out of authentik, or authentik ends your session, it tells Brewlab, which ends the matching Brewlab
  sessions (by authentik's session id, or all of that person's single sign-on sessions). The
  provider must be able to reach that address; Brewlab checks the logout token's signature, issuer,
  audience and age, and accepts each one only once. Sessions started with a Brewlab password aren't
  affected.

- **The provider must use https** (issuer, endpoints and keys). To try a provider on your own network
  before it has TLS, set `OIDC_ALLOW_HTTP=1`: plain http is then allowed only for addresses on this
  machine or the local network, never the internet. Don't leave it on once TLS is in place.
- **Each sign-in belongs to the browser that started it** (a short-lived cookie, checked on the way
  back), works once and expires after 10 minutes. A sign-in link someone else started can't sign you
  in. Signing out, or changing the single sign-on settings, ends sign-ins in progress.
- **Linking** your account is a button in Settings → Account, and only finishes in the same signed-in
  session that started it.

### LDAP (directory passwords on Brewlab's own form)

In authentik: an **LDAP Provider** and an **LDAP outpost**, and a service account allowed to search
(*Search group*). In Brewlab:

- **Address**: `ldap://<outpost>:389` uses StartTLS before either password is sent; `ldaps://<outpost>:636` uses TLS immediately. Configure a trusted certificate. The self-signed option disables certificate verification; use it only when you understand the risk. If StartTLS is unavailable, the explicit *Allow unencrypted LDAP binds* option (or `LDAP_ALLOW_INSECURE=1`) sends both service and user passwords in cleartext and should only be used over a separately protected connection.
- **Service account DN**: `cn=<service account>,ou=users,dc=ldap,dc=goauthentik,dc=io`, and its password
- **Base DN**: `ou=users,dc=ldap,dc=goauthentik,dc=io`
- **User filter**: `(cn={username})`. For other directories, something like `(uid={username})` or
  `(sAMAccountName={username})`.
- **Sign-in timeout**: 120 seconds by default, configurable from 10 to 300 seconds for MFA approval. It applies to the user's LDAP bind; connection and directory search timeouts remain short. Set `LDAP_BIND_TIMEOUT_SECONDS` when LDAP is configured by environment variables. Your proxy and identity provider must also allow enough time.
- **Admin group** / **allowed group**: a group name (`brewlab-admins`) or its full DN.

**Test** looks a username up with the service account and says what it found. On the sign-in
form, a Brewlab password is tried first, then the directory.

Directory group membership and account status are checked at sign-in, not continuously. If access is removed in the directory, an admin should also open **Household → Edit** for that person and choose **Sign out their devices**; existing API tokens are separate and must also be removed when appropriate. A directory outage does not automatically end sessions.

An admin can select **Require LDAP sign-in** under Household → Edit for a person who has already signed in with LDAP. Their Brewlab password and reset links cannot be used to sign in until an admin turns the setting off. Existing API tokens still work; enabling the setting signs out their other devices. Keep a separate admin with a Brewlab password for recovery if LDAP is unavailable. Brewlab prevents disabling or removing the last such admin.

Binary Active Directory `objectGUID` values are stored as lossless hexadecimal identifiers. If a previously linked account used the older UTF-8 conversion, sign-in refuses an ambiguous legacy ID instead of guessing. An admin can set a Brewlab password for that person; the person can sign in and unlink the old directory identity under Account. Before signing in with LDAP again, ensure automatic linking is enabled and their Brewlab username matches their directory username; otherwise a separate account would be created. Existing personal data stays with the Brewlab account.

### Set by the server instead

Environment variables replace that half of the settings (Settings then shows it read-only):

| Variable | |
|---|---|
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | The provider |
| `OIDC_PUBLIC_URL` | Brewlab's address (the redirect URI is `<this>/api/auth/oidc/callback`) |
| `OIDC_LABEL`, `OIDC_ADMIN_GROUP`, `OIDC_ALLOWED_GROUP` | Optional |
| `OIDC_ALLOW_HTTP=1` | Allow a plain-http provider on the local network only (testing) |
| `OIDC_LOGOUT_PROVIDER=0` | Signing out of Brewlab doesn't sign out of the provider |
| `LDAP_URL`, `LDAP_BASE_DN`, `LDAP_BIND_DN`, `LDAP_BIND_PASSWORD` | The directory |
| `LDAP_USER_FILTER` (default `(cn={username})`), `LDAP_ADMIN_GROUP`, `LDAP_ALLOWED_GROUP`, `LDAP_TLS_INSECURE=1` | Optional |

## Email (password resets, invites and reminders)

**Settings → Household → Email** (admins): your own mail server's host, security (STARTTLS on 587,
TLS on 465, or none for a relay on your network), username and password (write-only), the sender,
and Brewlab's address (links in emails start with it). **Send test** checks it. Besides
those links, Brewlab only sends the reminders someone turned on for themselves (Settings → Notifications).

Or set it on the server: `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURITY` (`starttls` / `tls` / `none`),
`SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` and `PUBLIC_URL`.

Each person adds their email under Settings → Account (or the admin does). Links work once (two
tries at the same moment can't both use one) and are stored only as a SHA-256 hash; choosing a
password from one signs that person out everywhere else. If Brewlab can't be reached when the link is
opened, the page says so and offers **Try again**: the link isn't used up.

**API tokens and a new password.** Changing a password (your own, an admin setting someone's, or
from a reset link) signs out other devices, but API tokens are a separate choice, because deleting
them stops scripts and Prometheus: an **Also delete … API tokens** box appears when there are any.
It's ticked by default on a reset from a *Forgot your password?* link (someone else may have had the
password), and unticked otherwise. Tokens you keep go on working; tokens you delete stop at once.

## Security notes

- Passwords are scrypt hashes. Sessions are random 256-bit tokens in an HttpOnly, SameSite=Lax
  cookie, and the database keeps only their SHA-256. They end after 180 days without use by default
  (see *Sign-in sessions* below). API tokens
  are stored the same way and last until they're deleted or reach the expiry chosen when they were made.
- Ten wrong passwords per address or username in 15 minutes pause sign-in for that address or
  username.
- Changes made with a session cookie must come from Brewlab's own pages (checked with
  `Sec-Fetch-Site`, else `Origin`).
- Behind a reverse proxy, set `TRUST_PROXY_HOPS=1`. Then cookies get `Secure` over HTTPS and the
  limits see real addresses.
- Signing out happens on the server first. If Brewlab can't be reached, a bar says you're still
  signed in, with **Try again**; nothing pretends otherwise. A brew in progress on the device is only
  discarded after asking.
- Uploaded photos follow sharing. A bag photo follows stash access. A brew photo is visible to its
  brewer and recorded drinkers, and to the whole household when brew logs are shared. Only the
  brewer can add or remove photos from that brew.
  Profile pictures are visible to everyone signed in.
- Links stored with bags, Discover picks and avoids (typed, imported or from an AI answer) must be
  http(s); nothing else is saved or shown as a link.
- Sign-in protects your data from other people on your network. It isn't a reason to put Brewlab
  on the open internet. See *Network exposure* in the README.
