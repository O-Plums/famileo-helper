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
    famileoAuthStateFile: options.famileoAuthStateFile ?? authFile,
    syncDrive: options.syncDrive,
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
        lastGazetteAt: "2026-08-10T08:00:00.000Z",
        nextGazetteAt: "2026-09-07T06:00:00.000Z",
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

function headers(extra = {}) {
  return { ...extra };
}

test("renders the review dashboard with gazette status without login", async (t) => {
  const { baseUrl } = await withServer(t, async () => {});
  const response = await fetch(baseUrl);
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, /Légende/);
  assert.match(html, /lang-switch/);
  assert.match(html, /layout-options/);
  assert.match(html, /value="portrait"/);
  assert.match(html, /value="landscape"/);
  assert.match(html, /value="full_page"/);
  assert.match(html, /value="montage"/);
  assert.match(html, /disabled/);
  assert.match(html, /Pleine page/);
  assert.match(html, /🇫🇷/);
  assert.match(html, /🇬🇧/);
  assert.match(html, /Mimose Obach/);
  assert.match(html, /Paul Floren/);
  assert.match(html, /Marie-emmanuelle Miraglio/);
  assert.match(html, /&lt;family&gt;\.jpg/);
  assert.doesNotMatch(html, /<family>/);
  assert.match(html, /Actualiser/);
  assert.match(html, /type="datetime-local"/);
  assert.match(html, /min="/);
  assert.match(html, /max="/);
  assert.match(html, /action="\/drive\/refresh"/);
  assert.match(html, /\/photos\/1\/thumb/);
  assert.match(html, /id="montage-photos"/);
  assert.doesNotMatch(html, /class="montage-pick"/);
  assert.doesNotMatch(html, /\/photos\/1\/image"/);
});

test("serves a dashboard thumbnail for a photo", async (t) => {
  const { baseUrl } = await withServer(t, async () => {});
  const missing = await fetch(`${baseUrl}/photos/1/thumb`);
  assert.equal(missing.status, 200);
  assert.match(missing.headers.get("content-type") || "", /image\//);
});

test("switches dashboard language to English via query flag", async (t) => {
  const { baseUrl } = await withServer(t, async () => {});
  const response = await fetch(`${baseUrl}/?lang=en`, {
    headers: headers(),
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

  const page = await fetch(baseUrl, { headers: headers() });
  const html = await page.text();
  assert.match(html, /Gazettes pleines/);
  assert.match(html, /disabled/);

  const response = await fetch(`${baseUrl}/photos/1/publish`, {
    method: "POST",
    redirect: "manual",
    headers: headers({
      "content-type": "application/x-www-form-urlencoded",
      origin: baseUrl,
    }),
    body: new URLSearchParams({ caption: "Should be blocked" }),
  });
  assert.equal(response.status, 302);
  assert.match(response.headers.get("location") || "", /Quota%20Famileo/);
});

test("labels a blocked publish as session renewal when Famileo is unauthorized", async (t) => {
  const { baseUrl } = await withServer(
    t,
    async () => {
      throw new Error("should not publish");
    },
    async () => ({
      ok: false,
      error: 'Famileo GET /api/user/pad failed (401): {"error":{"code":401}}',
    }),
  );

  const page = await fetch(baseUrl, { headers: headers() });
  const html = await page.text();
  assert.match(html, /Session à renouveler/);
  assert.match(html, /data-blocked="true"/);
  assert.doesNotMatch(html, /Gazettes pleines/);
});

test("publishes a montage with extra photo ids", async (t) => {
  const calls = [];
  const { baseUrl, store } = await withServer(t, async (id, caption, options) => {
    calls.push({ id, caption, options });
  });
  store.addPhoto({
    driveFileId: "drive-web-2",
    driveName: "second.jpg",
    mimeType: "image/jpeg",
    localPath: "/tmp/second.jpg",
  });

  const page = await fetch(baseUrl, { headers: headers() });
  const html = await page.text();
  assert.match(html, /Ajouter une photo/);
  assert.match(html, /data-montage-preview/);
  assert.match(html, /photoMontageTemplateTwoImagesPortrait5050/);
  assert.doesNotMatch(html, /name="layout" value="montage" disabled/);
  assert.match(html, /id="montage-photos"/);
  assert.doesNotMatch(html, /data-montage-extra/);

  const body = new URLSearchParams({
    caption: "Two together",
    layout: "montage",
    extra_ids: "2",
    montage_template: "photoMontageTemplateTwoImagesPortrait5050",
  });
  const response = await fetch(`${baseUrl}/photos/1/publish`, {
    method: "POST",
    redirect: "manual",
    headers: headers({
      "content-type": "application/x-www-form-urlencoded",
      origin: baseUrl,
    }),
    body,
  });

  assert.equal(response.status, 302);
  assert.deepEqual(calls, [
    {
      id: 1,
      caption: "Two together",
      options: {
        layout: "portrait",
        extraIds: [2],
        montageTemplate: "photoMontageTemplateTwoImagesPortrait5050",
      },
    },
  ]);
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
    headers: headers({
      "content-type": "application/x-www-form-urlencoded",
      origin: baseUrl,
    }),
    body,
  });

  assert.equal(response.status, 302);
  assert.deepEqual(calls, [
    {
      id: 1,
      caption: "At the seaside",
      options: {
        layout: "landscape",
        extraIds: [],
        montageTemplate: undefined,
      },
    },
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
    headers: headers({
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
    headers: headers({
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
    headers: headers({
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

test("saves a photo date from the dashboard picker", async (t) => {
  const { store, baseUrl } = await withServer(t, async () => {});
  const response = await fetch(`${baseUrl}/photos/1/date`, {
    method: "POST",
    headers: headers({
      "content-type": "application/x-www-form-urlencoded",
      accept: "application/json",
      origin: baseUrl,
    }),
    body: new URLSearchParams({ taken_at: "2026-08-15T10:00" }),
  });
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.ok, true);
  assert.match(store.getPhoto(1).taken_at, /^2026-08-15T/);

  const rejected = await fetch(`${baseUrl}/photos/1/date`, {
    method: "POST",
    headers: headers({
      "content-type": "application/x-www-form-urlencoded",
      accept: "application/json",
      origin: baseUrl,
    }),
    body: new URLSearchParams({ taken_at: "2023-07-14T18:31" }),
  });
  assert.equal(rejected.status, 400);
});

test("forces a Drive refresh from the dashboard and reports imports", async (t) => {
  let calls = 0;
  const { baseUrl } = await withServer(t, async () => {}, null, {
    syncDrive: async () => {
      calls += 1;
      return { imported: 2, failed: 1, scanned: 10, skipped: 7, converted: 0 };
    },
  });

  const response = await fetch(`${baseUrl}/drive/refresh`, {
    method: "POST",
    redirect: "manual",
    headers: headers({
      "content-type": "application/x-www-form-urlencoded",
      origin: baseUrl,
    }),
    body: new URLSearchParams({ status: "pending", lang: "fr" }),
  });
  assert.equal(response.status, 302);
  assert.equal(calls, 1);
  const location = response.headers.get("location") || "";
  assert.match(location, /2%20nouvelles%20photos/);
  assert.match(location, /1%20%C3%A9chec/);
});
