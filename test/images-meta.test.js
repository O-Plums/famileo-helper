import assert from "node:assert/strict";
import test from "node:test";
import { isHeicLike } from "../src/images.js";

test("detects HEIC before metadata extraction", () => {
  assert.equal(isHeicLike({ name: "IMG.HEIC" }), true);
  assert.equal(isHeicLike({ name: "x.jpg", mimeType: "image/jpeg" }), false);
});
