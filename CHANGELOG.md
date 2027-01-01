# Changelog

## Unreleased

- **Guests.** *Who drank this?* counts guests too, with or without a household. They get a part of the brew like anyone else, or untick yourself and it was just for them.
  They can't rate it. Their coffee counts as yours in *Coffee used* and *Cost of your coffee*, not in your cost per cup or caffeine.
- When the amounts entered come to less than the brew, it says about how much wasn't drunk.
- After a brew you didn't drink there's no caffeine summary, and nothing asks you to rate it, the assistant included.
- Who a brew was for reads better: “You, Sam, and a guest”. Someone else's log names them instead of you.
- A coffee you only ever brewed for others no longer shows the whole pot as its cost per cup.
- Fixed: when the only person a brew was for took it out of their log, its brewer couldn't edit it any more. It now counts as the brewer's.
- Fixed: a recipe edited in another window while it was being deleted from the Aiden lost that edit. It's now kept.
- Leaving a brew's log form asks first once you've filled in anything, not only a rating or notes.

## 0.30.0

- **Sync with Aiden.** Recipes → + → *Sync with Aiden* shows what's on your Fellow Aiden: your own profiles, Fellow's Drops and its built-in ones. Tick the ones you want and
  they become recipes you can brew and log. They count as already on the Aiden, so there's nothing to send.
- **Changes go both ways.** When a recipe was changed on the Aiden or in Fellow's app, Brewlab shows what differs and updates the recipe with one tap, in *Sync with Aiden* and in Brew setup.
  The recipe keeps its water, coffee, grind and notes. If both sides changed, you choose which one to keep, and sending never replaces a change you haven't seen.
- Fellow's own profiles are never changed: when you change how one brews, Brewlab asks and saves your version as a copy, with “(mine)” after its name. The original stays.
- Deleting a recipe that's on your Aiden can delete it there too.
- Opening a recipe that differs from the one on your Aiden asks which one to keep, and updates the other.
- An old copy of the app updates itself when it opens, also between builds of the same version.
- Messages at the bottom of the screen have the same glass look as the ⋯ menus, with a ✓ or a red ! in front.

## 0.29.0

- **Accessories used.** Recipes and brews can list the kettle, scale, server, milk pitcher and other accessories from your gear. Brew setup and the log start with the recipe's, or the last ones used
  with that brewer. It's a record only: the brew's page shows them, and Insights → Setup counts the brews each one was used for. The Brew Log can be filtered by them, and the assistant knows them too.
- New puck prep accessory type: RDT atomizer, offered with the *Spray beans* step.

## 0.28.0

- **Photos from product pages.** Ask the assistant to add photos to your gear, filters or coffees, or give it a product link. Each card shows the photos
  found on the page: pick one and tap Apply, or Apply all. An item that already has a photo shows it beside the new ones, and nothing is saved until you say so.
- New gear and filters from the assistant come filled in: with web search on it looks up the details, today's price, a link and photos by itself, and tries other shops when the first ones have no photo or price.
  Each found price says where it's from, since it may not be what you paid.
- **From a link.** The photo field for gear, accessories, filters and coffees can also take a photo from a product page, without AI.
- Brewlab reads the page itself and keeps its own copy of the photo, so it stays if the shop removes it. Shops that block automatic requests say so.
- **Send photos to the assistant.** The camera button beside the message box adds up to four photos (or paste them): a coffee bag, a grinder, a written recipe, or a
  shopping cart or order to add what's in it, prices included. A photo you sent can become an item's photo or go on a brew.
- **Latte art advice.** Ask "How's my latte art?" and the assistant looks at the photos on your own latest milk drink; ask if you're getting better and it compares
  several. The photos it looked at are shown under its answer. It doesn't score them.
- Filters have a price and a date acquired, and *Add a pack* takes them for each new pack. Insights' spending chart shows filters on their own or with everything else;
  they're used up, so they aren't part of what your gear cost.
- **Duplicate** is in the ⋯ menu of every recipe, brew, coffee, water, filter, grinder, brewer and accessory. It opens a new entry filled in from that one, and nothing is saved
  until you tap Save. (*Copy recipe* used to save straight away.)
- **Baskets and caps.** List the baskets of any brewer in its editor, as many as you have, each with the filters that go in it and how much coffee it's made for. An AeroPress has caps instead, such as
  Standard and Flow control, and any brewer's can be called something else. Recipes and brews say which one they use, Brew setup starts with it and offers its filters, and a dose that's too big for a basket is pointed out. Dialing in treats another
  basket or cap as another setup, and Insights compares them. The Aiden's single-serve and batch baskets are listed the same way, and you can add your own.
- **Puck prep.** Espresso recipes and brews can list how the puck was prepared: each step (spray, shake, WDT, distribute, tamp, or your own) with the gear you used for it, in the order you drag them
  into. Brew setup starts with the recipe's steps, or the last ones used on that machine, and the timer shows them before you start the shot. Dialing in points out when they changed.
- A new espresso recipe starts at 18 g to 36 g with one step, or at your basket's size, and Log a brew starts at 1:2. The timer's words fit a shot too.
- The assistant's cards for new gear, coffee and recipes say what each one is: type, brand, price or amounts.
- **Caffeine from drinks you didn't brew.** *Add caffeine…* in the Brew Log's + menu records a drink from a café, with how much caffeine it had and when. It counts toward your day's caffeine and
  daily limit, not your brews, coffee used or ratings.
- The Brew Log's + is a menu: *Log a brew…*, *Use coffee…* (pick a coffee and how much, without opening the Stash) and *Add caffeine…*.
- On iPhone, the lines between rows of a form or a menu no longer go missing at some scroll positions.
- A date with a time is two fields, so everything in a form lines up.
- The assistant can add caffeine from a drink you didn't brew: tell it what you had and confirm.
- *Use coffee* takes a date and time, and is the same form from the Brew Log, a bag's ⋯ menu and its usage history. It shows what's left in the bag. What you typed there or in *Add caffeine…* survives folding the phone.
- A frozen bag that's used up offers *Mark finished* first, on its Stash card and its page.
- The assistant can set the water recipe on a brew or recipe.
- Sharing a recipe as CoffeeJSON says when its water recipe, secondary grind or roast level can't go along.
- Prometheus and the Grafana dashboard have puck prep tools, spending on coffee, gear and filters, accessories, gear care due and the caffeine you didn't brew. The dashboard also shows brews against their target time, baskets, puck prep steps and what your gear cost.
- Added caffeine and *Use coffee* show in the Brew Log between your brews, as short rows you can tap to change, duplicate or delete. The log's filters can show only those, with their total, and the date range covers them too. They don't count as brews.
- Insights → Setup shows how many brews each puck prep tool was used for.
- A recipe's ⋯ menu is at the top right of its card, open or closed, and has *Edit*.
- Removing a basket that recipes use asks first, and brews made with it keep it.
- A use of coffee dated on a phone in another time zone than the server opens the bag on the right day.
- *Delete* is in every item's ⋯ menu, also for gear, filters, waters and brews in the log. It asks first.
- New accessory types: blind shaker and dosing cup, under Puck prep, and milk pitcher.
- A toggle in a form, such as Whole bean / Pre-ground, is exactly as wide as the fields around it.
- Settings pickers that don't fit beside their label fill the row below it.
- Prices always show their cents ($285.80, not $285.8), in the fields and everywhere they're listed.

## 0.27.0

- **Photos of your gear.** Add a photo to a grinder, brewer or filter in its editor. It shows on its card in Gear, and large with a tap when the card is open. Like bag
  photos, it's seen by whoever can see the gear, and kept with *Keep a copy of photos* and in exports with photos (#11).
- **Accessories.** A new tab in Gear for your kettle, scale, server, storage and puck prep tools, or any type of your own: photo, brand, link, notes and care reminders
  (a kettle can remind you to descale it) (#12).
- **Date acquired, price and No longer used** for grinders, brewers and accessories. What you no longer use is folded away in Gear and isn't offered for new recipes and brews;
  the ones that have it keep it. Exports leave these out unless you include personal details.
- **What your gear cost** in Insights → Setup, by type, with the total on Overview. Overview's spending chart can show coffee, gear or both.
- The assistant sees all of your gear and can add or change any of it. With web search on, ask it to look up prices for everything you own; *Apply all* saves several changes at once.
- Text fields are the same height with the same corners everywhere, and in a form every field, picker and switch is the same width too, and a photo in an editor fills its card, with a × in its corner to take it off, and shows as soon as it's added.
- In Insights, a chart beside a taller card fills its own card instead of leaving a gap under it.
- The ⋯ and + menus look like iOS's own: rounded, see-through, with lines only between groups. A long one no longer runs behind the tab bar.
- *Filters it takes* on a brewer is a plain list of shapes, with no grind category beside each.
- Fields that belong together, such as a picker and your own text for *Custom…*, share one box.
- On iPhone, removing a care reminder or a filter no longer opens the picker next to it.
- Forms are easier to follow: a unit sits inside its box (also elevation's two, bag size, prices and care intervals), a × in the corner of a step, additive, blend component or care reminder takes it off, *+ Add …* reads the same everywhere,
  and settings you rarely need fold away. Edit bag starts with the photo, and a grinder's scale settings are next to its units.
- The quick ratios suit the brew: espresso, AeroPress, Rapid Brewer, moka pot, Turkish and cold brew each have their own, from a 1:3.6 soup shot to a 1:16 AeroPress; the rest have 1:13 to 1:17.
  The ratio calculator has a switch for filter, AeroPress, Rapid Brewer and espresso.
- Bitterness is said as none, a little, moderate, fairly bitter or very bitter.
- The flavor profile on a brew's page fits the "Extraction balance" beside it, Water cards have their ⋯ at the top like other cards, and every dialog has the page's background.
- The gear editor shows how many settings a grinder's step, min and max make, and refuses fewer than five. Steps count from the min: a dial from 1 to 9 by 2
  is set at 1, 3, 5, 7 and 9.
- Even spacing on every screen: the same room at the top and bottom of cards, rows and forms, dividers that stop short of both edges, and menus, tables and buttons that line up with the text.
- A notes box grows with what's in it instead of cutting a line in half, and an ⓘ in a card's title opens under the title instead of squeezing it.
- Brew setup no longer links to the ratio calculator, since its own ratio card does the same; the calculator is still a page of its own. The recipe editor no longer repeats the target time under its field.
- On the narrowest screens dates are no longer cut short, and a photo leaves room for the gear's name.
- Scrolling the page closes an open ⋯ menu. Changing the currency also asks when only your gear has prices.

## 0.26.2

- Menus (⋯ and +), suggestion lists and the column picker are lighter than the page in dark mode and have an outline, so they're easier to see (#10).
- The gear editor says so when a grinder's step is too big for its dial (such as 40, the number of clicks, instead of 1) or its max isn't above its min. A grinder
  already saved that way takes any grind setting you type, instead of jumping to its maximum (#9).
- Fixed: editing a grinder with numbered settings (such as a Fellow Ode) a second time switched its unit to clicks, which was then refused or saved wrong.

## 0.26.1

- The flavour radar is back on a brew's page, next to the scales.
- The tabs in Insights, Gear, Settings and Discover have the same space above and below them.

## 0.26.0

### Fellow Aiden and drip coffee makers

- **Recipes for a Fellow Aiden.** With an Aiden in your gear, a recipe for it is its brew profile. Edit recipe offers only what the Aiden can do: the single-serve or batch basket, the water amounts on its dial for that basket, ratios from 1:14 to 1:20 in half steps, coffee within the basket's limit, the bloom, equal pulses, and one temperature or one for each pour. *Save and send to Aiden* saves it and puts it on your Aiden, with a brew.link to share. Recipes from elsewhere are fitted when you open them, and every change is listed. See docs/AIDEN.md.
- Brewing on an Aiden: Brew setup sends the recipe if it isn't on your Aiden, and a screen with what to do at the machine (grind, basket, filter, shower head, water) takes the timer's place. The log records the temperature and pours the Aiden used.
- A temperature or number of pulses changed for one brew is sent for that brew only; next time, Brew setup offers to put the recipe's own back. For next time suggests changes the Aiden can make.
- Brew setup for an Aiden is set like the machine: basket, water and ratio from what it offers, with the coffee filled in. Type over the coffee if you weigh out another amount: the Aiden keeps its settings, and the log has what you used. Another ratio is sent for that brew. Settings → Brewing → Fellow Aiden has precise ml or cups, and each basket's amounts.
- **Drip coffee makers have their own brew screen.** Brewing on one shows what to do at the machine (grind, fill, start, and anything the recipe adds) instead of the pour timer, with an optional time that counts up. Back returns to Brew setup. It's the *Brews by itself* setting on a brewer: on for drip coffee makers, including ones you already have, and yours to change.
- Edit brew and Log a brew for an Aiden are set like the machine too: basket, water and ratio from what it offers, and the profile it ran (temperature, bloom, pulses) in place of pour steps. The brew's page shows that profile. Editing a logged brew never changes the recipe or your Aiden.
- Re-brew and the coffee page's *Brew it this way* repeat what an Aiden really ran for that cup: its ratio, basket, temperature and pulses, whatever the recipe says now. Comparing cups shows when the pulses differ.
- An export leaves out which Aiden your recipes are on, so a restored recipe is sent again before you brew it.
- *Import a brew.link* turns a link into a recipe, for the basket and water you choose.
- Connect your Fellow account in Settings → Brewing → Fellow Aiden. It's kept in the private secrets file, never in the database, exports or backups. This uses Fellow's unofficial app service. Without an account, the settings are listed to enter by hand.
- The Brewlab assistant and Recommend a brew know the Aiden's amounts and limits. The assistant sets up a brew on it the way Brew setup does
  (basket, water, ratio, coffee, pulses), and can say in a gear draft that a brewer brews by itself.
- The coffee page's *Next cup* gives advice an Aiden or a drip machine can follow, and Log a brew records the basket the water goes in.
- The recipe library has two recipes for the Aiden.
- Gear editor: brewers have a *Brew profiles* field (None / Fellow Aiden); the library's Fellow Aiden has it set.

### Coffee filters

- **Coffee filters.** Gear → Filters keeps the papers, cloths, metal filters and puck screens you brew with. Add them from a library of 45, with papers and puck screens for 40 to 58 mm espresso baskets and cloths for siphons (Hario, CAFEC,
  Kalita, Origami, Chemex, AeroPress, Melitta, Fellow, Sibarist and more, each with its product page), which starts with what fits your brewers, or add
  your own. Filters follow the household's Gear sharing and are in exports and restores.
- **Recipes and brews say which filter.** Pick one, a stack of up to three, or No filter in the recipe editor, Brew setup and the log. Brew setup starts with the
  recipe's, else the one you used last on that brewer. For espresso, AeroPress and the OXO Rapid Brewer they're a stack, drawn with the coffee in it: drag a filter above or below the coffee, or tap it to switch sides.
- The coffee page compares cups made with the same filter, and says when the filter changed between two cups. Advice never puts another paper's effect down to the grind.
- Recipes and the Brew Log can be filtered by coffee filter, and it travels in Brewlab JSON and CoffeeJSON files.
- **Know how many filters are left.** Turn on *Count what's left* in a filter's editor and enter how many you have: every brew takes off as many as it used, and editing or deleting a brew keeps the number right.
  Its card and Brew setup say when you're running low (10 or fewer, in Settings → Brewing → Gear care).
- **Set a filter on past brews.** Pick the brewer, grind category and dates, see how many brews match, and undo it if it was wrong. Brews that already have a filter aren't changed.
- **See what a filter does to your brews.** Insights → Brewing has *Filters and brew time*: the usual time with each filter, for the same recipe, and how long the last pour took to run through when you used
  the timer. Setup charts the filters you brew with, *What you rate highest* and Taste can group by filter, and *What stands out* names a filter only when the recipe, grind and dose were alike.
- Brew setup says how long your own brews took with another filter than the recipe's, once you have three timed brews with each.
- **A filter can be the change to try.** When a brew stalls or drains slowly and a coarser grind didn't fix it, For next time can suggest one of your other filters, if it fits the brewer and ran faster in your own brews.
  Save to recipe keeps it. Brewlab never goes by a maker's speed claim and never changes the grind for a filter by itself.
- Dialing in and Brewing chart *Last pour to finish* against how cups turned out, and grind charts say when the cups used different filters.
- **The assistant and Recommend a brew know your filters.** Ask which paper runs faster in your own brews, have it log a brew with a filter, or draft a filter to add. Recommend a brew only suggests one of yours that fits the brewer.
- Prometheus metrics and the Grafana dashboard show brews and ratings by coffee filter, and how many are left. The demo's V60 brews use two papers.
- First-run setup has a Filters step when your brewers take filters from the library, and adding a brewer in Gear offers the filters that fit it.
- Gear editor: a brewer has *Filters it takes*, the shapes that go in it. Brewers from the library get theirs automatically.

### Currency

- **Your own currency.** Settings → Brewing → Units and defaults (and first-run setup) has a Currency for the household. Every price and cost
  is shown in it: the Stash, coffee pages, Insights, Discover and the assistant. Changing it doesn't convert prices you've already saved, and
  Brewlab asks first.
- A price in another currency is converted when a coffee is added from a link, a photo's lookup, the assistant, Discover or a Brewlab JSON file. The form shows
  the original price and the rate. Rates are the European Central Bank's daily ones, read only when a price needs converting. Without a rate the
  price is left for you to fill in.
- A price printed on a bag's photo is read too.
- Restoring a Brewlab export brings back the household's currency and what it shares. Before, a restored household went back to sharing gear, stash and water.
- Product links: a price written with a decimal comma ("24,50") is read right, and a price never takes the currency of another price on the page.
- Grafana: money panels show plain amounts instead of US dollars, and `brewlab_currency_info` names the currency.

### Pre-ground coffee and blade grinders

- **Pre-ground coffee.** A bag can be whole beans or pre-ground, with an optional grind size from extra fine to extra coarse. Brewing a pre-ground
  bag leaves out the grinder and grind setting, and warns when the size doesn't suit the brewer (fine coffee in a pour-over, say). The recipe
  keeps its own setting for other coffees. The brew records that it was pre-ground, and how coarsely.
- No bag from your Stash? Recipes, Brew setup, Save to Brew Log and Log a brew then have a Whole bean / Pre-ground switch of their own. A recipe can be saved for pre-ground coffee.
- For pre-ground coffee, the recipe picker lists recipes that suit its size first, What should I brew? leaves out the ones that don't, and For next time,
  Next cup and Recommend a brew don't suggest changing the grind. Filters, Insights, the assistant, links and photos of bags, Brewlab JSON
  and CoffeeJSON know about it too.
- **Blade grinders.** A new kind of grinder, for one without a dial. Recipes and brews on it have a *Grind size* and, if you time it, a *Grind time*
  in place of a grind setting. Brew setup shows how long you ran it last time. Moving a recipe to or from a blade grinder suggests the usual size or
  shows the other grinder's range; it never makes up a setting or a time.
- For a blade grinder, For next time says to grind a little longer or shorter, Dialing in and Insights chart the grind time, and the Grind guide lists the
  size to look for per brew method. First-run setup, filters, the assistant, Recommend a brew, Brewlab JSON and CoffeeJSON know about it too.
- A recipe card's grinder follows the recipe when you change its grinder in Edit, instead of staying on the old one until the page reloads.

### How much you drank

- **How much did you drink?** Saving a large brew asks for the amount you had, in ml or oz, so a whole pot doesn't all count as your caffeine. Leave it empty
  if you drank it all, or shared it evenly. When several people drank it, whoever made it can enter how much each had (*Split evenly* fills it in), and each can change
  their own in the brew's details. The coffee used and its cost don't change.
  It's asked from 600 g of water, and for any brew several people drank; Settings → Brewing → Daily caffeine limit changes that or turns it off.

### Look and feel, and everything else

- The grind setting has − and + buttons that move one click or mark of your grinder, and a number you type goes to the nearest one it has. For a
  grinder without clicks, switch on *Stepless* in its editor (already on for the ones in the library) and what you type is kept.
- *Dial notation* is gone. An Ode's settings between the numbers are now shown as what they are, 5⅓ and 5⅔, instead of 5.1 and 5.2. Your recipes and
  brews are converted when you update.
- Opening a recipe or a piece of gear closes the one that was open.
- Fixed: editing a favorite recipe no longer takes it out of your favorites.
- **Gear is in tabs: Grinders, Brewers and Filters.** The page opens on the tab you used last, and + adds the kind you're looking at. Its library lists only that kind, and the editor no longer asks whether it's a grinder or a brewer. With gear care on, a dot marks the tab with something due.
- After saving a brew started from a Stash card, you're back on the Stash instead of on *Choose a recipe*.
- First-run setup: the main button's text is readable again.
- Messages like "Recipe saved" show one at a time, go when you move on, and no longer cover setup's Next button.
- *Rating & notes* starts with the stars; what you brewed is below them.
- A coffee's page has *Brew*, which picks a recipe and opens Brew setup, and *Next cup* always has *Brew it this way*.
- Settings: brew improvement suggestions moved from AI & Discover to Brewing → Brew suggestions, as they work without AI.
- The rating stars are one stop for a keyboard, and the arrow keys change them.
- A brew saved offline and sent again no longer undoes what someone who drank it entered meanwhile. Use coffee refuses amounts that round to 0 g.
- A shared pot no longer counts as one cup of yours on the coffee page, the Stash table and What should I brew?: cost per cup and cups left go by your share, as
  Insights' cost per cup does.
- Average daily caffeine starts at the first cup you logged, so a new person's isn't thinned out over days before they used Brewlab.
- Insights: with *Household* chosen, Overview shows the average daily caffeine per person.
- Gear cards are short: tap one for its details. Settings → Brewing is a list of pages, bag photos in the Stash are larger, and Dialing in has fewer boxes.
- On/off settings are switches everywhere, and what's selected stands out more in the light theme.
- × buttons, Remove links (red), pickers, card titles and card buttons look the same everywhere, and gear is *deleted* like everything else you save.
- Brew setup, Save to Brew Log, Log a brew, Edit brew and the recipe editor ask for the same things in the same order, under the same names: coffee and water recipe,
  grinder and grind, amounts, temperature and time, then the drink.
- The brew timer has one Back button. It goes to Brew setup, and asks first once the timer runs.
- A bag's ⋯ menu is in three parts, the + on Water also has *Make your own…*, and Insights → Coffee says once when a period has no coffee.
- Tables in Insights keep their headings whole on a phone and scroll sideways.
- A brew's page shows its scale answers once, without the radar chart of the same answers.
- Gear and water editors ask before closing with unsaved changes, and Back from one opened from the library no longer leaves the page.
- The brew page doesn't draw a freshness bar for a coffee without a roast date.
- Easier to tap: small links, ⓘ buttons and small switches have a larger touch area. Settings rows keep their control on the right, and the
  caffeine limit saves itself like the other numbers.
- Discover says *Add to Stash*, the Grind guide writes a range as "20–35 clicks", and a saved message makes way for a form's error.
- Costs have a price tag icon instead of a dollar sign. The log writes a grind as "Ode Gen 2 at 5".
- **A lighter, more even look.** Pickers and search boxes have fully rounded ends, cards share the same spacing, and icons are drawn in one style. Stash cards are shorter: the status sits
  beside the name, with the roaster, origin, process and roast on one line.
- **Usage history** in a bag's ⋯ menu lists the coffee you took with *Use coffee*. Change an amount or its date, or remove an entry, and what's left in the
  bag follows. Corrections of what's left are listed too from now on, and
  so is what others in the household took. Grams from before dates were kept show as one line, so it adds up to the coffee page's number.
- The coffee page's Freshness card is down to the bar and two short lines. The peak window, how long an open bag has left and your best cup are behind its ⓘ.
- The tabs in Insights, Settings and Discover stay on one row and scroll sideways in a narrow browser window too, instead of wrapping. The mouse wheel scrolls them.
- Back goes where it says: a brew opened from an Insights list returns to that list, the browser's Back steps through first-run setup, and Forward no longer lands on an empty page.
- A recipe you're editing survives a page reload (a phone folding), a finished brew asks before it's discarded, and the same brew open in two windows can't replace what the first one saved.
- With sign-in on, an open app picks up changes to what the household shares, at once when sharing is switched off.
- Brewing a logged cup again fits its pours to the water that was logged.
- The bag form starts with the coffee; filling it in from a photo or link is one line that opens. The Brew Log's filters start with the date. The water library is a list like the gear library.
- *View brew* on the "Brew saved" message opens the brew you just saved.
- Back from Settings goes to More, not through the tabs you looked at.
- An open recipe shows its numbers once, with the grind for the grinder you picked. Long names show whole in the editors.
- Switching grinder in Edit brew, Log a brew or the grind converter converts the setting or clears it, instead of keeping the other grinder's number. Steps like 1/8 show exactly.
- Grinder editor: the dial's step and limits come before the grind ranges.
- Sharing and opening CoffeeJSON take less reading, *Reset preferences* is at the bottom of Your taste, and the grind converter offers to add a grinder when you have none.
- Insights: bars with a share are drawn against the whole, the caffeine limit's label is off the bars, and Compare two pairs its pickers.
- Empty stars and scale stops are easier to see, long recipe names wrap, and an empty Stash or Brew Log says how to start.
- An empty bag has a *Mark finished* button, and finishing one is a single button: saying how it was is optional. On a coffee's page, Edit is in the ⋯ menu, as on the Stash cards.
- For an Aiden, the basket is right under the brewer in the recipe editor, Brew setup and Log a brew.
- Insights shows one place to start until you've logged a brew.
- The ratio's ⓘ explanation opens across the full width under the coffee and water boxes instead of pushing them away. In every form, an ⓘ explanation opens under its row, so the value stays beside its label. On/Off switches line up with their labels.
- Copy buttons work over plain http on your network (browsers only offer the clipboard there to https pages): the brew.link and settings copies, Status → Copy, API tokens and Suggest to the library.
- With a screen reader, the brew timer says when you reach the target time and when you're past it, instead of every second after it.
- After the page reloaded with a dialog open (a phone folding, say), the browser's Back did nothing the first time. It now goes back at once.
- Gear editor: a brewer's sizes and baskets, and a grinder's versions, each have their own box, with × to remove and a button to add another, instead of one box with commas. A Fellow Aiden says it brews by itself with its own screen.
- Insights → Setup: *Drinks* counts filter coffee, cold brew, moka and Turkish coffee next to the espresso drinks, once you've made two kinds. An espresso with no drink set counts as an Espresso, here and in the filters.
- Discover → Your taste: on a wide screen, Preferred, Rather avoid and Do not include are rows, so a long list of tags takes far less room.
- Insights: long names in a donut's list wrap instead of being cut off.
- Donuts sit in the middle of their cards, and Gear and Recipes cards side by side are the same height.

## 0.25.1

- CoffeeJSON: a step that stirs, waits or presses while the water goes to a target is named for what it is ("Stir", with its target)
  instead of as a pour.
- CoffeeJSON: changing a recipe's dose or other numbers keeps the publisher's translations when you share it, and changing some wording
  drops only the translations of that wording. Before, any change to the steps, name or notes dropped them all.

## 0.25.0

- **CoffeeJSON 1.4.** Brewlab reads and writes the format's new version. A file with a damaged entry opens without it (and says so)
  instead of being refused. A coffee marked as single origin that lists several places opens as one coffee instead of a blend. A brew
  time given as a window (2:30–3:00) is kept in the notes, and its end is the target time unless the recipe also gives one time. Water in
  millilitres counts as 1 g per mL (225 mL is 225 g; it was weighed at the recipe's temperature before), an amount of 0 reads as
  missing, and a grind setting written as a bare number is read instead of dropped.
- **A grinder's version counts.** A CoffeeJSON recipe for a Fellow Ode Gen 2 no longer fills in its setting on a Gen 1, whose dial is
  different: it's converted. When only the recipe or only your grinder names a version, the setting is used with a note to check it.
  Grinders have a *Version* field in the gear editor, filled in for library grinders that need it, and the assistant can fill it in. The library's Ode
  Gen 2 is recognized in CoffeeJSON recipes and shared by its id. Importing Brewlab JSON doesn't take a grinder of another version for yours.
- Sharing a CoffeeJSON recipe or coffee you changed keeps more of the original: a recipe in millilitres stays in millilitres when you
  scale it, the author's own paragraphs stay when you edit the notes, and a coffee's varieties stay when you change its origin.
- Opening CoffeeJSON: what was left out is said at the top, also when a single recipe opens straight away. With a keyboard or a screen reader,
  focus goes to the list, and each button names its coffee or recipe.

## 0.24.0

- **Show all in Insights.** A chart that folds its smaller groups into "Other" has a *Show all* button that lists every one,
  such as every roaster you've had. Bars, donuts and tables all follow it; a donut has 24 colours
  before they repeat. It's also on *What you rate highest*.
- Insights: the same amount always shows the same share in a donut, a very small group shows as "<1%" with its slice widened a little, and
  coffee shared by a household can no longer add up to 101% of its grams.
- With a keyboard or a screen reader, each group in a donut is one stop (its row in the list) instead of two.

## 0.23.0

- Brews saved without a connection are kept on your device and sent when Brewlab answers again. The Brew Log lists what's waiting, with *Try now* and *Discard*; a brew the server won't take (its bag was deleted meanwhile, say) says why and can be saved without what's gone. On a shared browser, a waiting brew is only ever saved for the person who made it. The app has to be open already: starting it still needs a connection, and so do photos.
- *What should I brew?* on the Stash suggests a bag and one of your recipes for it, from freshness, what's left and your ratings, and says when your coffee is running low at your pace. Turn it off, or change when a bag or the stash counts as low, in Settings → Brewing.
- *Gear care*, off by default: maintenance reminders by grams ground, brews made or days, whichever comes first. Settings → Brewing turns it on and has one interval for all your grinders and one for all your brewing machines (espresso machines and drip coffee makers, not drippers). In the gear editor, one piece can have its own interval or none, and more reminders on top: a backflush, a descale, a deep clean or anything you name, each with its own interval and log. The Gear tab shows where each stands and gets a dot when something is due, and each reminder has its own *Done* (with *Undo*) that starts its count again; *Care log* has earlier dates and past entries. The starting numbers are catalog data (`catalog/gear-care.json`) and rules of thumb: your gear's manual comes first.
- Settings → *Notifications*: gear care reminders by push and by email. Push is turned on per device (on an iPhone, from the Home Screen app over HTTPS) and arrives while Brewlab is closed; email needs your mail server and an address on your account. You're told once each time something comes due: right after the brew that gets a task to its brews or grams (or at the daily check, if you prefer), and at the daily check, from the hour you choose, for what counts days. Both are off by default, each has *Send a test*, and signing out turns push off for that device. Push goes through the browser maker's push service, encrypted for your device.
- With sign-in off, the mail server can now be set up too, in Settings → Notifications.
- Saving a brew again after the reply got lost no longer adds it twice, also after a restore, and changes made in between are kept.
- A finished brew you haven't saved yet is kept until you save or discard it (it was dropped three hours after it started), and is dated when you finished it.
- A broken link into the app opens a page instead of a blank screen, and a page that fails says so with a way out.
- Faster: pages and data are sent compressed, app files are cached for good, a long Brew Log draws as you scroll, and looking up what's left of each bag no longer reads the whole log.
- Updated the HTML parser used by the link importer (security advisories in its dependencies), and a malformed photo address is "not found" instead of a server error.

## 0.22.0

- Brew Log → *Photos*: every photo on your brews as a grid by month, newest first, each dated (and rated). The log's search and filters apply. Tap one to see it large and step through newer and older photos (arrows or a swipe); *Open brew* goes to the brew. Good for following latte art over time. The large view stays open when an iPhone Duo folds or the phone rotates, and in landscape the photo sits beside its caption.
- Milk drinks: espresso and moka brews and recipes can say what they were made into (espresso, ristretto, lungo, americano, macchiato, cortado, flat white, cappuccino, latte, mocha, iced latte or your own) and the milk (grams and type). Brew setup and the log start from the recipe's drink, Re-brew keeps it, the log card and brew page show it, and the Log and Insights can filter by drink and milk. For next time keeps judging the shot, and the assistant sees and drafts drinks. CoffeeJSON shares the milk as a `milk` addition (a drink without milk as a `Drink: …` paragraph of the notes) and reads both back, your own drink and milk words included; changing the milk of a recipe that came from CoffeeJSON keeps the sender's other additions and milk details. A drink left over after switching to a method that isn't espresso or moka says saving clears it, and the assistant's one-tap Apply leaves such a change to the editor. 0 g of milk counts as no amount. Picking a drink that takes no milk (an espresso) clears the milk; picking a milk drink again brings it back. Recipes can be searched and filtered by drink, Insights → Setup counts drinks and milks, the timer shows the drink, Recommend a brew can suggest one, the assistant can search by drink, and the Grafana dashboard has a Milk drinks row. The drink and milk lists are catalog data (`catalog/brew-vocab.json`); seed files can carry them.
- Insights' *Gear* tab is now *Setup*, its section *What you brew with*: besides brewers and grinders it ranks recipes, grind categories, waters, drinks and milks. Old links to the Gear tab open Setup.
- The online demo and README screenshots have espresso drinks and a few cup photos (drawn, fictional).
- Insights → Overview's *Avg daily caffeine* card also shows today's estimate against your daily limit (or the selected person's).
- Caffeine estimates use measured values for low-caffeine coffees: *Eugenioides* (5.1 mg/g) and the Laurina / Bourbon Pointu variety (7 mg/g, about half of Arabica), from a bag's or blend component's species and variety. The caffeine ⓘ lists them.

## 0.21.0

- Grind moves for dose, roast and trials are a percentage of the distance from where the burrs touch. Library grinders whose dial counts from closed burrs have it filled in (installed copies too, keeping your ranges); set *Burrs touch at* in the gear editor for others. Until then 0 is assumed and Brew setup and Settings say so. Settings and Brew setup show moves in the grinder's units, and percentages can be negative.
- *Save to recipe* after a better trial changes only what was tested (grind by the trial's step, temperature, the tested ratio at the recipe's amounts, a technique into the notes) and lists each change. *Save as a new recipe* keeps the whole setup as brewed.
- A trial that rated the same or lower offers *Go back next time*: Brew setup then offers the earlier settings.
- After saving a brew, see about how much caffeine you've had that day against your limit.
- The coffee page shows *Notes you found*: the roaster's notes averaged over the cups where you scored them.
- Optionally keep a copy of photos with the backups (Settings → Data → Backups), updated with only what changed.
- When Brew setup's trial is for another coffee, it says which and offers to switch to it.
- Decaffeination methods are no longer listed as processes; caffeine estimate numbers are catalog data with sources.
- *Save to recipe* is applied by the server in one step and only once: a retry or a second device can't apply it twice, and if the recipe changed since the card was shown it asks you to check again. A better trial without a recipe of yours offers *Save as a new recipe…*, opening the recipe editor with the brewed setup.
- A trial counts only if the setting really moved from the earlier brew in the suggested direction; pending trials are rechecked against the brew and the grinder's current dial (step and notation). AI grind suggestions are capped from burr contact and the prompt gives the dial's direction, step, safe limits and contact point.
- The assistant sees a brew's roaster-note scores and a grinder's burr contact point (and says when 0 is assumed). Prometheus has the combined roaster-note score and answers per stop (no note names in labels); the Grafana dashboard shows them.
- Security: paths written in capitals (for example `/API/…`, `/UPLOADS/…`) were served without sign-in while sign-in was on, and could bypass the online demo's blocked list. They are now treated like their lower-case form. Update if sign-in is on and the instance is reachable by others.
- Photo copy with the backups keeps photos that the database or any kept snapshot still uses, includes profile pictures, and removes nothing if a snapshot can't be read. The setting belongs to the install (not in JSON exports).
- Fixes: a custom grinder with only its dial (limits, step, burr contact) and no method ranges keeps it; an older client's edit keeps the grinder's burr contact; a JSON restore brings gear up to the library like a restart; brews from a bag without tasting notes don't offer notes added to the bag later; a blend component with a 0% share doesn't count for caffeine, and a bag name like "Half Caff" applies only to components without their own decaf status; *Notes you found* shows each average and breaks ties by brew; Brew setup's calibrate note shows even when a dose or roast move rounds to nothing; trial previews show oz when that's your unit; the caffeine limit no longer shows the previous person's while switching.
- Fixes: For next time uses your own rating threshold everywhere; the assistant sees only suggestions you can see; a confirmed technique trial is remembered; roaster-note scales use the same end words everywhere.

- Keep past caffeine estimates after deleting a bag. Bag photo, product page and online imports read decaffeination separately, and the Stash and Brew setup identify decaf coffees.
- Preview and undo a trial in Brew setup. Pending grind trials respect the grinder’s current settings. Revisit rated trials under Dialing in → Compare on the coffee page.
- Include bag and brew photos when exporting to a new installation. Show a fallback for photos that are unavailable.
- Fill the last Insights chart row at every width and preserve list semantics for saved tasting scales.

- Set decaffeination separately from the original coffee process on bags, Discover suggestions and blend components. Imports and assistant drafts carry both fields into the Stash. Caffeine estimates use the explicit setting when available.
- Show estimated caffeine on each brew’s details. The Overview chart and average sparkline follow Day, Week and Month. Shared brews split evenly. Caffeine estimates are also available to the assistant and in Prometheus and Grafana.
- Caffeine info buttons in the Brew Log, Insights and Brewing settings explain the dose, bean, blend and extraction assumptions and how shares and daily limits work.
- Saved brew scales and roaster-note scores show a title above centered, connected dots with an endpoint label on each side. Insights names aroma **Aroma intensity** in its chart controls and headings.
- In mobile Safari, the bottom tabs follow the visible browser height and use the layout height when unfolding leaves stale dimensions or changes the page scale.
- Rate aroma intensity from faint to pronounced in the Brew Log and explore it in Insights.
- Brew details show an eight-axis flavour radar including aroma. The radar sits to the left of the scales on wide screens.
- Insights uses scale names in table headings and menus, and puts the endpoint labels beneath the numbered stops.
- Rate how clearly you tasted each of the roaster’s notes on a brew. Insights uses one combined scale across coffees for Taste charts and as an outcome on Coffee and Brewing.
- Add and remove photos on Brew Log entries, including after a timed brew. Brew photos follow household access to the brew.
- For next time sizes trials from the brew and its history. Poorly rated filter brews get a measurable first adjustment, with smaller moves for fine-tuning. It can test ratio for a weak, bitter cup or give a pour-count or agitation trial when the brew points to technique.
- Dose and roast adjustments use a percentage of the starting grind setting. Set it per grinder and brew method, or use the automatic percentages.
- For next time suggests one change at a time. AI chooses the grind movement for each brew, within grinder and trial limits, and Brewlab can split the difference when comparable brews land on opposite sides of the target.
- Re-brew keeps the logged grind and pours. Follow-up checks for changes in coffee, gear, brew settings and pours before crediting a better rating. Rate a trial later in Brew Details or confirm a technique when logging it.
- Hide the empty grinder conversion warning on recipes without a grinder.
- Keep automatic 1Zpresso K-Ultra suggestions above the grinder’s closed-burr calibration point.

## 0.20.1

- Household Insights counts each brew once and averages ratings and scale answers from the people who drank it. Household brew details are read-only and still show each drinker's rating.
- Insights separates the coffee a person drank, the full doses they brewed, and spending on bags in the visible stash. Coffee-used drill-downs show the grams attributed to each brew.
- Overview cards keep the headline values, trends, and period comparisons. Rating trends leave gaps in periods with no rated cups.

## 0.20.0

A new look across the app: every screen uses the same cards, with less text.

- **Cards everywhere.** A brew's and a coffee's page open with a header card and the key numbers as metric cards (icon, label, number). Lists (Stash, recipes, Brew Log, gear, water) use plain cards; the card at the top of a page and number cards have a soft gradient. Section headings are quieter, and your accent colour now marks what's selected: tabs, segmented choices, switches, checkboxes and the favourite star (star ratings stay gold).
- **Tabs fit the screen.** The tabs, in order, are Recipes, Stash, Brew Log, Gear, Water, Insights, Discover, Guide, Ratio Calculator and Settings. Ratio Calculator and Settings are tabs of their own now. Any tab that doesn't fit moves into More. A tab in More, including Discover and its subtabs, highlights More and has a Back button. Opening the keyboard leaves the tab order in place.
- **Stash cards are calmer.** Each card shows the coffee, one line of origin, process and roast, a freshness bar with one label, a bar of what's left and one row of tasting notes. **Brew** asks which recipe (the ones linked to that coffee first, then the ones you use with it most) and opens Brew setup with it. Mark finished and Use coffee are in the card's ⋯ menu; a finished or frozen bag leads with Back to stash or Thaw…. Purchase details, notes and the rest are on the coffee page.
- **Freshness bars in colour:** resting goes from amber to green, the peak window is green, and past the peak fades to red.
- **The coffee page** starts with freshness and what's left, then Dialing in, the numbers, brews and recipes, with the details last. Tap the bag photo for a large view.
- **Recipes** show their numbers as small chips (dose → water, ratio, grind, temperature, target time) and when you last brewed each one, with its average rating.
- **Brew Log** entries keep Re-brew (and Rate) as buttons; Edit is in each entry's ⋯ menu.
- **Dialing in:** Next cup is the featured card; Best so far shows the rating large and its grind, temperature, ratio, dose, brew time and days off roast as cards.
- **Insights.** Brews made, Coffee used and Average rating lead the Overview, each with a small trend line. Rows of number cards line up. Taste's findings are short lines ("Top cups lean clean: 4.5 vs 3.6"), with the sample counts and rules under ⓘ. Brewing shows grind first, then temperature, ratio, dose and brew time. Days off roast and elevation move to the Coffee tab, where they can be plotted against scale answers even for cups without a star rating. Donut comes first in the Donut / Bars switch.
- **Discover → Taste:** what you rate highly or low is a row of chips (Citrus 4.5★, Ethiopia 4.4★).
- The brew timer has a larger clock and a progress bar for the current step. After brewing, the brew page shows the recorded start and pour for each step and highlights changes from the plan.
- Gear and water cards keep their buttons along the bottom. Water cards list the amount of each additive separately, and the water editor puts background information about distilled water under ⓘ.
- Brew setup opened from a Stash card's recipe picker comes back to the picker (with its search) after a reload, such as folding an iPhone Duo.
- Printing a brew's page prints its step instructions in full, without buttons.
- An older brew with its finish time only in the timer's record shows that time again.
- Insights: the change in average rating no longer shows a long tail of decimals (−0.3★, not −0.30000000000000004★).

## 0.19.0

- **Insights counts brews you made apart from cups you drank.** A brew someone else made for you (you're ticked under *Who drank this?*) counts toward your coffee used, cost, ratings, Your coffee, What you rate highest and the Taste and Brewing tabs, but not toward your Brews per day, When you brew, brew ratios or the Gear and recipes charts. The household view still counts each brew once, and the assistant's brew stats count the same way.
- **Tap a chart to see what's in it.** Every bar, donut slice, legend row, column and cell in Insights opens the list behind it: tap *Ethiopia* in Your coffee for every Ethiopian brew (or bag, when the chart counts bags), a day's column for that day's brews, *Other* for everything folded into it. A brew in the list opens it; a bag opens its coffee page. Works with the keyboard too (Enter or Space). Coffee used and spending also show daily, weekly or monthly columns.
- Origins, roasters and other typed values group regardless of capitals and spaces ("ETHIOPIA" and "Ethiopia" are one), shown in the spelling you use most, in Insights and in the Stash and Brew Log filters.

## 0.18.0

- CoffeeJSON fixes the camera startup and cleanup path, opens the brew log directly when requested and reports recipes beyond its 50-recipe share limit. Re-sharing keeps the source prep steps and blend metadata, and carries edits to the rest window.
- Discover checks exclusions against both the blend and its components.
- CoffeeJSON links and files share the same validated document. If a valid share can't be made, Brewlab explains why.
- CoffeeJSON re-shares keep durations and harvest details with their original steps and blend components.
- Discover keeps valid blend details from research, reports what it leaves out, and includes queued blends in research.
- Bag and Discover forms reject invalid elevation ranges. Demo and other board seeds keep blend components.
- Pasting into a time field replaces the whole selected time.
- CoffeeJSON imports use the server's date when the device supplies an invalid day.
- **Species and blends.** A bag can say its species (Arabica, Robusta (Canephora), Liberica, Excelsa, Eugenioides, Stenophylla or your own). A blend lists its components, each with its own origin, process, species, variety, producer, elevation and, if the roaster says, its share (60% Brazil, 40% Colombia): *Make it a blend* in the bag editor. Shares are optional; when every component has one they must add up to 100%. The Stash card and the coffee page show the components, the Stash and Brew Log can filter by species and by blend or single origin, and Insights has Species and Blends charts. Filters and Insights count a blend under each of its origins, processes, varieties and species (once each; shares don't weight ratings). The assistant knows about both and can fill them in.
- Variety suggests as you type: the varieties already in your Stash first (in your spelling), then a list of common ones (Gesha, SL28, Castillo, Conilon, …) that also knows other spellings (typing Geisha finds Gesha). Anything typed is kept as typed.
- Fields you fill in again and again suggest what you've used before as you type: the roaster, coffee name and producer (Edit bag, Discover's Add a coffee and Tried), and a grinder or brewer's brand and burrs (the gear editor, with the gear library's too). Only from what you can see in a household; anything typed is kept as typed.
- The bag editor groups the coffee itself in one card (origin, process, species, variety, producer, elevation); in a blend that card becomes the component cards, with a line above them saying what the bag as a whole is (Origin: Brazil, Ethiopia · Process: …).
- **Elevation is a number** (a low and an optional high, e.g. 1,800–2,000), in metres or feet (Settings → Brewing → Units and defaults, each person their own). Elevations already typed are read once (a number without a unit is metres); anything that can't be read is moved into the bag's notes. Insights' Brewing tab charts elevation against your ratings and scales (a blend counts once per component), and the stash table has an Elevation column; the Stash can sort by it. The Stash and Brew Log filters, Taste's group-by, Your coffee and What you rate highest group elevations in bands (250 m, or 1,000 ft, by default; change it under Units and defaults).
- Discover's Add candidate has the bag editor's coffee fields: roaster and coffee suggest what you've used before, species, variety (with suggestions), producer and elevation, and tasting notes as tags. These go to the board pick and into the Stash when you add it, and AI research fills them when the roaster's page says.
- Errors in a form (Edit bag, the recipe editor, Log a brew and the other dialogs) now float as a card just above the Save and Cancel buttons, so they can't be out of sight at the end of a long scrolled form. The card goes after a few seconds (tap it to close it sooner) and comes back if you try to save again.
- Insights' Coffee tab: Your coffee has a Varieties card next to Species (a blend counts under each component's variety, "Bourbon, Typica" under both), so its cards pair up evenly; an odd card out would take the full width, like the Gear tab's.
- Fixed: days off roast and days open counted a daylight-saving change as an hour, so in the last hour of the evening (or the first of the morning) a bag could read a day older or younger than it was.
- GitHub's image builds sign in to Docker Hub when the repository has the secrets, so they aren't stopped by Docker Hub's limit on anonymous pulls.
- **CoffeeJSON** (an open format for coffees and recipes that roasters and other coffee apps use): open a link, a QR code (scanned live with your camera, or from a photo; the camera needs https) or a `.json`/`.coffeejson` file from the + menu on Recipes or the Stash → *Import from CoffeeJSON…*, next to *Import from Brewlab JSON…*.
  - **Recipes** open in the recipe editor, unsaved, with your brewer and your grinder's setting when Brewlab can tell: the same grinder, or Brewlab's conversion from the recipe's grinder, labelled as such. A grind given only as a size is left for you to set, and anything Brewlab worked out or couldn't carry over is listed.
  - **Coffees** go to the Stash through the bag editor (origin, process, roast, rest window, the roaster's tasting notes and description), and the roaster's recipes open linked to that bag, their pick marked.
  - A document's own translations are shown in your language.
- *Share as CoffeeJSON…* in a recipe's or a bag's ⋯ menu, as a link (it rides inside it) or a file. A bag shares the coffee only, never your bag size, price, dates, ratings or notes, and can include its recipes. Something you opened from CoffeeJSON goes on as it came, with only your changes replaced.
- CoffeeJSON coffees carry their variety, species, producer and elevation both ways, and a blend's components with their shares (species travel as varietals, since the format has no species field).
- CoffeeJSON's finish time is a recipe's target time, both when opening a recipe and when sharing one.
- Gear: a *CoffeeJSON id* field links a model to CoffeeJSON's gear list; library gear comes with it filled in where the list has the same model.
- Old elevation text is only turned into numbers when it reads as one plainly (a number, or a range, with one unit). Anything else, such as "up to 1,900 m" or "high on the ridge", is kept in the bag's notes instead of guessed, and "around 1,600 m" keeps its wording there too. A range whose top is below its bottom is refused. Search finds a bag by its elevation in either unit, and the 0 band sorts first.
- Sharing CoffeeJSON: an edited coffee or recipe changes only what you edited, so the roaster's lot, region, harvest, durations and anything Brewlab doesn't know stay as they came, and an old variety or process can't come back from inside. A bag shares its recipes and its tasting notes as the roaster's only when you tick them (notes are ticked for you when they came from the roaster's own CoffeeJSON); the dialog lists the recipes and has *See what's in it*. A share that would be too big leaves recipes out and says so. A 0 g step, a producer with no country, and an origin CoffeeJSON can't name now go out as valid CoffeeJSON. Opening one: a V60 recipe picks your V60 in the size it names, a roast date must be a real day not after your own today, and a coffee you just added from the same document links its recipes to that bag.
- Insights: when groups overlap, donut slices show each group's share of category counts (or grams counted in each group). Select a slice or switch to Table to see the share of brews, bags or coffee used. Cost per cup counts a bag priced 0, and the cost table and totals no longer drop small amounts to rounding. The target margin is whole seconds (3:15 ± 20 s, as Settings says).
- The assistant's Brew setup lookup includes the target time, a bag's elevation is in your unit, and a change to a blend lists each component's changes. Metrics and the Grafana dashboard have elevation bands, species and blends; Brewlab JSON files carry gear's CoffeeJSON id.
- Fixed: a frozen bag's days off roast and days open could be a day apart across a clock change; both count calendar days where you are, minus the real time in the freezer. Escape in a suggestion list closes the list, not the dialog. The elevation band setting says when it's out of range (10–10,000) instead of saving it.
- Discover candidates can be blends: *Make it a blend* in Add candidate gives the bag editor's component cards, and a blend's components (from the form or from AI research, when the roaster lists them) go to the board pick, which says the blend, and into the Stash when you add it. Shares that don't add up are refused in the form; from research they're left out rather than failing the refresh.
- Sharing CoffeeJSON: what goes out is checked against the format first, so a value the sender's file got wrong (a negative duration, a date that doesn't exist) is left out and listed under *Not included* instead of being passed on. Editing one step of a recipe, adding or removing a step, or changing one share of a blend now rewrites only that, keeping the sender's water windows, producer roles and altitudes in feet; edited tasting notes drop only their translations, not the name's. A bag's tasting notes are left out of a share unless you tick them, and the recipe list in the dialog matches the file. Opening CoffeeJSON without your device's date checks the roast date against the server's day.
- Elevation: a range written top first ("2000–1800 m") is kept in the notes rather than swapped, clearing only the bottom of a range asks for it instead of saving the top as the elevation, and a CoffeeJSON altitude Brewlab can't take (above 5,000 m, or upside down) is kept in the notes with a warning. Fill from a roaster link keeps the page's elevation wording in the notes when it isn't a plain number (Discover says it in the result). The editor says when a range is upside down, right at the field.
- Time fields: a tap selects the time on phones too, so the first digit starts a new time wherever the caret landed.
- Fixed: adding a second bag of a coffee from a CoffeeJSON file linked its recipes to the first bag; an older app editing a bag with unreadable elevation text replaced your notes with it; elevation text in a blend restored from a hand-edited backup wasn't converted; Insights' folded Other counted a blend's brew once per origin.

## 0.17.0

- **Target time for recipes.** A recipe can say when the brew should finish (an espresso shot 0:30, a V60 3:15), in the editor under the temperature. Brew setup shows it (adjusted when the dose timing changes the step times), the timer says when you're on target and when you've gone past it, and the log compares the brew's time with it ("8 s short of 0:30"). Within 10% either side counts as on target (3 seconds on a 0:30 shot, 20 on a 3:15 pour-over), set in Settings → Brewing → Target time. A brew keeps the target it was brewed to, and For next time takes a brew that ran short or long as fast or slow flow. The library's espresso and Orea recipes carry the times their steps already state. The assistant and Recommend a brew can suggest one.
- The assistant no longer stops at three drafts: ask for ten recipes and you get ten (only the AI provider's own answer length limits it, and Brewlab says so when an answer is cut off).
- Step names and details wrap and grow with the text as you type (the recipe editor and Brew setup's step editor) instead of scrolling sideways on one line. A name stays one line of text: Enter adds no line break.
- **Made it for someone else?** In *Who drank this?* you can now untick yourself. The brew stays in your log as one you made (*Made for Sam*), without your rating, scales or tasting notes, and its coffee counts toward the people who drank it. Someone has to be ticked.
- **Insights: what your coffee costs.** Overview has *Cost per cup* (your cups, each priced by its bag: price ÷ bag size × the coffee you used, your share of a shared brew) and *Cost of your coffee per day* (or week or month), which also counts Use coffee. Coffee from a bag without a price or size is left out and the card says how much.
- Insights: the Coffee and Gear tabs can show their charts as bars or donuts (a switch per section, remembered on the device). Donut slices use eight colours chosen to stay distinguishable with colour blindness, with a legend naming each.
- Insights → Coffee: *Bags in your stash*, a table of your open and unopened bags. Pick the columns (roaster, origin, process, freshness, days off roast, what's left, price, cost per cup, cups left, brews, last brewed, your rating and more); tap a heading to sort, or its funnel to filter (values for text, at least / at most for numbers, from / to for dates; remembered on the device).
- *Bags in your stash* can include archived bags (*Archived*, remembered on the device), and its Freshness column is the same bar as the Stash's cards.
- Time fields (target time, total time, step start times, *Steps as brewed*) show minutes and seconds and fill in as you type digits on the number pad, like a microwave: 3, 1, 5 makes 3:15 (no colon needed). 90 becomes 1:30.
- A brew's page has *Who drank it* whenever your household has others: everyone who drank it with their rating, you included (or "Just you").
- Insights Overview: eight half-width cards in pairs (brews and when you brew; coffee used and spend; cost and average rating per day; ratings and ratios).
- Insights Overview: *Day / Week / Month* moved from the Brews per day card to the top, next to the period, since it changes every per-day/week/month chart. *Household spent on bags* is now *Household spend*, on one line.
- *Who drank this?*: the title sits inside its card in Safari too.
- Edit brew and Save to Brew Log: each step under *Steps as brewed* has room above its name, with the plan beside it, and a step without grams shows its start as a plain row.

## 0.16.4

- Coffee page: a bag on the last day of its peak window says *Peak window*, not *Past peak* (the badge now counts whole days, like "Day N of aging").
- *Widen the window from your ratings* is off by default, and a widened window now ends on the day of the well-rated cup (the day the page names) instead of the day after. Turn it on in Settings → Brewing → Open bags and your ratings; a setting you saved is kept.
- Coffee page: the freshness bar's *Peak* label no longer runs into *Roast* or *Past* when the window is short or the screen narrow; with no room between them it gets a line of its own.
- Settings → Account → API tokens: *Make a token* lines up with the boxes beside it instead of floating between their labels and the boxes.

## 0.16.3

- Setup's pinned Next / Skip (and the recipe library's Add) sit right on the bottom edge on phones; a strip of the list showed below them.

## 0.16.2

- **Recipes from the library, any time.** Recipes' + has *From the recipe library…*: the library's recipes for your brewers, with the grind already in your grinder's units; tick the ones you want.
- **Adding a brewer offers its recipes.** After you add a brewer (from the gear library or your own), Brewlab lists the library's recipes for it, ticked; add them or say Not now. A second brewer of the same kind gets its own.
- Setup's Next and Skip buttons stay at the bottom of the screen instead of after the whole list.
- Phones: the tab bar stays behind the on-screen keyboard instead of riding up above it.
- With a mouse, rows of chips and tabs (the gear library's kinds, Settings and Insights tabs) wrap onto more lines instead of hiding past the edge.

## 0.16.1

- ⋯ menus stay on screen: a menu whose button is near the left edge (an opened recipe's) no longer runs off it.
- An open ⋯ menu is above everything else: other cards' ⋯ buttons no longer show through it (the Stash).

## 0.16.0

- **Record an over- or under-pour.** While the brew timer runs, − and + either side of a step's weight change what you actually poured (1 g a tap by default, Settings → Brewing → Adjusting a pour; hold to repeat). Later steps keep their targets, the log gets the water you really used, and the brew's page shows each step's planned and poured grams.
- **Edit the pours in Brew setup.** Each step has an edit button and an ×, with Add step at the end: change a pour's grams, time, name or detail for this brew without touching the recipe. Edited pours still scale with the water, the last pour is the water, and *Use the recipe's steps* puts them back.
- **Steps as brewed.** Save to Brew Log and Edit brew list each step's start time and grams poured (from the timer, or the recipe's steps when you log without it), so you can record an over- or under-pour; the last pour and the water move together. The brew page shows planned vs as brewed, the Brew Log card notes what went differently, Compare has a Steps row, and For next time and the assistant see each step.
- **Brewing survives a reload.** Safari on an iPhone Duo reloads the page when you fold or unfold it, which closed what you were doing. Brew setup, the timer before you start it, Save to Brew Log (rating, notes, scales) and the Brew Log's Rating & notes and Log a brew / Edit brew now reopen as you left them.
- **Lock coffee, water or the ratio.** The ratio card (Brew setup, the recipe editor, Log a brew, the ratio calculator) has a lock in each box. The ratio is locked to start with, which works as before (and the quick ratios still change it); lock the coffee or the water instead and it stays put while the other two move each other.
- **Insights in five tabs:** Overview, Coffee, Gear, Taste and Brewing. The period carries across tabs, and Back leaves Insights instead of stepping through them.
- **Taste and Brewing tabs.** They share their own filters (coffee, roaster, origin, process, roast, variety, recipe, brewer, grinder, method, water) and one switch: count each cup, or each coffee once.
  - *What stands out*: a few plain sentences about what goes with your better cups and settings. A difference is listed only when it's at least half a stop, from 10+ cups and 3+ coffees on each side, and the same whichever way you count. No AI involved.
  - Your taste profile: 4.5★+ cups against the rest (or top against bottom quarter, or against all cups), with the difference on every scale (replaces "Where your 4★+ cups landed").
  - What makes a great cup: your average rating at each stop of each scale, with your overall average as a dashed line.
  - How your answers spread over each scale's five stops; a stop no cup landed on keeps its slot.
  - Scales by group (or each group against all cups) and one scale across groups; tap a heading to jump from one to the other.
  - Two groups compared, where your cups land on two scales, and scales over time with how many answers each period has.
  - Brewing: each setting against the rating or a scale (temperature, ratio, dose, brew time, days off roast, then grind for one grinder at a time), optionally against each coffee's own average.
  - Correlations between scales (right under Scales by group) and between settings and outcomes (on Brewing), shown from 25 cups, in your accent and its opposite colour.
  Tap any mark for the cups behind it, and a cup for its brew. Unanswered scales are left out and counted.
- **Coffees are counted the same way everywhere:** a bag, else the coffee's name. Brews with neither aren't counted as coffees.
- **Printing** Insights (or any page) now prints the whole page in the light colours.

## 0.15.0

- **A page for each coffee.** Tap a bag in the Stash or Archive to open it. The page has:
  - its details, with a verdict from your ratings;
  - a **freshness bar** from roast through its rest and peak window, with today marked;
  - how long the bag has been open (frozen time left out), against a rule of thumb for finishing an open bag;
  - your best cup;
  - stats, a ratings-by-age chart and ratings by recipe;
  - its brews and recipes;
  - a timeline of everything that happened to it (roasted, bought, opened, frozen, thawed, brews, coffee used, finished).

  Log brew there starts with that bag picked.
- **Dialing in** on a coffee's page: the average, best and latest rating in large figures, then five tabs (the last one used is remembered on the device):
  - **Best:** a **Next cup** card, then the best cup so far (the latest of the best, and how many cups were made that way) with its grind, water temperature, ratio, dose, days off roast and recipe, a *Brew it this way* button, and the latest change. Next cup weighs the cups made with the same gear as your latest (brewer and grinder) and says one of four things:
    - *Brew it the same way:* your latest cup is rated well and as high as any like it.
    - *Same settings as your best:* the latest cup used exactly the settings of a better one, so it says the settings probably weren't the difference (naming brew time or days off roast if those differed) and to brew it the same way again before changing anything, with one change to try if it comes out the same way again. *Go back to your best:* an earlier cup like it was rated higher; a small table lists each setting to change (your latest → the best), everything else the same.
    - *Keep dialing in:* one change from For next time's rules (with its numbers, e.g. grind 22 → 21 clicks), with everything else kept as your latest cup so you can tell what it did.

    It says how many cups back it up (one cup: "brew it again to be sure"), and warns when your latest cup changed several things at once.
  - **Settings:** a chart for each number setting: grind (one chart per grinder, in its own units, never mixed), water temperature, ratio, dose, days off roast (peak window shaded) and brew time. Each dot is a cup, coloured by its rating from red (1★) to green (5★), even when the chart shows a scale (a cup without stars is hollow), and tapping it opens the brew; a bar marks the average where 2 or more cups share a setting; the best setting is named once a setting has 2 cups. *Compare each setting with* switches every chart from the overall rating to one of the scales (Sour / Bitter, Weak / Strong, Muddy / Clean, Flat / Bright, Light / Heavy, Not sweet / Sweet). Cups without an answer for that scale are left out and counted, never treated as the middle. Which cups count: *Same setup* (the latest cup's gear: brewer and grinder; the default when that leaves 4 cups or more, and with fewer it offers all cups in one tap), *All cups*, or *Choose…* by brewer, grinder, recipe and water, with how many cups are included. A setting that can't exist on its grinder's dial (outside its range, or not a third on an Ode) is left out and counted; the brew itself isn't changed. Settings every cup shared are listed (a grind only when every cup used that grinder); recipe, water, brewer and grinder are compared with the coffee's average for the same outcome; a Table view lists every cup.
  - **Compare:** your latest cup next to the previous cup like it (same brewer and grinder, else the one just before) or the best one like it: rating and how much it moved (saying so when the previous cup was also the best), every setting side by side with the different ones marked and how much each changed (+8 clicks, +2°C, +11% water per gram, +4 days; under the value on phones, a Change column on wider screens), a warning when they differ in several things, and each scale as a track with its five stops and both cups on it, joined by a dashed line.
  - **Compass:** the last 8 cups placed by *Sour or bitter* and *Strength*, numbered in order (older cups faint, or number them all), coloured by rating from red (1★) to green (5★), with *Clarity* as filled or hollow, and the same Next cup card;
  - **Progress:** the rating cup by cup, numbered like the list of what changed before each cup and how much the rating moved. *Show with the rating* draws one setting or scale over it (grind per grinder, temperature, ratio, dose, days off roast, brew time, or a scale) as a dashed line on its own scale, labelled on the right, with a legend; cups without a value leave a gap and the tooltip gives both. The choice is remembered on the device.

  Before your first rating it says what it will show. A value needs 2 or more cups to be called best; until a setting repeats, the Best tab says "Your top cup".
  It replaces the coffee page's Ratings by age and By recipe charts, and its Brews and Average tiles (the rating line above says the same).
- **Freshness from your ratings** (Settings → Brewing → Open bags and your ratings, on by default): a bag's peak window widens to include the days of brews you rated well, and its page says so. It never narrows, and a window you set on the bag itself is left alone. The same card sets the open-bag rule of thumb (30 days by default; empty for none).
- **Brewlab's warm brown and copper are the default again** (the Classic theme with the Copper accent). Anyone who hasn't picked colours (Settings → App → Appearance) gets it; picks already made are kept, and *Back to Brewlab's colours* returns to it. With a muted accent (like Brown) charts keep enough colour to read as marks; links, the active tab and rating changes stay readable with any accent; and the rating colours (red → green) read on every colour theme's cards (the dark red was too dim on Graphite).
- **The tab bar's Guide moves after Water** (Recipes, Stash, Log, Gear, Water, Guide, Insights, Discover; on touch screens it stays in More, now after Water).
- **Fixes from the pre-release review:**
  - Dialing in's charts (the compass among them) are drawn again after a fold, unfold or rotation; a chart that waited for its data stayed blank.
  - The + and ⋯ menus are solid: on some browsers the page showed through them.
  - Rating & notes is titled with the coffee, like the brew page and the journal.
  - "Usual recipe" shows only when one recipe has 2 or more cups and more than any other.
  - A Stash card with none left says "Empty — mark it finished?" once; the coffee page offers it next to Remaining.
  - The online demo's history uses grind settings inside each grinder's range for the method (the K-Ultra was at 7 clicks), whole clicks, and the Ode's real thirds.
- **The assistant knows the new data:** its Dialing in lookup gives the same Next cup verdict as the card (and leaves out grind settings that aren't on the grinder's dial); it reads each brew's scales ("a bit sour, just right"), and a brew it drafts or changes can fill them in (Apply shows each change in words). It sees freshness the way the coffee page does (your rated window and the open-bag rule of thumb) and your freshness settings, can take scale answers when troubleshooting, and has a new Dialing in lookup for a coffee: best cup, how each setting rated, what changed cup to cup and where recent cups landed. Like the page, that lookup weighs Same setup cups (or all of them), can judge settings against a scale instead of the rating ("what made my cups sour?"), compares the latest cup with the previous and the best, and includes brew time. Asked about a bag, it also knows the coffee page's numbers (coffee used, cups left, cost per cup, usual recipe) and when you used coffee without a brew; brews and recipes come with their water; and opened on a coffee's or a brew's page, it knows which one.
- **Prometheus metrics and the Grafana dashboard cover the new data:** coffee used without a brew (and coffee used in total, like Insights), the scales (answers per stop, averages, the rating at each stop), variety, each bag's cups left, cost per cup and its cups' ratings, For next time suggestions and the number of people. The bag freshness metric now uses the same rest window as the Stash. The dashboard has a new "How cups land" row, red-to-green ratings, and a narrower Stash table.
- **The coffee page's stats are cards across the page:** coffee used (with cups), about how many cups are left at your usual dose, pace, cost per cup, when you last brewed it and your usual recipe, each shown when the bag has what it needs.
- **A coffee with none left** offers *None left: mark finished?* where it said *Use some*.
- **Stash cards show freshness as a thin bar** (resting · peak · past, today marked) with the day in words, instead of a chip.
- **The Brew Log is a journal.** Brews are grouped by month with a cup count. Each entry shows the date and time, the coffee with its roaster and photo, stars, the recipe and water, one line of numbers, and your notes in full.
- **Brewlab JSON import and export.** A recipe's, coffee's, gear's or water recipe's ⋯ menu has *Export Brewlab JSON…* (the item and what it uses, so its links still work), the title bar's + on those pages offers *New …* or *Import from Brewlab JSON…*, and Settings → Data → Move items between Brewlabs exports any or all of them. Export the recipes, coffees, gear and water recipes you pick as one file, with everything Brewlab knows about them, and import that file into another Brewlab or this one. Nothing changes until you confirm. Items you already have are skipped, and a recipe's links to the gear, water and coffee in the same file point at the new copies. Personal bag details (dates, freezing, price, your rating and notes) are only exported when you tick them, and photos stay behind.
- **A page for each brew.** Tap a Brew Log entry to open it. The page has the date and time, the coffee (linked to its page), stars, recipe and water, who drank it, your notes, sliders and tags, everything recorded about the brew with its steps, planned against actual step times from the timer, and the coffee's age that day against its window. Rate, Re-brew and Edit are on the page, and Delete is in its ⋯ menu. Going back returns to where you were in the log.
- **How it brewed** on brews: where a cup landed between two words, five stops each, all optional (tap a stop again to clear it). *Sour or bitter* (balanced in the middle), *Strength* (weak to strong, just right in the middle) and *Clarity* (muddy to clean) feed the compass and For next time, like the tags do; *Flavour* (flat to bright, light to heavy, not sweet to sweet) describes the coffee. They're in Log a brew, Save to Brew Log and Details, and each person who drank a brew has their own. The scales are data (`catalog/brew-vocab.json`). In forms they come right after the stars, with the target stop dashed; the tag field is now **Tasting notes** (it still feeds For next time). In lists (the Brew Log, a coffee's brews) the answers are one line of words.
- **Insights → What you rate highest** also rates varieties, recipes, brewers and grinders, shows each value against your average (above or below it), and keeps values with one or two cups, drawn paler, instead of hiding them.
- **Insights → Where your well-rated cups landed:** the average spot on each scale for cups at or above your "rated well" rating.
- **Insights → Average rating per day, week or month**, and the Brew ratings chart, are coloured by rating (1★ red to 5★ green), like the coffee page's dots.
- Bags have **variety, producer and elevation**. Imports from a link or pasted product text fill them instead of the notes. You can search and filter by variety, and the assistant can read and draft them.
- Brew setup has **Log brew** next to *Ready to brew*: it goes straight to Save to Brew Log with setup's numbers, no timer (handy for a batch brewer). A recommended recipe has it too, next to *Brew now*, and logs without saving the recipe. Back returns to Brew setup.
- Forms: numbers side by side (a step's water and start time, coffee / water / ratio) line up even when one label wraps or a note sits under one of them.

## 0.14.2

- iPhone Duo and other foldables: after unfolding or rotating, the page is fully redrawn. Part of a list could stay on screen in the old layout, shifted to the side.
- Forms: an opened ⓘ help text no longer touches the field below it.

## 0.14.1

- Phones: the last tab in a scrolling tab row (such as Settings → App) can be scrolled into view on screens with a status strip at the side, like the iPhone Duo's outer screen in portrait.

## 0.14.0

- Stash and Archive: new sort, *Last brewed* (your most recent brew of each bag; bags never brewed go last).
- Insights: coffee taken with *Use coffee* now counts as coffee used (the headline, its running total and the Your coffee charts by grams), on the day you used it. It never counts as a brew. Uses from before this version weren't dated, so they aren't included.

## 0.13.3

- Stash freshness pills (Resting, Peak window, Past peak) could disappear until the app was restarted, if the list of roast levels failed to load once (for example after a moment offline). That list, the brew taste words and the water library now retry by themselves, and at once when you come back to the app.

## 0.13.2

- Page titles no longer clip the bottom of letters like g and y (seen on Windows, whose font draws them lower).

## 0.13.1

- With water in oz, the coffee, water and ratio boxes line up again (Brew setup, Save to Brew Log, the recipe editor and the ratio calculator); "= 340 g on the scale" sits under the water box.
- On iPhone, tapping a button while typing now finishes typing first, as in native apps. The keyboard's ↑ ↓ ✓ bar could stay on screen after tapping Ready to brew with the keyboard open. The assistant's Send keeps the keyboard open.

## 0.13.0

- **A new look, closer to an iOS app:** neutral greys, inset grouped forms (Brew setup, Log a brew, Edit bag, the recipe, gear and water editors), large page titles, a cleaner tab bar, and ⓘ buttons for help text instead of paragraphs. Nothing was removed: every setting and action is still there.
- **Colours you choose,** per person (Settings → App → Appearance): ten colour themes, including Classic (Brewlab's colours before this release), and an accent colour from a set of swatches or any colour you pick. A colour that would be hard to read is adjusted until buttons, links and charts are readable, and the app says so.
- **The accent marks what matters:** each card's main action (Brew, Re-brew, Add to inventory, Mark opened, Thaw…), chips that are switched on, and links. Other buttons stay neutral.
- **Fewer buttons:** an opened recipe shows Brew and Edit, with Copy, Share, Ask the assistant and Delete in its ⋯ menu; a Brew Log card opens its details when tapped and shows one line of the essentials; entries on the avoid list have a ⋯ menu.
- **Stash:** a bag's ⋯ menu has Recipes and Brews, which open the Recipes or Brew Log tab showing only that coffee (Back returns to the Stash). This replaces the Recipes & brews button. Household members' ratings and notes on a shared bag show together.
- **Discover:** the avoid list is now a section of Taste ("Coffees to leave out"), so Discover has one tab less. Taste tags are added with a small "+ Add" chip, and switching a tag on switches the same word off in that section's other lists, so a coffee can't be both preferred and avoided; older clashes are pointed out.
- **Checkboxes and switches** are drawn by Brewlab, so they look the same everywhere (on iPhone a checkbox could show as a dark square); yes/no settings in forms are iOS switches.
- **On a computer,** Recipes and the Brew Log use two columns.
- **Moved:** the Brew Log's Best-rated coffees and Waters compared are now in Insights ("What you rate highest", with a recipe picker); Recipes filters by brewer and method with the filter button instead of a dropdown; the ratio calculator is in More and Brew setup instead of the Recipes title bar; Stash sorting is the two icons beside the Stash/Archive tabs; a Discover pick's Save, Pass and Clear are in its ⋯ menu (Tried it stays).
- Buttons dim when pressed on iPhone and dialogs rise in briefly (not with Reduce Motion on).
- Fixes: segmented buttons in Settings no longer squeeze to one letter per line on narrow screens; long step names in the brew timer are left-aligned; favourite recipes show their brewer, dose and ratio without cutting off; a brewer removed from your gear is marked on its recipes' heading.

## 0.12.0

- **Assistant can change things for you, with one tap to confirm:** a change to something you already have (a recipe, Stash bag, brew, water recipe or gear) is listed as before → after lines with an **Apply** button that saves exactly those changes, or open the editor to review and adjust first. A change the editor needs to show you (new steps, a grinder changing type, recipe steps that mention amounts in words) offers Review only. Nothing changes until you tap.
- **More bag actions in the assistant,** each a button you tap: set what's left ("set this bag back to full"), mark opened or unopened, freeze, thaw, and put a finished bag back in the Stash. Each is offered only when it can change the bag, and a button kept from an earlier conversation checks the bag again when tapped instead of re-dating or undoing anything.
- **Stash:** an open bag can go back to unopened (⋯ → Mark unopened), and each date in Edit bag has a × to clear it, so a date set by mistake can be removed (on iPhone the date picker can't empty a date).
- **Stash:** a bag card has fewer buttons. Freeze… and Recommend a brew… moved to its ⋯ menu; Thaw… stays on a frozen bag.

## 0.11.0

- **Brewlab assistant:** a chat in the title bar for questions about your coffee, which can prepare a brew log, recipe, gear or Stash bag for you to review and save in the usual editor. It never saves anything by itself.
  - Shown only while an AI provider is connected (your own, or the household's when shared), with a per-person on/off in Settings → Discover & AI. Opening it continues your last conversation (below).
  - Looks things up instead of getting a fixed list: it starts with your gear, your Stash, your recipe names and latest brews, and can search all your bags and brews, open a bag, brew, recipe or piece of gear, get Insights for any period, check Discover and your water recipes, search the gear library and convert grind settings with Brewlab's own converter. Lookups are read-only, see only what you can, and each reply says what it looked at. Answers use your temperature and water units.
  - Can change what's already there, not just add: "make my V60 recipe 16 g", "fix yesterday's rating", "this bag cost $21" open that item's own editor with the change filled in. Quick bag actions (Use 20 g, Mark finished) are a button you tap. It can't change brews in someone else's log or recipes that aren't yours.
  - Several drafts in one reply (log two brews at once), and water recipe drafts using Brewlab's own minerals.
  - **Ask the assistant** about a bag (⋯ menu), a recipe, a brew (its details) or Brew setup: it opens about that item, sees what's on screen and knows which page you're on.
  - Troubleshooting uses the same rules of thumb as "For next time", and numbers for a recipe at another dose, bag or grinder are Brew setup's own (your ratio, dose and roast grind nudges, timing setting).
  - Shows what it's looking at while it works ("Looking at your brews…").
  - Drafts: a recipe can go straight to the timer with Brew now; gear the library knows is offered from the library with its cited ranges; a brew can be logged for an earlier day. Ids it can't use and grinds outside the dial are left empty with a note instead of failing the reply. Saved drafts are marked ✓.
  - Web search (on by default, Settings → Discover & AI; providers with search, not OpenAI-compatible): it can look up what your records don't cover, like a coffee on its roaster's site, and lists the pages it used — only pages its search actually returned (with Gemini, its own search links), so a link it remembers isn't shown as a source. When preparing a draft it fills every field it can; a found page goes on a new bag only when it's clearly that bag's.
  - A change to something you have shows what it changes ("Price: $18.00 → $21.50"), in the chat and in the editor; each draft shows only its own notes.
  - Back from a draft's editor returns to the chat and keeps what you typed; "Start over from the suggestion" drops it (a recipe you already saved from it is still the one Save updates).
  - Gear the library knows opens in the editor with the library's specs and cited ranges filled in, and is added from the library when you Save (with your edits, also ones made before going Back; a retry after an error doesn't add a second copy).
  - A water draft's additive in a unit it can't be measured in is switched to its own unit, with a note to check the amount.
  - With a provider that rejects or ignores "answer now" after many lookups, the assistant answers from the lookups so far instead of failing.
  - A bag draft keeps its link only when the search found that page (or you wrote it); a reply cut off for length says so.
  - "Ask the assistant" isn't offered inside the assistant's own editors and Brew setup, or on brews in someone else's log.
  - **Continues your last conversation**: opening the assistant picks up where you left off (with what you typed into its drafts), and New conversation starts over. Kept only on that device, for 7 days by default (Settings → Discover & AI → Keep the conversation: Don't keep, 1, 7 or 30 days), and cleared when you sign out. Use coffee and Mark finished buttons from more than a day ago are removed.
  - An AI change to a recipe's water scales its pours; a water change keeps its concentrate lines; a bag's link found in an earlier turn is kept; replies that leave out empty lists no longer fail.
  - Recipe drafts can name a coffee that isn't in your Stash.
  - Changing the grinder of a recipe or brew converts its grind setting to the new grinder (or leaves it for you to fill in), as the recipe editor does.
  - An AI change to a recipe's steps is checked like a new recommendation before saving (order, times, water targets). It answers two questions at a time per person; an OpenAI-compatible server that can't use lookups gets a few recent records instead, but an error such as a wrong key or a rate limit is just reported.
  - Drafts use Brewlab's own roast levels, processes and origins; brewer drafts include their grind category, bag drafts their roast and purchase dates, brew drafts their total time.
  - New conversation clears the thread; replies are announced to screen readers. Reopening a draft keeps what you typed into it, the reply's notes about a draft also show in its editor, and the assistant is told what you actually saved.
  - Stop cancels a slow reply and keeps the conversation. On phones Enter adds a line; Send sends.
- Recipe editor and Log a brew: one Coffee selector for Stash bags or a custom name (unlinking a brew's bag keeps its coffee name); step start times explain what's missing or out of order and focus that step.
- Log a brew and Edit brew have a Brewed on date (today for a new log; an edit keeps its time unless you change the day). A future day is refused with a message rather than saved as today.
- Stash and Archive can sort by Date added (newest first by default).
- **Use coffee:** take grams from a bag without logging a brew, from the bag's ⋯ menu (Use coffee…) or the Use some link next to Remaining; type the grams and press Enter. Like a brew, it opens an unopened bag. A second tap or a retry after a lost answer takes the grams once, and a bag someone has finished meanwhile is left alone.
- Manual brew logging and editing now include a held ratio and quick ratio choices, matching Brew setup.

## 0.10.1

- **Timing for a different dose**: Brew setup can stretch or shorten the step times when you brew more or less coffee than the recipe (by a percent per doubling, 20% to start). It's off by default: turn it on in Settings → Brewing, or type a percent in Brew setup for one brew.
- The recipe editor (and the recommended recipe from Recommend a brew) has the brew ratio with its quick toggles, and the ratio holds as in Brew setup: changing the coffee moves the water and the other way round, with the steps' water targets following.
- Recipe editing converts grind settings when switching grinders, or asks for a new setting if conversion isn't possible. Scaling warns about written quantities and incomplete water targets.
- Recommend a brew adjusts timing from the original recommendation, and only accepts a secondary grind setting for a grinder with a separate adjustment. Timing adjustments that exceed supported step limits are stopped before brewing.
- The recipe editor keeps each grinder's separate adjustment (like a fine dial) when you switch grinders, and a recommendation whose steps have no water targets is flagged so you can add them.
- Brew setup no longer warns about "pour targets were scaled" for step labels like "Pour to 320g", which it rewrites itself; the warning is only for amounts written elsewhere in the step text.

## 0.10.0

- **Recommend a brew.** With an AI provider connected, a Stash bag can ask for a recipe using the brewers and grinders you pick, your notes and the bag's earlier brews; brew it straight away or save it to your recipes. The recommendation uses the bag's estimated age (frozen time doesn't count), can be edited before brewing, and can be cancelled while it's being made.
- "Brew method" is now called **Grind category** everywhere, since it picks the grinder's reference range rather than how you brew.
- **Brew timer.** Steps that start at the same moment are all shown together, and Brew setup warns when it rescales pours whose written instructions mention amounts (the text isn't changed for you).

## 0.9.4

- **Stash prices.** Imported prices are filled only when the currency is identified as USD; other or unknown currencies are left for manual entry.
- **Discover and editing.** Edit queued suggestions, see refresh outcomes, and keep suggestions that weren't published. Import results identify AI-supplied fields and preserve changes made while fetching. Forms ask before discarding unsaved work, and the candidate kind explains ranked picks and wildcards.
- **Discover lists.** The Tasting log and Avoid list use cards and separate dialogs for adding and editing entries, with origin and process choices and custom values.
- **Discover research.** Queued coffees and their selected ranked-pick or wildcard kind are now suggestions for AI research alongside its own discoveries. Without AI web search, they remain manual candidates. Suggestions stay queued when a refresh fails or publishes nothing.
- **Discover refresh.** Queued candidates appear as cards, and a dedicated dialog makes it easier to add a candidate.
- **Discover candidates.** Simplified pricing to USD, removed brew tip and funk risk fields, and added roast, origin, and process selectors with custom options where appropriate.
- **Coffee links.** Fetch can use an available AI provider with web search to fill missing details from the same product page. The Fetch button stays readable on narrow screens; if a roaster blocks the request, paste product details or enter them manually.

## 0.9.3

- **Brew log editing.** Saving an existing brew or its rating keeps the screen open, so you can save tasting notes and request next-brew suggestions without reopening it. Suggestions use the saved changes.

## 0.9.2

- **Grind guide comparison.** Switch between individual grinder guides and a side-by-side table of saved method ranges.

## 0.9.1

- **Grinder secondary adjustments.** Configure and name a separate ring or dial in Gear; recipes and brews show it for the relevant grinder while retaining previously saved values. The ZP6's Turkish and espresso methods are disabled by default, and custom ranges are preserved.
- **Secondary grinder settings.** Recipes and brew logs can record a separate ring or dial position, including during a guided brew. Conversion uses the main numeric setting and explains that the secondary position is not converted.
- **Grinder guidance.** Corrected reversed-direction conversion and rounding at grinder limits. Automatic recommendations can use separate safe operating limits, and library guidance distinguishes missing ranges from confirmed limitations. Single-point data is no longer used for interpolation; the grind guide no longer presents generic particle sizes as grinder measurements.
- **More grinder corrections.** The Timemore C3 ESP now uses clicks, with its linked numeric settings converted from the previous rotation scale. The S3 uses Timemore's current starting ranges; existing customized ranges remain yours. Added manufacturer ranges for the Timemore C3 Pro, C3 ESP Pro, X, X Lite, G1 and Nano, OXO Brew Conical and Mazzer Philos, and clarified the separate adjustment rings on the Sette 270 and Fellow Opus.
- **1Zpresso grind units.** Library grinders now use clicks consistently. Known older library settings and their linked recipes, brews and numeric suggestions are converted together; custom units that don't match the old library scale are kept. Take a backup before upgrading and restore that backup if rolling back to an older version. Reload every open Brewlab tab or PWA after upgrading before saving a brew or recipe; an already-open older client can otherwise submit settings in the previous units.

## 0.9.0

Households: everyone in the house can have their own sign-in, recipes, brew log and ratings while
sharing the gear, the stash and the water. Plus brew improvement suggestions, a details page for
every brew, and a round of security and accessibility work. Sign-in stays **off** until an admin
turns it on, and nothing changes for a single-person install until then.

- **Freshness and frozen storage.** Updated estimated roast windows and optional per-bag recommendations. Freeze and thaw in their own dialogs, review and correct storage periods from the bag's menu, and see a compact frozen badge and paused freshness clock. History and overrides travel with exports.
- **Grind adjustments.** Per-category dose coefficients now default to 40% for pour-over and drip and 20% for rapid brewing; roast offsets use 10% steps. Grinders can specify adjustment direction and optional reference spans, and Brew setup shows the recommendation and its components. Existing saved dose settings retain their previous values.
- **Grind converter.** Method-range estimates are labeled as starting points; settings outside the source range show a warning alongside extrapolated results, and unsupported micron figures have been removed from conversions.
- **Settings reliability.** Rapid taste-preference and grind-adjustment edits are preserved while earlier changes are still saving.

### Households and sign-in

- **Sign-in safeguards.** Enabling and disabling sign-in rechecks household state after password processing, unauthenticated account updates are rejected, and concurrent password attempts count toward the sign-in limit.
- **Security guidance.** Updated the security policy for optional household sign-in, directory providers, access tokens, and protecting backups.
- **Authentication methods.** Account settings let people enable or disable their local password, OIDC and LDAP sign-ins separately, or unlink a directory identity. At least one available method and a local recovery admin must remain; disabling a method does not end existing sessions.
- **OIDC and LDAP together.** A household account can link both directory sign-in methods. Existing duplicate accounts are never merged or deleted automatically.
- **Sign-in recovery links** are centered and match the Forgot your password link.
- **LDAP MFA.** Directory sign-in allows 120 seconds by default for MFA approval (configurable); timeouts and connection errors are reported separately from rejected passwords.
- **Email in dark mode.** Branded emails use the dark wordmark in clients that support dark-mode styling, and keep the light wordmark readable in clients that recolor messages automatically.
- **LDAP-only sign-in.** An admin can require LDAP for a linked person while keeping a separate local-password admin for recovery. Password-reset links cannot bypass the setting; existing API tokens remain valid.
- **Email and recovery.** Invitations, password resets and SMTP tests have a Brewlab wordmark and readable HTML and plain-text versions. Directory-only accounts recover their directory password with their provider; a reset email never creates a local password for them. Provider recovery links can be added to the sign-in screen.
- **LDAP security.** LDAP uses StartTLS before binds by default, stores binary directory IDs losslessly, and lets an admin sign out another person's devices. Legacy binary IDs need a manual unlink and relink rather than an unsafe automatic migration.
- **Existing accounts and single sign-on.** A first directory sign-in can link an unlinked account by username or verified OIDC email, keeping its role and data; admins can turn matching off. OIDC-only admins now count when checking whether another admin can be removed.
- **Sign-in (optional, off by default).** *Settings → Household → Turn on sign-in* makes you the
  household's admin; everything already in Brewlab is yours. Passwords are scrypt hashes; sessions
  are HttpOnly cookies; ten wrong passwords pause sign-in for a while; changes must come from
  Brewlab's own pages.
- **People.** The admin adds people with a starting password or an emailed invite, renames them,
  makes them admins, sets a new password or removes them. A new member gets a short welcome (units,
  starter recipes for the household's gear, Discover) and a read-only *Household* tab showing who's
  in it and what's shared.
- **What's each person's own:** recipes, brew log, ratings and notes, Discover (board, tastings,
  avoids, taste) and settings. **What's shared** is the admin's choice: gear, stash and water
  (shared or each their own), recipes (private, recipe by recipe, or all) and Insights (each
  person's, or the household's added up). Items stay with whoever added them, so switching back and
  forth loses nothing.
- **Who drank this?** When you log a brew, tick who else it was for: it appears in their log, they
  add their own rating and notes, the coffee comes out of the bag once, and Insights splits the
  grams between you.
- **Each person's own rating and notes on a bag**, with the rest of the household's shown in the
  bag's details.
- **Profile pictures** (cropped and positioned in the browser) and an **account menu** in the title
  bar: your profile, Household, Settings and Sign out.
- **Settings is in tabs:** Brewing, Discover & AI, Account, Household, Your data, App.
- **Single sign-on:** sign in with authentik, or any OpenID Connect or LDAP directory, alongside
  Brewlab passwords; the first sign-in adds the person (an admin group and an allowed group are
  optional), and existing accounts can be linked from *Settings → Account*. OpenID Connect uses the
  `openid-client` library: the ID token's signature is checked, each sign-in only finishes in the
  browser that started it, once, within 10 minutes, and providers must use https
  (`OIDC_ALLOW_HTTP=1` allows plain http for a provider on your local network, for testing). ID
  tokens signed with a key or with the client secret (authentik's default) both work. Signing out of
  Brewlab also signs out of the provider (a setting), and a **Logout URI** for back-channel logout
  ends Brewlab sessions when you sign out of authentik.
- **Email (optional):** with your own mail server (SMTP), *Forgot your password?* emails a one-hour
  reset link and the admin can email invites. A link works exactly once; changing or resetting a
  password signs out other devices and asks whether to delete that person's API tokens too.
- **API tokens** for scripts (nightly backups from cron, Prometheus), shown once, each with an
  expiry you choose (never, the default, or 30/90/180 days or a year). With sign-in on, the
  Prometheus card shows the token to put in `prometheus.yml`.
- **Sign-in sessions** (*Settings → Household*, admins): sign out after no use for 15 minutes up to
  a year (180 days by default), counted from the last use on each device and applied even with the
  app left open, which suits a shared tablet. It never signs out during a brew. Signing out waits for
  Brewlab to confirm, and says so if it can't be reached.
- **AI keys per person:** each person can add their own key; the admin can share the household's.
- **Download my data** (*Your data*) for everyone: your recipes, brew log, ratings, tastings and
  settings as JSON. The full export, backups and restore stay the admin's.
- See [docs/HOUSEHOLD.md](docs/HOUSEHOLD.md) for the details.

### Brew log

- **Details & rating** for every brew: the brew read-only (brewer, coffee, dose, water, ratio,
  temperature, grind, time, water recipe, pour steps), your rating and notes, and everyone else's
  ratings. The brewer also has *Edit brew*; someone a brew was made for can re-brew it or take it
  out of their log.
- **How it tasted** and **How it went** tags on each brew (the bag's own tasting notes are
  suggested first), and the timer now records when each step actually started. Both tags are brew
  log filters.

- **Brewing from an unopened bag opens it**, dated the day of the brew (not before its roast date),
  so its rest and freshness count from then. Bags already open or finished aren't changed.

### For next time (brew improvement suggestions)

- Optional and off by default (*Settings → Discover & AI*). After a brew that's rated below your
  threshold or tagged with a problem (or after every brew, if you choose), Brewlab suggests one or
  two things to change next time: grind (in your grinder's units), temperature, dose or technique.
- **Without AI** it uses general rules of thumb, kept as data in `catalog/brew-vocab.json` (bitter →
  coarser and cooler; sour or a fast drawdown → finer and hotter; stalled → coarser and gentler
  pours…). **With an AI provider**, it sends the brew in full and checks the answer (grind inside the
  dial, sensible temperatures), falling back to the rules if the AI can't answer.
- **Brew setup** offers last time's suggestion the next time you brew that recipe, with *Apply*
  (this brew only). If the brew that followed it rates higher, Brewlab offers to save exactly what
  you brewed to the recipe. Nothing changes in a recipe on its own.

### Security fixes (these also affect 0.8.1 installs)

- **Link import can't reach your own network by another name.** Addresses are classified with a
  maintained parser (IPv4-mapped IPv6 in any spelling, NAT64, 6to4 and other special ranges are
  refused), and each connection checks the address it actually connects to, so DNS rebinding and
  redirects can't slip through.
- **Links** saved with bags, Discover picks and avoids (typed, imported or from an AI answer) must be
  http(s), and only http(s) links are shown as links.
- **Bag photos** open only for people who can see the bag (and new uploads get unguessable names).
- **No more automatic recipe de-duplication at startup:** look-alike recipes that differed only in
  favorite state were merged. Identical new recipes are still refused when they're made. (If you
  think one went missing in an earlier version, it's in the backups from before that start.)

### Accessibility and layout

- **Dialogs** take focus, keep Tab inside, make the page behind them inert and give focus back when
  they close; the "⋯" menus work with the arrow keys; charts, the timer's progress bar and the step
  list have proper names; light-theme secondary text is easier to read.
- Long addresses, tokens and commands wrap inside their cards, and the sign-in pages keep clear of
  side system bars (Duo outer screen).

### Upgrading

- Take a snapshot first (*Settings → Your data → Back up now*, or `curl -XPOST …/api/backups`). The
  upgrade keeps everything, and nothing changes until an admin turns sign-in on; bag ratings and
  notes become the admin's own.
- If you turn sign-in on: scripts that call Brewlab (the backup cron, Prometheus) need an admin's API
  token; behind a reverse proxy set `TRUST_PROXY_HOPS=1`. Sign-in doesn't make Brewlab safe for the
  open internet: keep it on your network.
- If you set up single sign-on with a plain-http provider, it needs https or `OIDC_ALLOW_HTTP=1`.

## 0.8.1

- **Add gear has Brewers and Grinders tabs.** One search covers both (and points to the other tab
  when only it has matches); kind chips filter the list (Cone, Flat-bottom, Espresso…; Hand,
  Electric); brewers are grouped by kind and grinders by brand. The tab you used last is
  remembered on that device. Setup's Brewers and Grinders steps use the same browser.
- **About 125 more pieces of gear in the library** (169 in all): every current 1Zpresso,
  Kingrinder and Timemore Chestnut grinder, the Fellow Ode Gen 1, Fiorenzato Pietro, Turin DF54 /
  DF64V / DF83, Lagom, Timemore Sculptor, Baratza, Eureka, Varia, Weber and more; brewers including
  the Cafec Deep 27, Orea O1 and Z1, Hario V60 01, Neo, Alpha, Switch and Mugen, Pulsar, Chemex,
  Origami, AeroPress Go / Clear, French presses, moka pots, drip machines, cold brew makers and 19
  espresso machines. Grind ranges come only from published charts (manufacturer or community, with
  the source shown); grinders without a published chart are in the library without ranges.
- **Three recipes for Orea brewers** (Easy Does It on the O1 and Z1, and AMULET's Z1 recipe).

## 0.8.0

- **Online demo mode** (`DEMO=1`, see docs/DEMO.md): a public demo people can try without
  installing. Each visitor gets a private, in-memory copy of the fictional demo data with five
  months of made-up history, dropped after an hour idle. Photo and link import, AI, backups,
  restore, the update check and metrics are left out, and nothing is written to the data folder.
  A Fly.io config is in `deploy/fly/fly.toml`.
- **Dark by default, with a Dark / Light switch** in More → Settings → App → Appearance (per
  device). Brewlab no longer follows the device's light/dark setting.
- README screenshots are all in dark mode.
- The photo uploads folder is created on the first upload instead of at startup.

## 0.7.2

- **The ratio calculator holds the ratio**, like Brew setup: typing coffee moves the water and
  typing water moves the coffee, wherever you open it (title bar, More, or Brew setup). Only the
  ratio field and the 1:13–1:17 buttons change it.
- The Stash tab icon's handle is no longer clipped at the top.

## 0.7.1

- **The Home Screen app no longer falls back to an old version.** The service worker now finishes
  saving each fresh page before iOS stops it, so the copy it opens when the server can't be reached
  is the version you last used, not one from around when you installed it (the old copy is cleared
  once). And when the app comes back to the front or back online and the server has a different
  version, a bar says "Brewlab X.Y.Z is available" with a Reload button.

## 0.7.0

- **Grind for the roast.** Brew setup now moves the grind for the bag's roast level: finer for lighter
  roasts, coarser for darker ones, relative to the roast the recipe was written for. Recipes have a new
  optional "Written for a roast" field; recipes without one count as medium-light. Picking a Stash bag
  in the recipe editor fills an empty roast from the bag, and "Set to <bag>'s roast" replaces one
  you chose. More → Settings →
  "Grind for the roast" switches it on or off and sets the shift for each roast level (as a % of the
  grinder's range, with a worked example on your own grinder), the baseline roast and which methods it
  applies to. It's off by default; the starting values (light −5%, dark +15% of the range vs
  medium-light, and so on) are a rule of thumb, not published numbers. Brew setup's note says why the grind moved, with a one-tap
  "Use <recipe grind>". Roast and dose adjustments add up and are rounded once.

## 0.6.1

- **Tag fields** (Discover → Your taste, a bag's tasting notes): suggestions now appear as you type, matching the start of a word, right under the box — tap one, or ↓/↑ and Enter. On iPhone the full list used to pop up after pressing Enter, when the box was empty.
- **README screenshots:** Insights on a phone, Insights and the filtered Brew Log on a computer, and the Grafana dashboard (in the Prometheus section). They use the demo data plus five months of made-up brewing (`tests/e2e/screenshot-data.mjs`).
- Tests: the onboarding check for the When you brew heatmap counts the hourly grid (168 cells).

## 0.6.0

- **Brew timer: Next step now and Wait.** *Next step now* starts the next step at once (the bed drained early); *Wait* holds the next step past its time until you tap *Next step now* (the bed is still wet), showing how long you've waited. Either way the steps after it keep their durations and move with it, the step list shows the new times, and the clock keeps real time, so the logged total is what the brew took. Survives the app being closed mid-brew.
- **Insights → When you brew** is hourly: 24 one-hour columns per weekday (was 3-hour blocks), labelled every three hours.
- **Grafana dashboard:** the Brewlab wordmark across the top, in Grafana 11 and 12. It follows Grafana's theme (light text on the dark theme, dark text on the light one). Your browser loads it from the repo via jsDelivr; without internet the row stays empty. The *At a glance* tiles are wider, six to a row.

## 0.5.0

- **Brew Log filters:** a filter button inside the search box opens filters for coffee, roaster, origin, roast level, process, recipe, brew method, brewer, grinder, water, rating and dates. Pick any number of values (any of them within a group; groups combine), each showing how many brews it leaves. Active filters show as chips with ×, and the button shows how many are on. They replace the coffee / recipe / water dropdowns. The search now matches every word across the brew and its Stash bag (roaster, origin, process, tasting notes), the grind setting, dose and date.
- **Stash and Archive filters:** the same filter button in the search box, with status, rest window (resting / peak / past, from your rest settings), roaster, origin, roast level, process, tasting-note tags, rating, and date ranges for roasted, bought, opened and finished. Each tab keeps its own filters; the list says how many of the bags it's showing. Groups with a single value are left out.
- **Half-star ratings** for brews and bags (½ to 5): tap the left half of a star for x.5. Insights adds half-star columns once you use them; filters, search and metrics understand them.
- **Grafana dashboard** (`grafana/brewlab-dashboard.json`, generated by `scripts/grafana-dashboard.mjs`): 113 panels on brewing over time, when you brew, ratings and ratios, gear, recipes and water, your coffee and how you rate it, the stash bag by bag, buying coffee and costs, Discover and backups. New history metrics (by month, day, weekday × hour; purchases and costs per month; every bag by roaster / origin / roast level / process; tasting notes; method averages; how long bags last) fill it from the first scrape.
- **Prometheus metrics** for Grafana (More → Settings → Prometheus metrics, off by default): `GET /metrics` with brews and coffee used in total, by recent days and by every brew dimension; ratings, ratio and streak; the latest brew; each open or unopened bag (coffee left, days off roast, rest window state); spending; gear, recipes, waters, Discover and backups. See the README for the list and a scrape config.

## 0.4.1

- **Insights → Your coffee by coffee used:** the section's list has a new choice, *Coffee used in this period*, which ranks roasters, origins, roast levels and processes by grams of coffee brewed (with each one's brews and rating underneath), alongside *Brews in this period* and the two bag counts. Every card in the section now says what it adds up to.

## 0.4.0

- **More is a list of pages:** whatever doesn't fit the main bar — Grind guide & converter, Gear, Water, Ratio calculator, Insights and Settings on phones and tablets; on desktop, Ratio calculator and Settings plus any tab the top bar has no room for: a narrow window moves Insights, then Water, Gear and Guide into More automatically. **Settings** (More → Settings) holds what used to be on More, in four groups: *Brewing* (units and defaults, grind for a different dose, rest and peak windows), *Discover and AI*, *Your data* (backups, run setup again) and *App* (install, about, status, screen).
- **Insights** (More → Insights): a dashboard of your coffee habits for the last 7 / 30 / 90 days, a year, or all time. Headline numbers (brews against the previous period, coffee used, average rating and ratio, coffees, bags finished, spending, brewing streak), brews per day / week / month, running totals of coffee used and money spent on beans, a weekday × hour heatmap, rating and ratio distributions, brewers / grinders / recipes / methods / waters by brews or by grams of coffee used, your coffee by roaster / origin / roast level / process (by brews in the period, bags in the Stash now, or every bag), and what you rate highest. Every chart has a table view and keyboard-reachable tooltips. On wider screens charts sit two to a row with matching heights.

## 0.3.0

- **Stash archive:** a finished bag leaves the Stash and moves to its Archive (newest first), with its brews and tasting notes kept. *Back to stash* undoes a finish.
- **Sort and search the Stash and its Archive:** sort by name, roaster, origin, process, roast / purchase / opened / finished date, rating, price or coffee left, and flip the direction with one tap. Bags missing that value go last either way. Each tab remembers its sort on the device. Search matches every word against the name, roaster, origin, process, roast level, notes, dates ("2026-10", "october", "Nov 4"), rating ("5★") and price ("$18").
- **Bag details from lists:** roast level is a list (ultra light, light, medium-light, medium, medium-dark, dark). Process and origin are lists with *Custom…* for your own words. The lists live in `catalog/coffee-vocab.json`. Roast levels written another way ("light-medium") are matched to the list.
- **Tasting-note tags** on Stash bags (strawberry, citrus …), searchable and shown on the card. Tasting notes from a bag photo, a roaster link or Discover arrive as tags. Older bags with a "Tasting notes: …" line in their notes have it moved into tags once. Tags on rated bags feed Discover's taste summary.
- **Rest and peak window per roast level** (More): days to rest and days at its best, starting from rules of thumb (ultra light 14/60 days down to dark 3/21). The Stash's freshness notes use them.
- **Discover → Your taste is all tags now:** five sections (roasters, processes, roast level, origins, tasting notes), each with *Preferred*, *Rather avoid* and *Do not include*. Tap a tag to switch it on or off, × removes it, and you can type your own. The quiz's flavours, processes and roasts (now with ultra light) and the old "always leave out" rules are built-in tags of one or two words each, all off to start (`catalog/taste-defaults.json`). Long ones are split, so the old funk rule is now Funky, Boozy, Winey, Barrel-aged and Solvent. Preferred and Rather avoid steer the research and the ranking; Do not include leaves a coffee out. Your existing rules, quiz answers and likes move over once, and what was on stays on. On wide screens the three lists sit side by side with their inputs lined up.
- **Stash sort:** "Open first" is now "Default (open, then unopened)".
- **First-run setup:** *Select all* and *Deselect all* for starter recipes (recipes you already have are never added twice). The search boxes no longer leave a big gap below them, and neither does the gear library's.
- **Reset preferences** (Discover → Your taste, and setup's Discover step): after asking, every section goes back to the built-in tags, all off. Running setup again leaves your tags alone.
- **Edit what's left in a bag** (the bag editor's *Coffee left*): for coffee used without logging a brew. Logged brews keep counting down from the number you set, and the card says how much was used without a brew.

## 0.2.0

- **Brew setup holds the ratio:** change the coffee and the water follows, change the water and the coffee follows. Only the ratio field and the ratio buttons change the ratio.
- **Water recipes** (More → Water): a base water, a volume and additives (minerals, drops, packets), with hardness and alkalinity worked out as you type, in ppm as CaCO₃. Salts are calculated from molar mass. Lotus drops and Third Wave Water use published figures, and anything unpublished shows as "—". Mark a water as a concentrate (a stock solution) and other waters add it by the gram. A cited library: the Third Wave Water profiles, Lotus Light & Bright and Rao/Perger, and Barista Hustle's concentrate recipes (the eight from its redux post, the original filter recipe and an espresso one) with their concentrates. Recipes can have a default water, Brew setup lets you pick one, brews record it, and the Brew Log filters by water and compares how each rated.
- **Brew timer:** the clock, the current step and the countdown to the next one stay at the top; the list of steps scrolls on its own and follows the brew, so the timer is never pushed off screen.

## 0.1.2

- **Backups:** delete a backup from More → Backups (it asks first), and choose how many to keep there. Lowering the number deletes the oldest ones right away, after asking. *Use the default* goes back to `BACKUP_KEEP` (14 unless you set it).
- **OXO Rapid Brewer Default** recipe: 20 g to 160 g of water (OXO's own hot recipe, about 2 minutes), not 300 g, which the brewer can't hold. Recipes you already added keep their values; edit the water there.
- **OXO Rapid Brewer Cold** recipe (new): OXO's cold recipe, 40 g to 160 g of cold water, about 5 minutes.
- **Layout:** the arrow on the rounded filter dropdowns (Recipes, Brew Log) was cut off on Windows; *Ready to brew* and *Add custom gear* are now centred under the form on wide screens instead of sitting at the left.

## 0.1.1

- **Step chime fixes:** the chime now also plays when the timer moves from the first step to the second (it was skipped), it sounds on an iPhone set to silent while the brew timer is open, and unmuting the bell plays it once so you know it's on.

## 0.1.0 — first public release

**Brew**
- Recipes with a guided brew timer: *Brew setup* (dose, water, ratio, temperature, bag, grinder) → *Ready to brew* → *Start timer* when you start pouring → log the brew, with temperature and grind still editable.
- Ratio calculator with 1:13–1:17 and 1:2 quick picks; pour steps scale off the water. Grams or ounces, °C or °F.
- Grind guide and **grind converter**: a setting keeps its position inside one grinder's range for a brew method and lands at the same position on your other grinders. Brew methods run finest → coarsest: Turkish, espresso, moka pot, AeroPress, Rapid Brewer, pour-over, drip coffee maker, French press, cold brew.
- **Grind for a different dose** (More): brewing more or less than the recipe moves the grind by a set share of the range per doubling of the dose. You choose how much and for which methods, or turn it off.
- Stash of bags (derived status: unopened → open → finished, days off roast), duplicate a bag, brew log, tasting notes.
- **Bags from a photo:** take, choose, paste or drop a photo; the label is read by your AI provider or by local OCR, and with a web-search provider the coffee is looked up on the roaster's own site (fills empty fields only and never guesses). Paste a roaster link to import a bag.

**Gear, as data**
- A library of 47 grinders and brewers in `catalog/gear/*.json` and 20 recipe templates in `catalog/recipes/*.json`. Adding one gives you your own editable copy, and library gear and custom gear have exactly the same fields.
- Grinder ranges come from a **cited source** (the maker's chart or a published community chart). Gaps are estimated from the grinder's own ranges by rules that are data (`catalog/estimate-rules.json`) and marked "est.". Each method has a "can do" box, and methods a grinder can't do show "—".
- Gear editor: per-method ranges and notes, dial notation, step and divisor, where the ranges come from, estimated rows, and **Estimate the empty rows**.
- **Suggest to the library:** builds a checked library entry from your gear and opens GitHub's new-file page. Nothing is sent from your Brewlab.

**Discover**
- A weekly board that starts with popular picks and learns from your Stash ratings, brew ratings and tastings.
- Optional AI provider (Anthropic, OpenAI, Gemini, or any OpenAI-compatible server), set in the app with a write-only key. Without one, you add candidates and Brewlab filters and ranks them.
- **Always leave out:** your own rules (a name plus words to look for), starting from suggestions that are all off. An optional taste quiz, and *Your taste* shows exactly what the research is told.

**Everything else**
- First-run setup: your brewers and grinders (with a calibration helper for grinders not in the library), units, starter recipes that fit your gear, demo data (fictional), or restore an export.
- Installable app (PWA) for phones, foldables and desktops; the layout is tested on 15 viewports.
- Nightly database snapshots (newest 14 kept), back up now, and JSON export and restore.
- **More → About:** version, what's new, report a bug (version and device filled in), ask for gear, and an optional daily update check (off by default).
- One Docker container (Node 24, SQLite) for amd64 and arm64: `ghcr.io/cmerkle/brewlab`.
