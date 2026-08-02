import assert from "node:assert/strict";
import test from "node:test";
import { createPublisher } from "../src/publisher.js";

test("isBusy reflects the active publish slot", async () => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const publisher = createPublisher({
    store: {
      claimForPublishing() {
        return {
          id: 9,
          caption: "Busy check",
          local_path: "/tmp/x.jpg",
        };
      },
      markPublished() {
        return 1;
      },
      markFailed() {
        return 1;
      },
    },
    config: {},
    publishToFamileo: async () => {
      await gate;
      return { reference: "1" };
    },
  });

  assert.equal(publisher.isBusy(), false);
  const job = publisher.publishPhoto(9, "Busy check");
  assert.equal(publisher.isBusy(), true);
  release();
  await job;
  assert.equal(publisher.isBusy(), false);
});
