import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { PhotoStore } from "../src/store.js";
import { createWebApp } from "../src/web.js";

async function withServer(t, publishPhoto, getGazetteStatus, options = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "famileo-web-"));
  const image = path.join(directory, "photo.jpg");
  fs.writeFileSync(image, "fake image");
  const store = new PhotoStore(path.join(directory, "test.db"));
  store.addPhoto({
    driveFileId: "drive-web",
    driveName: "<family>.jpg",
    mimeType: "image/jpeg",
    localPath: image,
  });
  const authFile = path.join(directory, "auth", "famileo-state.json");
  const app = createWebApp({
    store,
    publishPhoto,
    username: "family",
    password: "secret",
    famileoAuthStateFile: options.famileoAuthStateFile ?? authFile,
    getGazetteStatus:
      getGazetteStatus ||
      (async () => ({
        ok: true,
        padName: "Mimose · Paul · Marie-emmanuelle",
        used: 30,
        limit: 84,
        remaining: 18,
        exceeded: false,
        publishableCount: 3,
        fullCount: 0,
        waitingPosts: 10,
        nextGazetteAt: "2026-08-10T00:00:00+02:00",
        gazettes: [
          {
            padName: "Mimose Obach",
            used: 10,
            limit: 28,
            remaining: 18,
            exceeded: false,
          },
          {
            padName: "Paul Floren",
            used: 10,
            limit: 28,
            remaining: 18,
            exceeded: false,
          },
          {
            padName: "Marie-emmanuelle Miraglio",
            used: 10,
            limit: 28,
            remaining: 18,
            exceeded: false,
          },
        ],
        fetchedAt: new Date().toISOString(),
      })),
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    store.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return { store, baseUrl: `http://127.0.0.1:${port}`, authFile, directory };
}

function authHeaders(extra = {}) {
  return {
    authorization: `Basic ${Buffer.from("family:secret").toString("base64")}`,
    ...extra,
  };
}

test("protects and renders the review dashboard with gazette status", async (t) => {
  const { baseUrl } = await withServer(t, async () => {});
  const unauthorized = await fetch(baseUrl);
  assert.equal(unauthorized.status, 401);

  const response = await fetch(baseUrl, { headers: authHeaders() });
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, /Légende/);
  assert.match(html, /lang-switch/);
  assert.match(html, /layout-options/);
  assert.match(html, /value="portrait"/);
  assert.match(html, /value="landscape"/);
  assert.match(html, /value="full_page"/);
  assert.match(html, /Pleine page/);
  assert.match(html, /🇫🇷/);
  assert.match(html, /🇬🇧/);
  assert.match(html, /Mimose Obach/);
  assert.match(html, /Paul Floren/);
  assert.match(html, /Marie-emmanuelle Miraglio/);
  assert.match(html, /&lt;family&gt;\.jpg/);
  assert.doesNotMatch(html, /<family>/);
});

test("switches dashboard language to English via query flag", async (t) => {
  const { baseUrl } = await withServer(t, async () => {});
  const response = await fetch(`${baseUrl}/?lang=en`, {
    headers: authHeaders(),
  });
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, /html lang="en"/);
  assert.match(html, /Caption/);
  assert.match(html, /Publish/);
  assert.match(response.headers.get("set-cookie") || "", /ui_lang=en/);
});

test("disables publish when Famileo quota is full", async (t) => {
  const { baseUrl } = await withServer(
    t,
    async () => {
      throw new Error("should not publish");
    },
    async () => ({
      ok: true,
      padName: "Mimose · Paul · Marie-emmanuelle",
      used: 84,
      limit: 84,
      remaining: 0,
      exceeded: true,
      publishableCount: 0,
      fullCount: 3,
      gazettes: [
        { padName: "Mimose Obach", used: 28, limit: 28, remaining: 0, exceeded: true },
        { padName: "Paul Floren", used: 28, limit: 28, remaining: 0, exceeded: true },
        {
          padName: "Marie-emmanuelle Miraglio",
          used: 28,
          limit: 28,
          remaining: 0,
          exceeded: true,
        },
      ],
      fetchedAt: new Date().toISOString(),
    }),
  );

  const page = await fetch(baseUrl, { headers: authHeaders() });
  const html = await page.text();
  assert.match(html, /Gazettes pleines/);
  assert.match(html, /disabled/);

  const response = await fetch(`${baseUrl}/photos/1/publish`, {
    method: "POST",
    redirect: "manual",
    headers: authHeaders({
      "content-type": "application/x-www-form-urlencoded",
      origin: baseUrl,
    }),
    body: new URLSearchParams({ caption: "Should be blocked" }),
  });
  assert.equal(response.status, 302);
  assert.match(response.headers.get("location") || "", /Quota%20Famileo/);
});

test("publishes once through the injected publisher", async (t) => {
  const calls = [];
  const { baseUrl } = await withServer(t, async (id, caption, options) => {
    calls.push({ id, caption, options });
  });
  const body = new URLSearchParams({
    caption: "At the seaside",
    layout: "landscape",
  });
  const response = await fetch(`${baseUrl}/photos/1/publish`, {
    method: "POST",
    redirect: "manual",
    headers: authHeaders({
      "content-type": "application/x-www-form-urlencoded",
      origin: baseUrl,
    }),
    body,
  });

  assert.equal(response.status, 302);
  assert.deepEqual(calls, [
    { id: 1, caption: "At the seaside", options: { layout: "landscape" } },
  ]);
});

test("publish tolerates Origin null without crashing", async (t) => {
  const calls = [];
  const { baseUrl } = await withServer(t, async (id, caption) => {
    calls.push({ id, caption });
  });
  const response = await fetch(`${baseUrl}/photos/1/publish`, {
    method: "POST",
    redirect: "manual",
    headers: authHeaders({
      "content-type": "application/x-www-form-urlencoded",
      origin: "null",
      referer: `${baseUrl}/`,
    }),
    body: new URLSearchParams({ caption: "Origin null case" }),
  });

  assert.equal(response.status, 302);
  assert.deepEqual(calls, [{ id: 1, caption: "Origin null case" }]);
});

test("accepts a Famileo session upload from the dashboard", async (t) => {
  let forced = false;
  const { baseUrl, authFile } = await withServer(
    t,
    async () => {},
    async ({ force } = {}) => {
      if (force) {
        forced = true;
      }
      return {
        ok: true,
        publishableCount: 1,
        padCount: 1,
        gazettes: [],
        fetchedAt: new Date().toISOString(),
      };
    },
  );

  const bad = await fetch(`${baseUrl}/famileo/session`, {
    method: "POST",
    headers: authHeaders({
      "content-type": "application/json",
      origin: baseUrl,
    }),
    body: JSON.stringify({ nope: true }),
  });
  assert.equal(bad.status, 400);

  const state = {
    cookies: [
      {
        name: "XSRF-TOKEN",
        value: "abc",
        domain: ".famileo.com",
        path: "/",
      },
    ],
    origins: [],
  };
  const ok = await fetch(`${baseUrl}/famileo/session`, {
    method: "POST",
    headers: authHeaders({
      "content-type": "application/json",
      origin: baseUrl,
    }),
    body: JSON.stringify(state),
  });
  const payload = await ok.json();
  assert.equal(ok.status, 200);
  assert.equal(payload.ok, true);
  assert.equal(forced, true);
  assert.equal(fs.existsSync(authFile), true);
  assert.match(fs.readFileSync(authFile, "utf8"), /XSRF-TOKEN/);
});
