import { test } from "node:test";
import assert from "node:assert/strict";
import { estimateCaffeineMg, caffeineShareMg } from "../dist/shared/caffeine.js";

test("caffeine estimates use the dose, bean species, decaf and blend composition", () => {
  const brew = { doseG: 20, method: "pourover" };
  assert.equal(estimateCaffeineMg(brew), 216);
  assert.equal(estimateCaffeineMg(brew, { species: "Coffea canephora" }), 396);
  assert.equal(estimateCaffeineMg(brew, { processMethod: "Decaf (Swiss Water)" }), 10.8);
  assert.equal(estimateCaffeineMg(brew, { decaf: true, species: "Robusta" }), 10.8);
  assert.equal(estimateCaffeineMg({ ...brew, coffee: "Half-caff" }), 113.4);
  assert.equal(estimateCaffeineMg(brew, { components: [{ species: "Robusta", pct: 25 }, { species: "Arabica" }] }), 261);
  assert.equal(estimateCaffeineMg(brew, {
    processMethod: "Washed, Decaf (Swiss Water)",
    components: [{ processMethod: "Washed" }, { processMethod: "Decaf (Swiss Water)" }],
  }), 113.4);
  assert.equal(estimateCaffeineMg({ doseG: null }), null);
});

test("espresso yield and drinkers' equal shares affect the estimate", () => {
  const brew = { doseG: 20, method: "espresso" };
  const caffeineMg = estimateCaffeineMg({ ...brew, waterG: 40 });
  assert.equal(caffeineMg, 192);
  assert.ok(estimateCaffeineMg({ ...brew, waterG: 20 }) < caffeineMg);
  assert.ok(estimateCaffeineMg({ ...brew, waterG: 60 }) > caffeineMg);
  assert.equal(caffeineShareMg({ caffeineMg, share: 0.5 }), 96);
  assert.equal(caffeineShareMg({ caffeineMg, share: 0 }), 0);
});
