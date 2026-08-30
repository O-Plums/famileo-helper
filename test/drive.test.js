import assert from "node:assert/strict";
import test from "node:test";
import {
  isDriveImageCandidate,
  isHeicLike,
} from "../src/images.js";
import { importNewDrivePhotos, listFolderImages } from "../src/drive.js";

test("lists every page and keeps images including mislabeled HEIC", async () => {
  const calls = [];
  const drive = {
    files: {
      list: async (options) => {
        calls.push(options);
        if (!options.pageToken) {
          return {
            data: {
              nextPageToken: "page-2",
              files: [
                { id: "1", name: "photo.jpg", mimeType: "image/jpeg" },
                { id: "2", name: "notes.txt", mimeType: "text/plain" },
                {
                  id: "4",
                  name: "iphone.HEIC",
                  mimeType: "application/octet-stream",
                },
              ],
            },
          };
        }
        return {
          data: {
            files: [{ id: "3", name: "scan.png", mimeType: "image/png" }],
          },
        };
      },
    },
  };

  const files = await listFolderImages(drive, "folder-id");

  assert.deepEqual(
    files.map((file) => file.id),
    ["1", "4", "3"],
  );
  assert.equal(calls.length, 2);
  assert.match(calls[0].fields, /imageMediaMetadata\(time\)/);
});

test("detects Apple HEIC by extension and mime", () => {
  assert.equal(isHeicLike({ name: "IMG_001.HEIC", mimeType: "" }), true);
  assert.equal(isHeicLike({ name: "x.jpg", mimeType: "image/heic" }), true);
  assert.equal(isHeicLike({ name: "x.jpg", mimeType: "image/jpeg" }), false);
  assert.equal(
    isDriveImageCandidate({
      name: "IMG.HEIC",
      mimeType: "application/octet-stream",
    }),
    true,
  );
});

test("importNewDrivePhotos reports poll stats", async () => {
  const store = {
    getPhotoByDriveFileId(id) {
      if (id !== "known") {
        return null;
      }
      return {
        id: 1,
        drive_file_id: "known",
        drive_name: "old.jpg",
        local_path: process.execPath,
      };
    },
    findPhotosByDriveName() {
      return [];
    },
    replacePhotoFile() {
      return 0;
    },
    removePhoto() {
      return 0;
    },
    addPhoto() {
      return true;
    },
    listPhotos() {
      return [];
    },
    fillCaptureMetadata() {
      return 0;
    },
  };
  const drive = {
    files: {
      list: async () => ({
        data: {
          files: [
            { id: "known", name: "old.jpg", mimeType: "image/jpeg" },
            { id: "new", name: "new.jpg", mimeType: "image/jpeg" },
            { id: "doc", name: "a.txt", mimeType: "text/plain" },
          ],
        },
      }),
      get: async () => {
        throw new Error("download should be mocked in this unit test path");
      },
    },
  };

  const result = await importNewDrivePhotos({
    drive,
    folderId: "folder",
    inboxDir: "/tmp",
    store,
    logger: { info() {}, error() {} },
  });

  assert.equal(result.scanned, 2);
  assert.equal(result.skipped, 1);
  assert.equal(result.imported, 0);
  assert.equal(result.failed, 1);
  assert.equal(result.converted, 0);
  assert.ok(result.durationMs >= 0);
});
