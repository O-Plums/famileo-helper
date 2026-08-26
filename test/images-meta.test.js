import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import sharp from "sharp";
import { ensureThumb, isHeicLike, thumbPathFor } from "../src/images.js";

test("detects HEIC before metadata extraction", () => {
  assert.equal(isHeicLike({ name: "IMG.HEIC" }), true);
  assert.equal(isHeicLike({ name: "x.jpg", mimeType: "image/jpeg" }), false);
});

test("writes a cached dashboard thumbnail smaller than the original", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "famileo-thumb-"));
  const source = path.join(directory, "photo.jpg");
  try {
    await sharp({
      create: {
        width: 1200,
        height: 800,
        channels: 3,
        background: { r: 180, g: 40, b: 40 },
      },
    })
      .jpeg({ quality: 95 })
      .toFile(source);
    const first = await ensureThumb(source);
    const again = await ensureThumb(source);
    assert.equal(first, thumbPathFor(source));
    assert.equal(again, first);
    const sourceSize = fs.statSync(source).size;
    const thumbSize = fs.statSync(first).size;
    const meta = await sharp(first).metadata();
    assert.ok(thumbSize < sourceSize);
    assert.ok((meta.width ?? 0) <= 360);
    assert.ok((meta.height ?? 0) <= 360);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
