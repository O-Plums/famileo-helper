import assert from "node:assert/strict";
import test from "node:test";
import { createGazetteStatusProvider } from "../src/famileo.js";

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
