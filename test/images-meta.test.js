import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import sharp from "sharp";
import {
  dateFromFileName,
  ensureJpegForPipeline,
  ensureThumb,
  isHeicLike,
  parseDriveImageTime,
  resolveTakenAt,
  sniffImageKind,
  thumbPathFor,
} from "../src/images.js";

test("detects HEIC before metadata extraction", () => {
  assert.equal(isHeicLike({ name: "IMG.HEIC" }), true);
  assert.equal(isHeicLike({ name: "x.jpg", mimeType: "image/jpeg" }), false);
  assert.equal(sniffImageKind(Buffer.from("not-an-image!!!!")), "unknown");
  assert.equal(sniffImageKind(Buffer.from([0xff, 0xd8, 0xff, ...Buffer.alloc(9)])), "jpeg");
});

test("skips HEIC conversion when Drive already served JPEG bytes", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "famileo-heic-"));
  const heicName = path.join(directory, "IMG_fake.heic");
  try {
    await sharp({
      create: {
        width: 8,
        height: 8,
        channels: 3,
        background: { r: 10, g: 20, b: 30 },
      },
    })
      .jpeg()
      .toFile(heicName);
    const result = await ensureJpegForPipeline(
      heicName,
      { name: "IMG_fake.HEIC", mimeType: "image/jpeg" },
      { info() {} },
    );
    assert.equal(result.converted, false);
    assert.equal(result.mimeType, "image/jpeg");
    assert.equal(path.extname(result.localPath), ".jpg");
    assert.equal(fs.existsSync(heicName), false);
    assert.equal(fs.existsSync(result.localPath), true);
    assert.equal(sniffImageKind(fs.readFileSync(result.localPath)), "jpeg");
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("reads a capture date from the filename when EXIF is missing", () => {
  assert.equal(
    dateFromFileName("20230714_163138.jpg"),
    "2023-07-14T16:31:38.000Z",
  );
  assert.equal(dateFromFileName("IMG_4708.HEIC"), null);
  assert.equal(
    resolveTakenAt({
      driveName: "IMG-20230714-WA0001.jpg",
    }),
    "2023-07-14T12:00:00.000Z",
  );
});

test("prefers Drive image EXIF time over the upload timestamp", () => {
  assert.equal(
    parseDriveImageTime("2026:08:19 17:21:06"),
    "2026-08-19T17:21:06.000Z",
  );
  assert.equal(
    resolveTakenAt({
      driveImageTime: "2026:08:15 12:57:54",
      driveName: "IMG_8289.HEIC",
    }),
    "2026-08-15T12:57:54.000Z",
  );
  assert.equal(
    resolveTakenAt({
      exifTakenAt: "2023-07-14T14:31:38.000Z",
      driveImageTime: "2026:08:19 17:21:06",
    }),
    "2023-07-14T14:31:38.000Z",
  );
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
