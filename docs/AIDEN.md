# Fellow Aiden recipes and brew.links

A recipe for a **Fellow Aiden** is its brew profile: you set how the Aiden brews it in the recipe itself, and Brewlab saves
it to your Aiden and gives you its **brew.link**, the link Fellow's app opens to add a profile to an Aiden. It can also turn a brew.link back into a recipe.

## Where it shows up

None of this appears until you have an Aiden. Add it from the gear library (Gear → Add gear → Fellow Aiden), or give
your own brewer **Brew profiles: Fellow Aiden** in the gear editor. After that:

- **Edit recipe** shows the Aiden's own settings when the recipe's brewer is an Aiden, and **Save and send to Aiden**.
- **A recipe for the Aiden** has **Send to Aiden** (or **Update on Aiden**, or **Aiden and brew.link…**) in its ⋯ menu, for
  your own recipes; copy one shared with you first.
- **Recipes** has **Import a brew.link…** in its **+** menu, and next to the Aiden's heading.
- **Settings → Brewing → Fellow Aiden** is where you connect your Fellow account, check the connection, import a
  brew.link or disconnect.

## A recipe for the Aiden

There is one thing to fill in, the recipe. With an Aiden as its brewer, Edit recipe only offers what the Aiden can do:

| Field | What you can pick |
|---|---|
| Basket | single-serve or batch |
| Water | the amounts on the Aiden's dial for that basket (see *Water amounts*) |
| Ratio | 1:14 to 1:20 in half steps, without those that need more coffee than the basket takes |
| Coffee | follows from the water and the ratio |
| Temperature | 50–99 °C in half degrees; *Temperature by pour* for the bloom and each pulse |
| Bloom | on or off, 1–3× the coffee, and its time |
| Pulses | 1 to 10, and 1–60 s between them (equal amounts: the Aiden splits the water itself) |

The grind category follows the basket. Switching baskets keeps the water if the other one takes it, and otherwise moves it to the nearest
amount. The Aiden's profile doesn't hold the basket or the water: Brewlab keeps both with the recipe, and you set them at the machine. The other basket brews the recipe the same way unless you *Set it separately*. The
recipe's name is its name on the Aiden (accents and symbols the Aiden can't show are simplified; at most 50 characters), and its
steps are the bloom and pulses.

**Save recipe** only saves. **Save and send to Aiden** saves it and puts it on your Aiden in one go.

**A recipe from somewhere else** (written for another brewer, from an older version, or from the assistant) is fitted when you open it, and *Changed to
fit the Aiden* lists every change: water moved to the dial, a ratio to a half step, a temperature above 99 °C, uneven pours made even, a
stir left out. Nothing is saved until you save. A saved recipe you never opened is fitted when it's sent; if that changes it, you see the
list first, and the recipe is saved as sent.

| | Single-serve basket (green) | Batch basket (blue) |
|---|---|---|
| Water | up to 450 ml | 500 ml to 1.5 L |
| Filter | #2 wedge (102) | flat-bottom (8–12 cup) |
| Shower head | one green dot | three blue dots |
| Most coffee | not stated by Fellow | 82.5 g (110 g for cold brew) |
| Grind category in Brewlab | Pour-over | Drip coffee maker |

The strongest batch ratio depends on the water: 1:15 at 1200 ml, 1:16 at 1300 ml, 1:18.5 at 1500 ml. A recipe with more coffee than that keeps its water
and gets the strongest ratio that fits. The limits come from Fellow's get-to-know-you guide.

**Cold brew** is one of the Aiden's own profiles (in Guided Brew). Pick *Cold brew* in the recipe; Brewlab logs it but has nothing to send.
There is no temperature to set for it; if you measure one, type it in the log.

**Another brewer:** change the recipe's brewer and it's an ordinary recipe again. What's on your Aiden stays there, and its brew.link keeps working.
Change it back and Brewlab updates the same one.

**Duplicate** (in the recipe's ⋯ menu) copies the settings with it; the copy gets its own brew.link when you send it.

**Copy settings as text** (in *Send to Aiden*) copies every setting, for typing into Fellow's app by hand. It works without a Fellow account.

## The brew.link

Fellow only makes a brew.link for a profile that's saved on an Aiden, so **Send to Aiden** needs your Fellow account
(the email and password you use in Fellow's app). It:

1. saves the profile to the Aiden on your account (it stays there, like a profile you made in Fellow's app); with more
   than one Aiden on the account it asks which, and the profile says which Aiden it's on,
2. asks Fellow for its brew.link and keeps it with the recipe. If that step fails, the profile is already on the Aiden:
   **Make brew.link** tries the link again for that profile (it never adds a second one).

The link shows with Copy, Share and Open, and on the recipe. Change the recipe and the link is out of date until you send it again
(**Update on Aiden**), which changes the same profile on your Aiden and makes a new link. If you deleted it on the Aiden, Update makes it again.

If Fellow loses the response to a new profile, Brewlab remembers which brewer it tried and pauses automatic retries.
Check that brewer in Fellow’s app. You can use an existing copy there, or remove it before choosing **I checked · try again**.

## Brewing on the Aiden

**Brew** on a recipe for the Aiden opens Brew setup with a *Fellow Aiden* card instead of the pours: the basket, the bloom and
pulses, and whether the recipe is on your Aiden. If it isn't on your Aiden (or has changed), the main button is **Send to Aiden** / **Update on
Aiden**. Without a Fellow account you can go straight on, and the settings to enter by hand are listed. The next screen takes the
timer's place, step by step at the machine. Tap **Log brew** when it's done; the log gets the temperature and pours it brewed with.
Back returns to Brew setup.

**Edit brew** and **Log a brew** have the same fields: basket, water, ratio, the coffee you weighed, and the profile it ran. Put right there what you
changed at the machine; it changes that brew only, not the recipe or your Aiden.

**Re-brew** repeats a cup as it was: its ratio, basket, temperature and pulses, even if the recipe has changed since. Brews logged before
Brewlab kept those settings are worked out from their pours.

If it was removed on the Aiden, tap **Send it again** there.

**Amounts.** Brew setup is set like the machine: the basket, a water amount on its dial and a ratio, and the coffee is filled in. You can
type over the coffee, say to use up the last 20 g of a bag. The water and ratio stay, since they're what the Aiden is set to, and
Brewlab says what the Aiden will ask for and what ratio you're really brewing. The bloom is still the one for the coffee it asked for,
so for more than a gram or two pick another ratio instead. Another water amount or ratio works the coffee out again. The log saves what you used.

A recipe with amounts the Aiden can't be set to starts from the closest it can, and says so. With more coffee than the batch basket
takes, sending and starting are off until you use less; you can still log the brew.

**Ratio, temperature and trials.** The Aiden brews at the ratio and temperature it was sent. Pick another ratio or type another temperature in Brew setup, or apply a suggestion (also for
fewer pulses), and the main button sends the recipe changed for that brew. The temperature is the first pulse's, and the bloom and
other pulses move with it. The recipe keeps its own settings: next time, Brew setup offers to put the usual ones back. *Save to
recipe* after a better trial puts the change in the recipe's settings; if your Aiden has others by then, the recipe asks to be sent again.

**The other basket.** Brew setup has the same basket switch, for this brew only. The grind then moves to that basket's range. The note by
the grind setting has a starting point; check it before you grind.

**Water amounts.** The Aiden's dial only offers certain amounts. A recipe from elsewhere is moved to the
nearest one, with the coffee that keeps the ratio (40 g / 640 g becomes 40.6 g / 650 g). Settings → Brewing → Fellow Aiden has the units your Aiden shows and the amounts:

| Units on the Aiden | Single-serve | Batch |
|---|---|---|
| Precise (ml) | 150–450 ml in steps of 10 | 500–1500 ml in steps of 50 |
| Cups (150 ml each) | 1–3 cups in half cups | 3½–10 cups in half cups |

Fellow doesn't publish these. Both were read off an Aiden (cups run from 1 to 10 in half cups); that single-serve stops at 3 cups comes from Fellow's guide. Change them if your Aiden shows others.

## Sync with your Aiden

**Recipes → + → Sync with Aiden** (or **Sync** next to the Aiden's heading) looks at what's on your Aiden. It needs your Fellow account and only reads.

**Add recipes.** Profiles that aren't in Brewlab are listed as *Yours*, *Drops* and *Fellow's*. Tick the ones you want, pick the basket, and add them. A profile holds no
water, coffee or grind, so a recipe starts with a common amount for that basket and an empty grind; change them in the recipe. If a Drop is named after a coffee in your
Stash, you can link the two. Fellow's Cold Brew becomes a cold brew recipe. A profile Brewlab can't take says why.

A recipe added this way is already on your Aiden: Brew setup has nothing to send. It stays in Brewlab when a Drop leaves the Aiden, and Brew setup says it isn't there any more. Fellow's own profiles are never
changed, on the Aiden or in Brewlab: when you change how one brews (in the recipe editor, or for a brew in Brew setup), Brewlab asks and saves your version as a recipe of your own, “(mine)” after its name unless you
renamed it. Its grind, amounts at the same ratio, coffee and notes are yours to change.

**Rename.** Rename the recipe and choose *Save and send to Aiden*: the same one on your Aiden gets the new name. One renamed in Fellow's app is listed as changed here.

**Delete.** Deleting a recipe that's on your Aiden (its ⋯ menu) can delete it there too: a switch, off to start with. If it was changed on the Aiden since, you see that first. If Fellow can't be reached, both stay. Fellow's own
are never deleted from the Aiden.

**Changed.** Recipes that no longer match what's on the Aiden are listed first, with what differs:

| | You can |
|---|---|
| Changed on your Aiden (or in Fellow's app) | **Update recipe** |
| Changed in Brewlab | **Update Aiden** |
| Changed on both | either one |
| Not on your Aiden any more | **Send to Aiden** |

*Update recipe* takes the name, ratio, bloom, pulses and temperatures. The basket, bag, grind and notes stay, and the coffee follows the ratio. The water stays too, unless
the Aiden can't brew that amount at the new ratio: then the new amount is listed with the other differences. An old brew.link is dropped, since it
brews the old settings; *Make a brew.link* makes a new one.

**When you open it.** Opening a recipe (its editor, Brew setup, or a log it's picked in) looks at the Aiden too. If the two differ, Brewlab asks at once which one to keep and updates the other. Back leaves both as they are. A brew you've already logged never changes.

Nothing is ever taken over by itself, and sending a recipe that was also changed on the Aiden asks which one to keep first.
If Brewlab can't see what's on the Aiden before it updates a recipe there, it sends nothing and says so.

## Importing a brew.link

**Import a brew.link** asks for the link, shows what it brews, and asks which basket the recipe is for and how much
water you brew (the coffee follows from the profile's ratio). **Make a recipe** opens
the recipe editor with its settings; save it, and the link is kept with it as long as the settings are still the ones the link brews. Importing works without a Fellow account. Brewlab takes hot brew profiles; a link to a kind it doesn't
know (such as a cold brew profile) is refused with a reason rather than guessed.

## With the assistant

With an AI provider connected, the Brewlab assistant can write recipes for your Aiden and change them ("a little hotter at the end").

- A new recipe comes as a draft set up for the Aiden. *Review recipe* opens it with the suggested settings in the editor's own fields.
- A change to how a recipe is brewed on the Aiden is reviewed in the editor (there is no one-tap **Apply** for it), so what you save is what the Aiden can do.
- Ask about a brew ("what if I make 900 g?", "a bit stronger?") and it works it out as Brew setup does: the basket, an amount on the dial, the ratio to set and the coffee the Aiden will ask for. Opened from Brew setup, it knows what you've picked there.
- Settings outside the Aiden's limits are left out, and the reply says why.
- The assistant never sends anything to your Aiden: tap *Save and send to Aiden*.

## Your Fellow account

- Kept in `/data/secrets.json` (readable only by the app, outside the database), the same place as an AI key. It is
  never in an export, a snapshot or any API answer; the app only shows which email is connected.
- It's tried before it's saved, so a typo is caught at once.
- An export has your recipes' settings, but not which Aiden they're on. After restoring one, send a recipe again before you brew it.
- With sign-in on, each person connects their own account; removing a person removes theirs.
- **Disconnect** forgets it. Profiles already on your Aiden and their links stay.
- The online demo can't reach Fellow, so it has no brew.links (saving recipes and *Copy settings* work).

## About Fellow's service

Fellow has no public API. Brewlab talks to the service Fellow's own app uses, the way the open-source
[fellow-aiden](https://github.com/9b/fellow-aiden) library does. That service isn't documented and Fellow can change
it at any time; if that happens, saving recipes in Brewlab and *Copy settings* keep working while sending doesn't.
Brewlab sends only your account (to sign in) and the recipe's settings, identifies itself honestly, and sends one profile at a
time.

`FELLOW_API_URL` points Brewlab at another address (the tests use a local stand-in, `tests/fixtures/fellow-stub.mjs`).
