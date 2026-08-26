import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createPublisher } from "../src/publisher.js";
import { PhotoStore } from "../src/store.js";

function createStore(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "famileo-pub-"));
  const image = path.join(directory, "photo.jpg");
  fs.writeFileSync(image, "jpeg-bytes");
  const store = new PhotoStore(path.join(directory, "test.db"));
  store.addPhoto({
    driveFileId: "drive-pub",
    driveName: "photo.jpg",
    mimeType: "image/jpeg",
    localPath: image,
  });
  t.after(() => {
    store.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return store;
}

test("publishes once and blocks concurrent publishes", async (t) => {
  const store = createStore(t);
  let releases;
  const gate = new Promise((resolve) => {
    releases = resolve;
  });
  let calls = 0;

  const publisher = createPublisher({
    store,
    config: {},
    publishToFamileo: async () => {
      calls += 1;
      await gate;
      return { reference: "wall-42" };
    },
  });

  const first = publisher.publishPhoto(1, "Hello family");
  await assert.rejects(
    () => publisher.publishPhoto(1, "Second click"),
    /already being published/i,
  );
  releases();
  await first;

  assert.equal(calls, 1);
  assert.equal(store.getPhoto(1).status, "published");
  assert.equal(store.getPhoto(1).famileo_reference, "wall-42");
});

test("marks failed when Famileo publish throws", async (t) => {
  const store = createStore(t);
  const publisher = createPublisher({
    store,
    config: {},
    publishToFamileo: async () => {
      throw new Error("upload refused");
    },
  });

  await assert.rejects(
    () => publisher.publishPhoto(1, "Try again later"),
    /upload refused/i,
  );
  assert.equal(store.getPhoto(1).status, "failed");
  assert.match(store.getPhoto(1).last_error, /upload refused/);
});

test("requires caption before claiming", async (t) => {
  const store = createStore(t);
  const publisher = createPublisher({
    store,
    config: {},
    publishToFamileo: async () => ({ reference: "x" }),
  });
  await assert.rejects(() => publisher.publishPhoto(1, "  "), /caption/i);
  assert.equal(store.getPhoto(1).status, "pending");
});

test("forwards montage extras to Famileo publisher", async (t) => {
  const store = createStore(t);
  store.addPhoto({
    driveFileId: "drive-pub-2",
    driveName: "other.jpg",
    mimeType: "image/jpeg",
    localPath: "/tmp/other.jpg",
  });
  let received = null;
  const publisher = createPublisher({
    store,
    config: {},
    publishToFamileo: async (_config, options) => {
      received = options;
      return { reference: "montage-1" };
    },
  });

  await publisher.publishPhoto(1, "Weekend", {
    layout: "portrait",
    extraIds: [2],
    montageTemplate: "photoMontageTemplateTwoImagesPortrait5050",
  });

  assert.equal(received.extraPaths.length, 1);
  assert.equal(
    received.montageTemplate,
    "photoMontageTemplateTwoImagesPortrait5050",
  );
  assert.equal(store.getPhoto(1).status, "published");
  assert.equal(store.getPhoto(2).status, "published");
});

test("forwards layout option to Famileo publisher", async (t) => {
  const store = createStore(t);
  let received = null;
  const publisher = createPublisher({
    store,
    config: {},
    publishToFamileo: async (_config, options) => {
      received = options;
      return { reference: "layout-1" };
    },
  });

  await publisher.publishPhoto(1, "Portrait please", { layout: "full_page" });
  assert.equal(received.layout, "full_page");
  assert.equal(store.getPhoto(1).status, "published");
});
