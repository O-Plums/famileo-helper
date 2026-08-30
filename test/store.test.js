import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { PhotoStore } from "../src/store.js";

function createStore(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "famileo-store-"));
  const store = new PhotoStore(path.join(directory, "test.db"));
  t.after(() => {
    store.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return store;
}

test("deduplicates Drive files and moves through publish states", (t) => {
  const store = createStore(t);
  const photo = {
    driveFileId: "drive-1",
    driveName: "family.jpg",
    mimeType: "image/jpeg",
    localPath: "/tmp/family.jpg",
  };

  assert.equal(store.addPhoto(photo), true);
  assert.equal(store.addPhoto(photo), false);
  assert.equal(store.listPhotos().length, 1);

  const claimed = store.claimForPublishing(1, "A family lunch");
  assert.equal(claimed.status, "publishing");
  assert.equal(claimed.caption, "A family lunch");
  assert.equal(store.claimForPublishing(1, "Duplicate click"), null);

  assert.equal(store.markPublished(1, "story-123"), 1);
  assert.equal(store.getPhoto(1).status, "published");
  assert.equal(store.getPhoto(1).famileo_reference, "story-123");
});

test("requires a caption and supports skip and retry", (t) => {
  const store = createStore(t);
  store.addPhoto({
    driveFileId: "drive-2",
    driveName: "walk.png",
    mimeType: "image/png",
    localPath: "/tmp/walk.png",
  });

  assert.throws(() => store.claimForPublishing(1, " "), /caption is required/i);
  assert.equal(store.claimForPublishing(1, "Sunday walk").status, "publishing");
  assert.equal(store.markFailed(1, "network error"), 1);
  assert.equal(store.getPhoto(1).status, "failed");
  assert.equal(store.skip(1), 1);
  assert.equal(store.getPhoto(1).status, "skipped");
});

test("claims a montage atomically and rolls back extras", (t) => {
  const store = createStore(t);
  store.addPhoto({
    driveFileId: "drive-a",
    driveName: "a.jpg",
    mimeType: "image/jpeg",
    localPath: "/tmp/a.jpg",
  });
  store.addPhoto({
    driveFileId: "drive-b",
    driveName: "b.jpg",
    mimeType: "image/jpeg",
    localPath: "/tmp/b.jpg",
  });

  const claimed = store.claimMontage(1, [2], "Two photos");
  assert.equal(claimed.primary.id, 1);
  assert.equal(claimed.extras[0].id, 2);
  assert.equal(claimed.extras[0].caption, "Two photos");
  assert.equal(store.getPhoto(1).status, "publishing");
  assert.equal(store.getPhoto(2).status, "publishing");
});

test("rolls back the primary photo if a montage extra is missing", (t) => {
  const store = createStore(t);
  store.addPhoto({
    driveFileId: "drive-solo",
    driveName: "solo.jpg",
    mimeType: "image/jpeg",
    localPath: "/tmp/solo.jpg",
  });
  assert.throws(() => store.claimMontage(1, [99], "Missing extra"), /no longer available/i);
  assert.equal(store.getPhoto(1).status, "pending");
});

test("lists photos from oldest capture date to newest", (t) => {
  const store = createStore(t);
  store.addPhoto({
    driveFileId: "new",
    driveName: "new.jpg",
    mimeType: "image/jpeg",
    localPath: "/tmp/new.jpg",
    takenAt: "2026-08-20T10:00:00.000Z",
  });
  store.addPhoto({
    driveFileId: "old",
    driveName: "old.jpg",
    mimeType: "image/jpeg",
    localPath: "/tmp/old.jpg",
    takenAt: "2026-06-01T08:00:00.000Z",
  });
  store.addPhoto({
    driveFileId: "mid",
    driveName: "mid.jpg",
    mimeType: "image/jpeg",
    localPath: "/tmp/mid.jpg",
    takenAt: "2026-07-15T12:00:00.000Z",
  });
  store.addPhoto({
    driveFileId: "undated",
    driveName: "undated.jpg",
    mimeType: "image/jpeg",
    localPath: "/tmp/undated.jpg",
  });

  assert.deepEqual(
    store.listPhotos().map((photo) => photo.drive_name),
    ["old.jpg", "mid.jpg", "new.jpg", "undated.jpg"],
  );
});

test("fills a missing capture date without overwriting an existing one", (t) => {
  const store = createStore(t);
  store.addPhoto({
    driveFileId: "dated",
    driveName: "dated.jpg",
    mimeType: "image/jpeg",
    localPath: "/tmp/dated.jpg",
    takenAt: "2024-01-01T00:00:00.000Z",
  });
  store.addPhoto({
    driveFileId: "blank",
    driveName: "blank.jpg",
    mimeType: "image/jpeg",
    localPath: "/tmp/blank.jpg",
  });
  store.fillCaptureMetadata(1, { takenAt: "2020-01-01T00:00:00.000Z" });
  store.fillCaptureMetadata(2, { takenAt: "2025-06-01T00:00:00.000Z" });
  assert.equal(store.getPhoto(1).taken_at, "2024-01-01T00:00:00.000Z");
  assert.equal(store.getPhoto(2).taken_at, "2025-06-01T00:00:00.000Z");
});

test("overwrites a capture date from the dashboard picker", (t) => {
  const store = createStore(t);
  store.addPhoto({
    driveFileId: "pick",
    driveName: "pick.jpg",
    mimeType: "image/jpeg",
    localPath: "/tmp/pick.jpg",
    takenAt: "2026-08-01T19:41:19.000Z",
  });
  assert.equal(store.setTakenAt(1, "2026-08-15T10:00:00.000Z"), 1);
  assert.equal(store.getPhoto(1).taken_at, "2026-08-15T10:00:00.000Z");
});

test("recovers jobs interrupted while publishing", (t) => {
  const store = createStore(t);
  store.addPhoto({
    driveFileId: "drive-3",
    driveName: "party.jpg",
    mimeType: "image/jpeg",
    localPath: "/tmp/party.jpg",
  });
  store.claimForPublishing(1, "Birthday");

  assert.equal(store.recoverInterruptedPublishes(), 1);
  assert.equal(store.getPhoto(1).status, "failed");
  assert.match(store.getPhoto(1).last_error, /verify Famileo/i);
});
