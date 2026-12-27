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

test("the brew forms ask in one order: what and on what, coffee, grinder, amounts, temperature, time, drink, steps, then the rest", () => {
  const dialog = read("ScaleDialog.tsx");
  // Brew setup and Save to Brew Log share their first two groups.
  const setup = dialog.slice(dialog.indexOf('phase === "setup" && ('), dialog.indexOf('phase === "aiden" && ('));
  const save = dialog.slice(dialog.lastIndexOf('{headGroup("lg")}'));
  inOrder("the shared groups", dialog.slice(dialog.indexOf("const headGroup")), [">Recipe<", ">Brewer<", "{filterPicker(", "const coffeeGroup", "{bagPicker(", "<GroundFields", "waterPicker("]);
  inOrder("Brew setup", setup, ['{headGroup("sd")}', '{coffeeGroup("sd")}', "{!ground && <div", 'idPrefix="sd" onEditGrinder', 'grindField("sd-grind")', '<RatioFields', 'htmlFor="sd-temp"', 'data-testid="sd-target"', '<DrinkFields', ">Steps<", "<StepList", 'data-testid="dialin"']);
  inOrder("Save to Brew Log", save, ['{headGroup("lg")}', '{coffeeGroup("lg")}', "{!ground && <div", "<GrinderSwitcher", 'grindField("lg-grind")', 'htmlFor="lg-dose"', 'id="lg-water"', 'data-testid="lg-ratio"', 'htmlFor="lg-temp"', 'htmlFor="lg-time"', '<DrinkFields', "<StepRecordFields", "<WhoDrank", "<Stars", 'htmlFor="lg-notes"', "<BrewPhotoFields"]);
  const log = read("BrewLog.tsx"), form = log.slice(log.indexOf('data-testid="brew-form"'));
  inOrder("Log a brew / Edit brew", form, ['htmlFor="bl-date"', 'htmlFor="bl-recipe"', 'htmlFor="bl-brewer"', 'id="bl-filter"', "<CoffeeField", "<GroundFields", 'id="bl-waterrec"', "{!f.preGround && <div", 'htmlFor="bl-grinder"', 'htmlFor="bl-grind"', "<RatioFields", 'htmlFor="bl-temp"', 'htmlFor="bl-time"', "<DrinkFields", "<StepRecordFields", "<WhoDrank", "<Stars", 'htmlFor="bl-notes"', "<BrewPhotoFields"]);
  const recipes = read("Recipes.tsx"), editor = recipes.slice(recipes.indexOf('htmlFor="re-name"'));
  inOrder("the recipe editor", editor, ['htmlFor="re-name"', 'htmlFor="re-brewer"', 'id="re-filter"', "<CoffeeField", "<GroundFields", 'htmlFor="re-roast"', 'id="re-waterrec"', 'htmlFor="re-grinder"', "{!isAiden && category}", 'htmlFor="re-grind"', "<RatioFields", 'htmlFor="re-temp"', 'htmlFor="re-target"', "<DrinkFields", "Steps</h3>", 'htmlFor="re-notes"']);
});
