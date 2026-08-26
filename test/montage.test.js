import assert from "node:assert/strict";
import test from "node:test";
import {
  getMontagePlan,
  normalizeMontageTemplate,
  parseExtraIds,
  templatesForCount,
} from "../src/montage.js";

test("filters Famileo templates by photo count", () => {
  assert.equal(templatesForCount(2).length, 4);
  assert.equal(templatesForCount(3).length, 4);
  assert.equal(templatesForCount(4).length, 3);
  assert.equal(templatesForCount(1).length, 0);
});

test("falls back to the first layout for that count", () => {
  const two = normalizeMontageTemplate("nope", 2);
  assert.equal(two.id, "photoMontageTemplateTwoImagesPortrait5050");
  const kept = normalizeMontageTemplate(
    "photoMontageTemplateThreeImagesLandscape333333",
    3,
  );
  assert.equal(kept.id, "photoMontageTemplateThreeImagesLandscape333333");
  assert.equal(normalizeMontageTemplate(kept.id, 2), templatesForCount(2)[0]);
});

test("parses extra ids and caps at 3", () => {
  assert.deepEqual(parseExtraIds(["2", "2", "1", "9", "8"], 1), [2, 9, 8]);
  assert.deepEqual(parseExtraIds("4", 1), [4]);
  assert.deepEqual(parseExtraIds(undefined, 1), []);
});

test("stacks two portrait slots with a white gap", () => {
  const template = normalizeMontageTemplate(
    "photoMontageTemplateTwoImagesPortrait5050",
    2,
  );
  const plan = getMontagePlan(template);
  assert.equal(plan.slots.length, 2);
  assert.equal(plan.slots[0].top, 0);
  assert.equal(plan.slots[1].top, plan.slots[0].height + plan.gap);
  assert.equal(plan.slots[0].left, 0);
  assert.equal(plan.slots[1].left, 0);
  assert.ok(plan.gap >= 1);
});
