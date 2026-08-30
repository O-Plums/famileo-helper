import assert from "node:assert/strict";
import test from "node:test";
import {
  clampPublishedAtToGazette,
  createGazetteStatusProvider,
  gazettePublishWindow,
  isInGazetteWindow,
} from "../src/famileo.js";

test("caches gazette status and can force refresh", async () => {
  let calls = 0;
  const getStatus = createGazetteStatusProvider(
    async () => {
      calls += 1;
      return { ok: true, used: calls, limit: 28, remaining: 28 - calls };
    },
    { ttlMs: 60_000 },
  );

  const first = await getStatus();
  const second = await getStatus();
  assert.equal(calls, 1);
  assert.equal(first.used, 1);
  assert.equal(second.used, 1);

  const third = await getStatus({ force: true });
  assert.equal(calls, 2);
  assert.equal(third.used, 2);
});

test("keeps last good status when refresh fails", async () => {
  let fail = false;
  const getStatus = createGazetteStatusProvider(
    async () => {
      if (fail) {
        throw new Error("offline");
      }
      return { ok: true, used: 5, limit: 28, remaining: 23 };
    },
    { ttlMs: 1 },
  );

  await getStatus();
  await new Promise((resolve) => setTimeout(resolve, 5));
  fail = true;
  const stale = await getStatus({ force: true });
  assert.equal(stale.ok, true);
  assert.equal(stale.used, 5);
  assert.match(stale.refreshError, /offline/);
});

test("keeps the photo day when it is still inside the gazette window", () => {
  const now = "2026-08-30T19:00:00.000Z";
  const lastGazetteAt = "2026-08-10T08:00:00.000Z";
  const nextGazetteAt = "2026-09-07T06:00:00.000Z";
  const options = { lastGazetteAt, nextGazetteAt, now };

  assert.equal(
    clampPublishedAtToGazette("2023-07-14T16:31:38.000Z", options),
    "2026-08-14T16:31:38.000Z",
  );
  assert.equal(
    clampPublishedAtToGazette("2026-08-01T19:41:19.000Z", options),
    "2026-08-11T19:41:19.000Z",
  );
  assert.equal(
    clampPublishedAtToGazette("2026-08-05T10:43:08.000Z", options),
    "2026-08-15T10:43:08.000Z",
  );
  assert.equal(
    clampPublishedAtToGazette("2026-08-19T15:21:06.000Z", options),
    "2026-08-19T15:21:06.000Z",
  );
  assert.equal(
    clampPublishedAtToGazette("2026-12-01T00:00:00.000Z", options),
    now,
  );
  assert.equal(clampPublishedAtToGazette(null, options), now);

  const window = gazettePublishWindow(options);
  assert.equal(isInGazetteWindow("2026-08-01T19:41:19.000Z", window), false);
  assert.equal(isInGazetteWindow("2026-08-19T15:21:06.000Z", window), true);
  assert.equal(isInGazetteWindow("2026-12-01T00:00:00.000Z", window), false);
});
