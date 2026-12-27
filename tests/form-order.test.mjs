// Every brew form asks for the same things in the same order (CLAUDE.md, "Grouped forms").
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (f) => readFileSync(new URL(`../src/web/brew/${f}`, import.meta.url), "utf8");
const inOrder = (name, text, marks) => {
  let last = -1, prev = "the top";
  for (const m of marks) {
    const at = text.indexOf(m, last + 1);
    assert.ok(at >= 0, `${name}: ${m} should come after ${prev}`);
    last = at; prev = m;
  }
};

test("brew forms: filter, grinder, coffee and water, amounts, temperature, time, drink, then the rest", () => {
  const dialog = read("ScaleDialog.tsx");
  const setup = dialog.slice(dialog.indexOf('phase === "setup" && ('), dialog.indexOf('phase === "aiden" && ('));
  const save = dialog.slice(dialog.indexOf('htmlFor="lg-dose"') - 3000);
  inOrder("Brew setup", setup, ['filterPicker("sd-filter")', 'idPrefix="sd" onEditGrinder', 'grindField("sd-grind")', 'bagPicker("sd-bag")', 'waterPicker("sd-waterrec")', '<RatioFields', 'htmlFor="sd-temp"', 'data-testid="sd-target"', '<DrinkFields', "<StepList"]);
  inOrder("Save to Brew Log", save, ['filterPicker("lg-filter")', 'grindField("lg-grind")', 'bagPicker("lg-bag")', 'waterPicker("lg-waterrec")', 'htmlFor="lg-dose"', 'id="lg-water"', 'htmlFor="lg-temp"', 'htmlFor="lg-time"', '<DrinkFields', "<StepRecordFields", "<WhoDrank", "<Stars", 'htmlFor="lg-notes"', "<BrewPhotoFields"]);
  const log = read("BrewLog.tsx"), form = log.slice(log.indexOf('data-testid="brew-form"'));
  inOrder("Log a brew / Edit brew", form, ['htmlFor="bl-date"', 'htmlFor="bl-recipe"', 'htmlFor="bl-brewer"', 'id="bl-filter"', 'htmlFor="bl-grinder"', 'htmlFor="bl-grind"', "<CoffeeField", 'id="bl-waterrec"', "<RatioFields", 'htmlFor="bl-temp"', 'htmlFor="bl-time"', "<DrinkFields", "<StepRecordFields", "<WhoDrank", "<Stars", 'htmlFor="bl-notes"', "<BrewPhotoFields"]);
  const recipes = read("Recipes.tsx"), editor = recipes.slice(recipes.indexOf('htmlFor="re-name"'));
  inOrder("the recipe editor", editor, ['htmlFor="re-name"', 'htmlFor="re-brewer"', 'id="re-filter"', 'htmlFor="re-grinder"', "{!isAiden && category}", 'htmlFor="re-grind"', "<CoffeeField", 'htmlFor="re-roast"', 'id="re-waterrec"', "<RatioFields", 'htmlFor="re-temp"', 'htmlFor="re-target"', "<DrinkFields", "Steps</h3>", 'htmlFor="re-notes"']);
});
