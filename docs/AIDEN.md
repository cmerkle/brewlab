# Fellow Aiden profiles and brew.links

Brewlab can turn a recipe into a brew profile for the **Fellow Aiden** brewer, save it to your Aiden, and give you its
**brew.link**, the link Fellow's app opens to add a profile to an Aiden. It can also turn a brew.link back into a recipe.

## Where it shows up

None of this appears until you have an Aiden. Add it from the gear library (Gear → Add gear → Fellow Aiden), or give
your own brewer **Brew profiles: Fellow Aiden** in the gear editor. After that:

- **A recipe for the Aiden** has **Aiden profile…** in its ⋯ menu, and an **Aiden profile** row under Brewer in Edit
  recipe (your own recipes; one shared with you can't be changed, so copy it first). The row shows where the profile
  is (Set up…, Saved, brew.link ready, Changed: update) and opens it; a new recipe needs saving first.
- **Recipes** shows **Import a brew.link** next to the Aiden's heading.
- **Settings → Brewing → Fellow Aiden** is where you connect your Fellow account, check the connection, import a
  brew.link or disconnect.

## Making a profile

*Aiden profile…* opens a profile filled in from the recipe:

| Recipe | Profile |
|---|---|
| Name | Title (accents and symbols the Aiden can't show are simplified; at most 50 characters) |
| Coffee : water | Ratio (the Aiden takes 1:14 to 1:20 in half steps; the nearest is used) |
| A first step named *bloom*, or one using at most half the water | Bloom: water as a multiple of the coffee (1–3×) for the time until the next step |
| The steps after it | Pulses, as many as there are steps (up to 10), with their average gap (5–60 s) |
| Temperature | The bloom and every pulse (50–99 °C) |

The Aiden runs a bloom and evenly spaced pulses and splits the water itself, so uneven pours or written-out
techniques can't be carried over exactly: check the profile before you save it. The single-serve and batch baskets
each have their own pulses; both start the same.

**Save** keeps the profile with the recipe. If you later change the recipe, the profile says so and offers **Refill
from the recipe**; it never changes by itself.

**Removing a profile:** in Edit recipe, the **×** next to the profile in the Aiden profile row, then *Save recipe* (Cancel keeps it).
Only the recipe forgets it: a profile already on your Aiden stays there, and its brew.link keeps working.

**Copy recipe** (in the recipe's ⋯ menu) copies the profile's settings with it; the copy gets its own brew.link when you make one.

**Copy settings as text** copies every setting, for typing into Fellow's app by hand. It works without a Fellow account.

## The brew.link

Fellow only makes a brew.link for a profile that's saved on an Aiden, so **Create brew.link** needs your Fellow account
(the email and password you use in Fellow's app). It:

1. saves the profile to the Aiden on your account (it stays there, like a profile you made in Fellow's app),
2. asks Fellow for its brew.link and keeps it with the recipe.

The link shows at the top of the profile (Copy, Share, Open) and on the recipe. Change the profile and the link is
marked out of date until **Update brew.link**, which changes the same profile on your Aiden and makes a new link. If you deleted the profile on the Aiden, Update makes it again.

## Importing a brew.link

**Import a brew.link** asks for the link, shows the profile, and asks how much coffee you use (the Aiden works from
the ratio, so a recipe needs a dose to show grams; about 20 g fills the single-serve basket). **Make a recipe** opens
the recipe editor with a bloom step and one step per pulse; save it and the profile and its link are kept with it.
Importing works without a Fellow account.

## With the assistant

With an AI provider connected, the Brewlab assistant can write Aiden profiles too: ask it for a recipe for your Aiden,
or a profile for one of your recipes ("an Aiden profile for my Kenya recipe, a little hotter at the end").

- A new recipe comes as a draft with its profile. *Review recipe* shows the profile's settings in the Aiden profile row
  ("From the assistant", with a × to leave it out), and *Save recipe* saves both.
- A profile for an existing recipe shows as a change ("Aiden profile: added", or "replaced") that you can **Apply** with
  one tap, or review in the recipe's editor.
- Only for recipes on a brewer that takes Aiden profiles, and only profiles within the Aiden's limits: anything else
  is left out, and the reply says why. Nothing is moved to fit.
- The assistant never makes or sends a brew.link. Tap *Create brew.link* in the recipe's Aiden profile; after a
  suggested profile replaces one that had a link, *Update brew.link*.

## Your Fellow account

- Kept in `/data/secrets.json` (readable only by the app, outside the database), the same place as an AI key. It is
  never in an export, a snapshot or any API answer; the app only shows which email is connected.
- It's tried before it's saved, so a typo is caught at once.
- With sign-in on, each person connects their own account; removing a person removes theirs.
- **Disconnect** forgets it. Profiles already on your Aiden and their links stay.
- The online demo can't reach Fellow, so it has no brew.links (saving a profile and *Copy settings* work).

## About Fellow's service

Fellow has no public API. Brewlab talks to the service Fellow's own app uses, the way the open-source
[fellow-aiden](https://github.com/9b/fellow-aiden) library does. That service isn't documented and Fellow can change
it at any time; if that happens, saving profiles in Brewlab and *Copy settings* keep working while sending doesn't.
Brewlab sends only your account (to sign in) and the profile, identifies itself honestly, and sends one profile at a
time.

`FELLOW_API_URL` points Brewlab at another address (the tests use a local stand-in, `tests/fixtures/fellow-stub.mjs`).
