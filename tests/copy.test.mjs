import test from "node:test";
import assert from "node:assert/strict";
import { copyName } from "../dist/shared/copy.js";
test("a duplicate's name: numbered when taken, and never (Copy) (Copy)", () => {
  assert.equal(copyName("Example", ["Example"]), "Example (Copy)");
  assert.equal(copyName("Example", ["Example", "example (copy)"]), "Example (Copy 2)");
  assert.equal(copyName("Example (Copy 2)", ["Example (Copy)", "Example (Copy 2)"]), "Example (Copy 3)");
});
