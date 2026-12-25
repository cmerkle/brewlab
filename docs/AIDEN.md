# Fellow Aiden profiles and brew.links

Brewlab can turn a recipe into a brew profile for the **Fellow Aiden** brewer, save it to your Aiden, and give you its
**brew.link**, the link Fellow's app opens to add a profile to an Aiden. It can also turn a brew.link back into a recipe.

## Where it shows up

None of this appears until you have an Aiden. Add it from the gear library (Gear → Add gear → Fellow Aiden), or give
your own brewer **Brew profiles: Fellow Aiden** in the gear editor. After that:

- **A recipe for the Aiden** has **Aiden profile…** in its ⋯ menu, and an **Aiden profile** row under Brewer in Edit
  recipe (your own recipes; one shared with you can't be changed, so copy it first). The row shows where the profile
  is (Set up…, Saved, brew.link ready, Changed: update) and opens it; a new recipe needs saving first.
- **Recipes** has **Import a brew.link…** in its **+** menu, and next to the Aiden's heading.
- **Settings → Brewing → Fellow Aiden** is where you connect your Fellow account, check the connection, import a
  brew.link or disconnect.

## Making a profile

*Aiden profile…* opens a profile filled in from the recipe:

| Recipe | Profile |
|---|---|
| Name | Title (accents and symbols the Aiden can't show are simplified; at most 50 characters) |
| Coffee : water | Ratio (the Aiden takes 1:14 to 1:20 in half steps; the nearest is used) |
| The pours: steps whose water target goes up | The bloom and the pulses (other steps, such as a stir, a wait or a Finish cue, aren't something the Aiden does and are left out) |
| A first pour named *bloom*, or one using at most half the water, with more pours after it | Bloom: water as a multiple of the coffee (1–3×) for the time until the next pour |
| The pours after it | Pulses, as many as there are pours (up to 10), with their average gap (1–60 s) |
| Temperature | The bloom and every pulse (50–99 °C) |

The Aiden runs a bloom and evenly spaced pulses and splits the water itself, so uneven pours or written-out
techniques can't be carried over exactly. The profile lists what it left out and every value it moved to fit the
Aiden (a ratio rounded to a half step, a temperature above 99 °C, uneven pours spaced evenly): check it before you save.
The single-serve and batch baskets each have their own pulses; both start the same. With a basket's pulses off, its
**Brew temperature** is the one the Aiden pours at.

**Save** keeps the profile with the recipe. If you later change the recipe, the profile says so and offers **Refill
from the recipe**; it never changes by itself.

**Removing a profile:** in Edit recipe, the **×** next to the profile in the Aiden profile row, then *Save recipe* (Cancel keeps it).
Only the recipe forgets it: a profile already on your Aiden stays there, and its brew.link keeps working.

**Copy recipe** (in the recipe's ⋯ menu) copies the profile's settings with it; the copy gets its own brew.link when you make one.

**Copy settings as text** copies every setting, for typing into Fellow's app by hand. It works without a Fellow account.

## The brew.link

Fellow only makes a brew.link for a profile that's saved on an Aiden, so **Send to Aiden** needs your Fellow account
(the email and password you use in Fellow's app). It:

1. saves the profile to the Aiden on your account (it stays there, like a profile you made in Fellow's app); with more
   than one Aiden on the account it asks which, and the profile says which Aiden it's on,
2. asks Fellow for its brew.link and keeps it with the recipe. If that step fails, the profile is already on the Aiden:
   **Make brew.link** tries the link again for that profile (it never adds a second one).

The link shows at the top of the profile (Copy, Share, Open) and on the recipe. Change the profile and the link is
marked out of date until **Update on Aiden**, which changes the same profile on your Aiden and makes a new link. If you deleted the profile on the Aiden, Update makes it again.

If Fellow loses the response to a new profile, Brewlab remembers which brewer it tried and pauses automatic retries.
Check that brewer in Fellow’s app. You can use an existing copy there, or remove it before choosing **I checked · try again**.

## Recipes the Aiden can brew

For a recipe on your Aiden, Edit recipe says how the Aiden will brew it, or what it can't do as written: water its dial doesn't
offer, a ratio between half steps, a temperature above 99 °C, uneven pours, a stir, too much coffee, or a grind category for the
other basket. **Make it fit** changes the form to the closest recipe it can brew; nothing is saved until you save.

| | Single-serve basket (green) | Batch basket (blue) |
|---|---|---|
| Water | up to 450 ml | above 450 ml, up to 1.5 L |
| Filter | cone (#2) | flat-bottom (8–12 cup) |
| Shower head | one green dot | three blue dots |
| Most coffee | not stated by Fellow | 82.5 g (110 g for cold brew) |
| Grind category in Brewlab | Pour-over | Drip coffee maker |

At 1:16 the batch limit is about 1300 ml. The limits come from Fellow's get-to-know-you guide.

**Cold brew** is one of the Aiden's own profiles (in Guided Brew). Brewlab logs it but has no profile to send.

## Brewing on the Aiden

**Brew** on a recipe for the Aiden opens Brew setup with a *Fellow Aiden* card instead of the pours: the basket, the bloom and
pulses, and where the profile is. If it isn't on your Aiden (or has changed), the main button is **Send to Aiden** / **Update on
Aiden**. Without a Fellow account you can go straight on, and the settings to enter by hand are listed. The next screen takes the
timer's place, step by step at the machine. Tap **Log brew** when it's done; the log gets the temperature and pours of the profile.
*Use the pour timer instead* is there if you want it.

If the profile was removed on the Aiden, tap **Send it again** there or in *Aiden profile…*.

**Amounts it can't brew.** With more coffee than the batch basket takes, or more water than the tank holds, sending and starting are
off until you pick an amount that fits. You can still log the brew. If you locked the water at an amount the dial doesn't have, pick one.

**Temperature and trials.** The Aiden brews at its profile's temperature. Type another in Brew setup, or apply a suggestion (also for
fewer pulses), and the main button sends the profile changed for that brew. The temperature is the first pulse's, and the bloom and
other pulses move with it. The recipe keeps its own settings: next time, Brew setup offers to put the usual profile back. *Save to
recipe* after a better trial keeps it.

**The other basket.** A recipe written for one basket and brewed at an amount for the other gets that basket's grind range. The note by
the grind setting has a starting point; check it before you grind.

**Water amounts.** The Aiden's dial only offers certain amounts. Brewlab moves a brew to the nearest one and changes the
coffee to keep the ratio (40 g / 640 g becomes 40.6 g / 650 g), and says so first. Saved
recipes never change by themselves. Settings → Brewing → Fellow Aiden has the units your Aiden shows and the amounts:

| Units on the Aiden | Default amounts |
|---|---|
| Precise (ml) | 150–450 ml in steps of 10, then 500–1500 ml in steps of 50 |
| Cups | 1–10 cups in half cups, a cup being 150 ml (75 ml steps) |

Fellow doesn't publish these: they come from its cup sizes, a retailer's video and owners' reports. Change them if your Aiden shows others.

## Importing a brew.link

**Import a brew.link** asks for the link, shows the profile, and asks which basket the recipe is for and how much
water you brew (the coffee follows from the profile's ratio). **Make a recipe** opens
the recipe editor with a bloom step and one step per pulse of that basket; save it and the profile and its link are
saved with it. Importing works without a Fellow account. Brewlab takes hot brew profiles; a link to a kind it doesn't
know (such as a cold brew profile) is refused with a reason rather than guessed.

## With the assistant

With an AI provider connected, the Brewlab assistant can write Aiden profiles too: ask it for a recipe for your Aiden,
or a profile for one of your recipes ("an Aiden profile for my Kenya recipe, a little hotter at the end").

- A new recipe comes as a draft with its profile. *Review recipe* shows the profile's settings in the Aiden profile row
  ("From the assistant", with a × to leave it out), and *Save recipe* saves both.
- A profile for an existing recipe shows as a change ("Aiden profile: added", or "replaced") that you can **Apply** with
  one tap, or review in the recipe's editor.
- Only for recipes on a brewer that takes Aiden profiles, and only profiles within the Aiden's limits: anything else
  is left out, and the reply says why. Nothing is moved to fit.
- The assistant never makes or sends a brew.link. Tap *Send to Aiden* in the recipe's Aiden profile; after a
  suggested profile replaces one that had a link, *Update on Aiden*.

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
