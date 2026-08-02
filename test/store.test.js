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
