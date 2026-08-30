import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { CANVAS, getMontagePlan, normalizeMontageTemplate } from "./montage.js";

const BASE_URL = "https://www.famileo.com";
const PRESIGN_TYPE = "post.image";

/** Famileo crop ratios from their web editor. Export at photo resolution, not the 918px preview. */
const PRINT_MAX_EDGE = 4000;
const JPEG_EXPORT_QUALITY = 1;
const MONTAGE_SCALE = 3;

const LAYOUT_TARGETS = {
  portrait: {
    aspect: CANVAS.portrait.width / CANVAS.portrait.height,
  },
  full_page: {
    aspect: CANVAS.portrait.width / CANVAS.portrait.height,
  },
  landscape: {
    aspect: CANVAS.landscape.width / CANVAS.landscape.height,
  },
};

export const LAYOUT_OPTIONS = ["portrait", "landscape", "full_page"];

function parseDate(value) {
  if (!value) {
    return null;
  }
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function gazettePublishWindow({
  lastGazetteAt = null,
  nextGazetteAt = null,
  now = new Date(),
} = {}) {
  const nowDate = parseDate(now) || new Date();
  const last = parseDate(lastGazetteAt);
  const next = parseDate(nextGazetteAt);
  return {
    min: last
      ? new Date(last.getTime() + 60_000)
      : new Date(nowDate.getFullYear(), nowDate.getMonth(), 1, 0, 0, 1),
    max: next && next < nowDate ? next : nowDate,
  };
}

export function isInGazetteWindow(takenAt, window) {
  const date = parseDate(takenAt);
  return Boolean(date && window && date >= window.min && date <= window.max);
}

/**
 * Famileo only accepts dates after the last send and not in the future.
 * Older photos keep their day and hour in the current month
 * (14 juillet → 14 août). Days before the last send slide after it
 * (1 août → 11 août) so they stay distinct.
 */
export function clampPublishedAtToGazette(
  takenAt,
  { lastGazetteAt = null, nextGazetteAt = null, now = new Date() } = {},
) {
  const { min: earliest, max: latest } = gazettePublishWindow({
    lastGazetteAt,
    nextGazetteAt,
    now,
  });
  let date = parseDate(takenAt);

  if (!date) {
    return latest.toISOString();
  }

  if (
    date.getUTCFullYear() !== latest.getUTCFullYear() ||
    date.getUTCMonth() !== latest.getUTCMonth()
  ) {
    if (date < latest) {
      const shifted = new Date(
        Date.UTC(
          latest.getUTCFullYear(),
          latest.getUTCMonth(),
          date.getUTCDate(),
          date.getUTCHours(),
          date.getUTCMinutes(),
          date.getUTCSeconds(),
          date.getUTCMilliseconds(),
        ),
      );
      date =
        shifted.getUTCMonth() !== latest.getUTCMonth() || shifted > latest
          ? latest
          : shifted;
    } else {
      date = latest;
    }
  }

  if (date > latest) {
    date = latest;
  }

  if (date < earliest) {
    const slid = new Date(
      Date.UTC(
        earliest.getUTCFullYear(),
        earliest.getUTCMonth(),
        earliest.getUTCDate() + date.getUTCDate(),
        date.getUTCHours(),
        date.getUTCMinutes(),
        date.getUTCSeconds(),
        date.getUTCMilliseconds(),
      ),
    );
    if (slid.getUTCMonth() !== latest.getUTCMonth() || slid > latest) {
      date = latest;
    } else if (slid < earliest) {
      date = earliest;
    } else {
      date = slid;
    }
  }

  return date.toISOString();
}

export function normalizeLayout(value, fallback = "portrait") {
  const layout = String(value ?? "")
    .trim()
    .toLowerCase();
  return LAYOUT_OPTIONS.includes(layout) ? layout : fallback;
}

function assertAuthState(authStateFile) {
  if (!fs.existsSync(authStateFile)) {
    throw new Error(
      `Famileo session missing at ${authStateFile}. Run: npm run famileo:login`,
    );
  }
}

/** Playwright storageState shape (cookies required). */
export function isFamileoStorageState(value) {
  return (
    value &&
    typeof value === "object" &&
    Array.isArray(value.cookies) &&
    value.cookies.length > 0
  );
}

export function saveFamileoAuthState(authStateFile, state) {
  if (!isFamileoStorageState(state)) {
    throw new Error(
      "Fichier de session invalide (attendu: famileo-state.json de Playwright).",
    );
  }
  fs.mkdirSync(path.dirname(authStateFile), { recursive: true, mode: 0o700 });
  const tmp = `${authStateFile}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, {
    mode: 0o600,
  });
  fs.renameSync(tmp, authStateFile);
}

function readXsrfToken(cookies) {
  const match = cookies.find((cookie) => cookie.name === "XSRF-TOKEN");
  return match ? decodeURIComponent(match.value) : null;
}

const FAMILEO_ERROR_MESSAGES = {
  103: "Quota Famileo atteint pour cette gazette. Supprime des photos sur Famileo ou attends le prochain envoi.",
  104: "Date de publication Famileo invalide.",
  5110: "Quota pleine page Famileo atteint.",
};

function formatFamileoApiError(method, url, status, body) {
  if (body && typeof body === "object" && body.code != null) {
    const known = FAMILEO_ERROR_MESSAGES[body.code];
    if (known) {
      return known;
    }
    return `Famileo a refusé la publication (code ${body.code}): ${body.msg || JSON.stringify(body)}`;
  }
  const detail =
    typeof body === "object" ? JSON.stringify(body) : String(body ?? "").slice(0, 500);
  return `Famileo ${method} ${url} failed (${status}): ${detail}`;
}

async function apiRequest(request, method, url, options = {}) {
  const response = await request.fetch(url, {
    method,
    ...options,
  });
  const text = await response.text();
  let body = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  if (!response.ok()) {
    throw new Error(formatFamileoApiError(method, url, response.status(), body));
  }
  return body;
}

async function withFamileoContext(config, run) {
  assertAuthState(config.famileoAuthStateFile);
  fs.mkdirSync(config.artifactsDir, { recursive: true, mode: 0o700 });

  const browser = await chromium.launch({ headless: config.famileoHeadless });
  const context = await browser.newContext({
    storageState: config.famileoAuthStateFile,
    baseURL: BASE_URL,
    locale: "fr-FR",
  });
  const page = await context.newPage();

  try {
    const cookies = await context.cookies(BASE_URL);
    const xsrf = readXsrfToken(cookies);
    const headers = {
      Accept: "application/json",
      "X-Requested-With": "XMLHttpRequest",
    };
    if (xsrf) {
      headers["X-XSRF-TOKEN"] = xsrf;
    }
    const result = await run({
      browser,
      context,
      page,
      headers,
      request: context.request,
    });
    // Famileo may rotate cookies on each visit — keep the file fresh.
    try {
      await context.storageState({ path: config.famileoAuthStateFile });
      fs.chmodSync(config.famileoAuthStateFile, 0o600);
    } catch {
      // Non-fatal: publish/status already succeeded.
    }
    return result;
  } finally {
    await context.close();
    await browser.close();
  }
}

export async function dismissCookieBanner(page) {
  const candidates = [
    page.getByRole("button", { name: /ok pour moi/i }),
    page.getByRole("button", { name: /non merci/i }),
    page.locator("#tarteaucitronPersonalize2"),
    page.locator("#tarteaucitronAllDenied2"),
  ];
  for (const locator of candidates) {
    try {
      if (await locator.first().isVisible({ timeout: 1_500 })) {
        await locator.first().click({ timeout: 2_000 });
        return;
      }
    } catch {
      // Banner may already be gone.
    }
  }
}

/** Check Famileo's "Remember me" so the server issues a longer-lived cookie. */
export async function ensureRememberMe(page) {
  const candidates = [
    page.getByLabel(/se souvenir|remember me|rester connect/i),
    page.locator('input[name*="remember" i]'),
    page.locator('input[id*="remember" i]'),
    page.locator('input[type="checkbox"]').filter({ hasText: /se souvenir|remember/i }),
  ];
  for (const locator of candidates) {
    try {
      const box = locator.first();
      if (await box.isVisible({ timeout: 1_000 })) {
        if (!(await box.isChecked())) {
          await box.check({ force: true });
        }
        return true;
      }
    } catch {
      // Try next selector.
    }
  }
  return false;
}

export async function waitForAuthenticatedSession(page, wallUrl, timeoutMs = 10 * 60_000) {
  await page.waitForFunction(
    (target) => {
      const href = location.href;
      return (
        href.includes("/web-family") ||
        href.includes(target) ||
        href.includes("#/wall")
      ) && !href.includes("/login");
    },
    wallUrl,
    { timeout: timeoutMs },
  );
}

function normalizePadName(name = "") {
  return String(name).trim().toLowerCase().replaceAll(/\s+/g, " ");
}

async function listAccountPads(request, headers) {
  const payload = await apiRequest(request, "GET", "/api/user/pad", {
    headers,
    params: { include_subscription_when_no_manager: "true" },
  });
  const pads = payload?.pads ?? payload ?? [];
  if (!Array.isArray(pads) || pads.length === 0) {
    throw new Error("Aucun pad Famileo trouvé pour cette session.");
  }
  return pads;
}

function selectTargetPads(pads, padNames = []) {
  if (!padNames.length) {
    return { selected: [...pads], missing: [] };
  }
  const selected = [];
  const missing = [];
  for (const name of padNames) {
    const match = pads.find(
      (pad) => normalizePadName(pad.pad_name) === normalizePadName(name),
    );
    if (match) {
      selected.push(match);
    } else {
      missing.push(name);
    }
  }
  if (!selected.length) {
    throw new Error(
      `Aucune gazette Famileo ne correspond à: ${padNames.join(", ")}. Pads disponibles: ${pads
        .map((pad) => pad.pad_name)
        .join(", ")}`,
    );
  }
  return { selected, missing };
}

function summarizeBadge(pad, badge) {
  const used = Number(badge?.post_unit_quota?.used ?? 0);
  const limit = Number(
    badge?.post_unit_quota?.limit ?? badge?.post_count_limit ?? 30,
  );
  const remaining = Math.max(0, limit - used);
  const exceeded =
    Boolean(badge?.post_count_limit_exceeded) || remaining === 0;
  return {
    padId: pad.pad_id,
    padName: pad.pad_name ?? `Pad ${pad.pad_id}`,
    nextGazetteAt: pad.next_gazette_tz ?? null,
    lastGazetteAt: pad.last_gazette_date_tz ?? null,
    used,
    limit,
    remaining,
    exceeded,
    waitingPosts: badge?.gazette_waiting_post ?? null,
  };
}

export async function verifySession(config) {
  return withFamileoContext(config, async ({ request, headers, page }) => {
    await page.goto(config.famileoWallUrl, { waitUntil: "domcontentloaded" });
    await dismissCookieBanner(page);
    if (page.url().includes("/login")) {
      throw new Error("Saved Famileo session expired. Run npm run famileo:login again.");
    }
    const pads = await listAccountPads(request, headers);
    const { selected, missing } = selectTargetPads(pads, config.famileoPadNames);
    return {
      ok: true,
      padId: selected[0].pad_id,
      padName: selected[0].pad_name ?? null,
      padCount: selected.length,
      pads: selected.map((pad) => ({
        padId: pad.pad_id,
        padName: pad.pad_name,
      })),
      missing,
    };
  });
}

/**
 * Live Famileo gazette quota + pad info for the dashboard (all target gazettes).
 */
export async function fetchGazetteStatus(config) {
  return withFamileoContext(config, async ({ request, headers }) => {
    const pads = await listAccountPads(request, headers);
    const { selected, missing } = selectTargetPads(pads, config.famileoPadNames);
    const badgesPayload = await apiRequest(request, "GET", "/api/families/badges", {
      headers,
    });
    const badges = badgesPayload?.badges ?? [];
    const gazettes = selected.map((pad) => {
      const badge =
        badges.find((entry) => entry.pad_id === pad.pad_id) ?? null;
      return summarizeBadge(pad, badge);
    });

    const remaining = Math.min(...gazettes.map((gazette) => gazette.remaining));
    const publishable = gazettes.filter((gazette) => !gazette.exceeded);
    const full = gazettes.filter((gazette) => gazette.exceeded);
    const nextGazetteAt =
      gazettes
        .map((gazette) => gazette.nextGazetteAt)
        .filter(Boolean)
        .sort()[0] ?? null;

    return {
      ok: true,
      // Keep legacy single-pad fields for older UI bits / logs.
      padId: gazettes[0]?.padId ?? null,
      padName: gazettes.map((gazette) => gazette.padName).join(" · "),
      padCount: gazettes.length,
      nextGazetteAt,
      lastGazetteAt: gazettes[0]?.lastGazetteAt ?? null,
      used: gazettes.reduce((sum, gazette) => sum + gazette.used, 0),
      limit: gazettes.reduce((sum, gazette) => sum + gazette.limit, 0),
      remaining,
      exceeded: publishable.length === 0,
      publishableCount: publishable.length,
      fullCount: full.length,
      waitingPosts: gazettes[0]?.waitingPosts ?? null,
      gazettes,
      missingPadNames: missing,
      fetchedAt: new Date().toISOString(),
    };
  });
}

export function createGazetteStatusProvider(fetchStatus, { ttlMs = 60_000 } = {}) {
  let cache = null;
  let inflight = null;

  return async function getGazetteStatus({ force = false } = {}) {
    const now = Date.now();
    if (!force && cache && now - cache.cachedAt < ttlMs) {
      return cache.value;
    }
    if (!force && inflight) {
      return inflight;
    }
    inflight = (async () => {
      try {
        const value = await fetchStatus();
        cache = { value, cachedAt: Date.now() };
        return value;
      } catch (error) {
        const fallback = {
          ok: false,
          error: error.message || String(error),
          fetchedAt: new Date().toISOString(),
        };
        // Keep serving stale success briefly if refresh fails.
        if (cache?.value?.ok) {
          return { ...cache.value, refreshError: fallback.error };
        }
        return fallback;
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  };
}

async function resolvePadId(request, headers) {
  const pads = await listAccountPads(request, headers);
  return pads[0].pad_id;
}

async function createPostOnPad(
  request,
  headers,
  padId,
  {
    caption,
    imageKey,
    publishedAt,
    isFullPage = false,
    duplicatePadIds = [],
    montageLayoutKey = null,
  },
) {
  const form = {
    text: caption.trim(),
    is_private: "false",
    is_mosaic_excluded: "false",
    is_full_page: isFullPage ? "true" : "false",
    published_at: publishedAt || new Date().toISOString(),
    image: imageKey,
  };
  if (montageLayoutKey) {
    form.photo_montage_layout = montageLayoutKey;
  }
  if (duplicatePadIds.length) {
    form.duplicate_options = JSON.stringify(
      duplicatePadIds.map((id) => ({ pad_id: id })),
    );
  }

  const created = await apiRequest(
    request,
    "POST",
    `/api/families/${padId}/posts?return_validation_errors=1`,
    {
      headers,
      multipart: form,
    },
  );
  const familyPost = created?.familyPost ?? created;
  const reference = familyPost?.wall_post_id
    ? String(familyPost.wall_post_id)
    : null;
  if (!reference) {
    throw new Error(
      `Famileo did not confirm the new post. Response: ${JSON.stringify(created).slice(0, 400)}`,
    );
  }
  return { reference, familyPost };
}

async function cropImageForLayout(page, localPath, layout) {
  const target = LAYOUT_TARGETS[layout] ?? LAYOUT_TARGETS.portrait;
  const ext = path.extname(localPath).toLowerCase();
  const mimeType =
    ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
  const dataUrl = `data:${mimeType};base64,${fs.readFileSync(localPath).toString("base64")}`;

  const jpegBytes = await page.evaluate(
    async ({ dataUrl: src, aspect, maxEdge, quality }) => {
      const image = new Image();
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = () => reject(new Error("Could not decode image for crop"));
        image.src = src;
      });

      const width = image.naturalWidth;
      const height = image.naturalHeight;
      if (!width || !height) {
        throw new Error("Image has no dimensions");
      }

      let cropWidth;
      let cropHeight;
      let sx;
      let sy;
      if (width / height > aspect) {
        cropHeight = height;
        cropWidth = height * aspect;
        sx = (width - cropWidth) / 2;
        sy = 0;
      } else {
        cropWidth = width;
        cropHeight = width / aspect;
        sx = 0;
        sy = (height - cropHeight) / 2;
      }

      let outWidth = Math.round(cropWidth);
      let outHeight = Math.round(cropHeight);
      const longEdge = Math.max(outWidth, outHeight);
      if (longEdge > maxEdge) {
        const scale = maxEdge / longEdge;
        outWidth = Math.max(1, Math.round(outWidth * scale));
        outHeight = Math.max(1, Math.round(outHeight * scale));
      }

      const canvas = document.createElement("canvas");
      canvas.width = outWidth;
      canvas.height = outHeight;
      const context = canvas.getContext("2d");
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";
      context.drawImage(
        image,
        sx,
        sy,
        cropWidth,
        cropHeight,
        0,
        0,
        outWidth,
        outHeight,
      );

      const blob = await new Promise((resolve, reject) => {
        canvas.toBlob(
          (value) => (value ? resolve(value) : reject(new Error("Crop export failed"))),
          "image/jpeg",
          quality,
        );
      });
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    },
    {
      dataUrl,
      aspect: target.aspect,
      maxEdge: PRINT_MAX_EDGE,
      quality: JPEG_EXPORT_QUALITY,
    },
  );

  const outPath = path.join(
    path.dirname(localPath),
    `${path.basename(localPath, path.extname(localPath))}.${layout}.jpg`,
  );
  fs.writeFileSync(outPath, Buffer.from(jpegBytes), { mode: 0o600 });
  return outPath;
}

function imagePayload(localPath) {
  const ext = path.extname(localPath).toLowerCase();
  const mimeType =
    ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
  return {
    mimeType,
    dataUrl: `data:${mimeType};base64,${fs.readFileSync(localPath).toString("base64")}`,
  };
}

function scaleMontagePlan(plan, scale) {
  if (scale === 1) {
    return plan;
  }
  return {
    ...plan,
    width: Math.round(plan.width * scale),
    height: Math.round(plan.height * scale),
    gap: Math.max(1, Math.round(plan.gap * scale)),
    slots: plan.slots.map((slot) => ({
      ...slot,
      left: Math.round(slot.left * scale),
      top: Math.round(slot.top * scale),
      width: Math.round(slot.width * scale),
      height: Math.round(slot.height * scale),
    })),
  };
}

async function composeMontage(page, localPaths, template) {
  const plan = scaleMontagePlan(getMontagePlan(template), MONTAGE_SCALE);
  const images = localPaths.map((localPath) => imagePayload(localPath));
  const jpegBytes = await page.evaluate(
    async ({ images: sources, plan: layout, quality }) => {
      async function loadImage(src) {
        const image = new Image();
        await new Promise((resolve, reject) => {
          image.onload = resolve;
          image.onerror = () => reject(new Error("Could not decode montage image"));
          image.src = src;
        });
        return image;
      }

      function drawCover(context, image, dx, dy, dw, dh) {
        const width = image.naturalWidth;
        const height = image.naturalHeight;
        if (!width || !height) {
          throw new Error("Image has no dimensions");
        }
        const aspect = dw / dh;
        let cropWidth;
        let cropHeight;
        let sx;
        let sy;
        if (width / height > aspect) {
          cropHeight = height;
          cropWidth = height * aspect;
          sx = (width - cropWidth) / 2;
          sy = 0;
        } else {
          cropWidth = width;
          cropHeight = width / aspect;
          sx = 0;
          sy = (height - cropHeight) / 2;
        }
        context.drawImage(image, sx, sy, cropWidth, cropHeight, dx, dy, dw, dh);
      }

      const canvas = document.createElement("canvas");
      canvas.width = layout.width;
      canvas.height = layout.height;
      const context = canvas.getContext("2d");
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, layout.width, layout.height);

      for (const [index, source] of sources.entries()) {
        const slot = layout.slots[index];
        if (!slot) {
          continue;
        }
        const image = await loadImage(source.dataUrl);
        drawCover(context, image, slot.left, slot.top, slot.width, slot.height);
      }

      const blob = await new Promise((resolve, reject) => {
        canvas.toBlob(
          (value) => (value ? resolve(value) : reject(new Error("Montage export failed"))),
          "image/jpeg",
          quality,
        );
      });
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    },
    { images, plan, quality: JPEG_EXPORT_QUALITY },
  );

  const outPath = path.join(
    path.dirname(localPaths[0]),
    `${path.basename(localPaths[0], path.extname(localPaths[0]))}.montage.jpg`,
  );
  fs.writeFileSync(outPath, Buffer.from(jpegBytes), { mode: 0o600 });
  return outPath;
}

/**
 * Publish one photo+caption using the saved Famileo browser session.
 * Posts to every configured gazette (default: Dupont,Durand,Martin).
 *
 * @param {{ localPath: string, extraPaths?: string[], caption: string, takenAt?: string|null, layout?: string, montageTemplate?: string }} options
 */
export async function publishToFamileo(
  config,
  {
    localPath,
    extraPaths = [],
    caption,
    takenAt = null,
    layout = "portrait",
    montageTemplate = null,
  },
) {
  if (!caption?.trim()) {
    throw new Error("Caption is required.");
  }
  if (!fs.existsSync(localPath)) {
    throw new Error(`Photo file not found: ${localPath}`);
  }
  const montagePaths = [localPath, ...extraPaths];
  for (const extraPath of extraPaths) {
    if (!fs.existsSync(extraPath)) {
      throw new Error(`Photo file not found: ${extraPath}`);
    }
  }
  const template =
    extraPaths.length > 0
      ? normalizeMontageTemplate(montageTemplate, montagePaths.length)
      : null;
  if (extraPaths.length > 0 && !template) {
    throw new Error("Montage layout is invalid for this number of photos.");
  }

  const resolvedLayout = normalizeLayout(layout);
  const isFullPage = resolvedLayout === "full_page";
  const montageLayoutKey = template?.layoutKey ?? null;

  return withFamileoContext(config, async ({ request, headers, page }) => {
    let croppedPath = null;
    try {
      await page.goto(config.famileoWallUrl, { waitUntil: "domcontentloaded" });
      await dismissCookieBanner(page);
      if (page.url().includes("/login")) {
        throw new Error("Saved Famileo session expired. Run npm run famileo:login again.");
      }

      const pads = await listAccountPads(request, headers);
      const { selected, missing } = selectTargetPads(pads, config.famileoPadNames);
      if (missing.length) {
        throw new Error(
          `Gazettes introuvables sur le compte: ${missing.join(", ")}`,
        );
      }

      const badgesPayload = await apiRequest(request, "GET", "/api/families/badges", {
        headers,
      });
      const badges = badgesPayload?.badges ?? [];
      const targets = selected.map((pad) => {
        const badge = badges.find((entry) => entry.pad_id === pad.pad_id) ?? null;
        return summarizeBadge(pad, badge);
      });
      const publishable = targets.filter((gazette) => !gazette.exceeded);
      const blocked = targets.filter((gazette) => gazette.exceeded);

      if (!publishable.length) {
        throw new Error(
          `Quota atteint sur les ${targets.length} gazettes (${targets
            .map((gazette) => gazette.padName)
            .join(", ")}). Supprime des photos sur Famileo ou attends le prochain envoi.`,
        );
      }

      // Prefer EXIF time of day, but stay inside the current gazette window.
      let publishedAt = takenAt;
      if (!publishedAt) {
        const { extractPhotoMetadata } = await import("./images.js");
        const metadata = await extractPhotoMetadata(localPath);
        publishedAt = metadata.takenAt;
      }
      publishedAt = clampPublishedAtToGazette(publishedAt, {
        lastGazetteAt:
          publishable
            .map((gazette) => gazette.lastGazetteAt)
            .filter(Boolean)
            .sort()
            .at(-1) ?? null,
        nextGazetteAt:
          publishable
            .map((gazette) => gazette.nextGazetteAt)
            .filter(Boolean)
            .sort()[0] ?? null,
      });

      croppedPath = template
        ? await composeMontage(page, montagePaths, template)
        : await cropImageForLayout(page, localPath, resolvedLayout);
      const imageKey = await uploadPostImage(request, headers, croppedPath);
      const results = [];

      // Prefer Famileo's native duplication when every target still has room:
      // one primary create + duplicate_options for the others.
      if (blocked.length === 0 && publishable.length > 1) {
        const [primary, ...rest] = publishable;
        const created = await createPostOnPad(request, headers, primary.padId, {
          caption,
          imageKey,
          publishedAt,
          isFullPage,
          montageLayoutKey,
          duplicatePadIds: rest.map((gazette) => gazette.padId),
        });
        for (const gazette of publishable) {
          results.push({
            padId: gazette.padId,
            padName: gazette.padName,
            ok: true,
            reference: created.reference,
            duplicated: gazette.padId !== primary.padId,
          });
        }
      } else {
        for (const gazette of publishable) {
          try {
            const created = await createPostOnPad(request, headers, gazette.padId, {
              caption,
              imageKey,
              publishedAt,
              isFullPage,
              montageLayoutKey,
            });
            results.push({
              padId: gazette.padId,
              padName: gazette.padName,
              ok: true,
              reference: created.reference,
            });
          } catch (error) {
            results.push({
              padId: gazette.padId,
              padName: gazette.padName,
              ok: false,
              error: error.message || String(error),
            });
          }
        }
        for (const gazette of blocked) {
          results.push({
            padId: gazette.padId,
            padName: gazette.padName,
            ok: false,
            skippedQuota: true,
            error: "Quota Famileo atteint",
          });
        }
      }

      const successes = results.filter((result) => result.ok);
      if (!successes.length) {
        throw new Error(
          results
            .map((result) => `${result.padName}: ${result.error || "échec"}`)
            .join(" · "),
        );
      }

      const failures = results.filter((result) => !result.ok);
      const reference = successes
        .map((result) => `${result.padName}#${result.reference}`)
        .join(", ");

      if (failures.length) {
        const detail = failures
          .map((result) => `${result.padName} (${result.error})`)
          .join(", ");
        return {
          reference,
          padId: successes[0].padId,
          imageKey,
          publishedAt,
          layout: resolvedLayout,
          results,
          partial: true,
          warning: `Publié sur ${successes.length}/${results.length} gazettes. Échecs: ${detail}`,
        };
      }

      return {
        reference,
        padId: successes[0].padId,
        imageKey,
        publishedAt,
        layout: resolvedLayout,
        results,
        partial: false,
      };
    } catch (error) {
      const screenshot = await captureFailure(page, config.artifactsDir, "publish-failed");
      error.message = `${error.message} (screenshot: ${screenshot})`;
      throw error;
    } finally {
      if (croppedPath && croppedPath !== localPath) {
        try {
          fs.rmSync(croppedPath, { force: true });
        } catch {
          // Temp crop cleanup is best-effort.
        }
      }
    }
  });
}

async function uploadPostImage(request, headers, imagePath) {
  const mimeType =
    path.extname(imagePath).toLowerCase() === ".png"
      ? "image/png"
      : path.extname(imagePath).toLowerCase() === ".webp"
        ? "image/webp"
        : "image/jpeg";
  const filename = path.basename(imagePath);
  const bytes = fs.readFileSync(imagePath);

  const signed = await apiRequest(request, "POST", "/api/v1/presigned_urls", {
    headers: {
      ...headers,
      "Content-Type": "application/json",
    },
    data: { type: PRESIGN_TYPE },
  });

  if (!signed?.form?.attributes?.action || !signed?.form?.inputs) {
    throw new Error("Famileo presigned upload response was incomplete.");
  }

  const multipart = {
    ...signed.form.inputs,
    "Content-Type": mimeType,
    "X-Amz-Meta-Filename": filename,
    file: {
      name: filename,
      mimeType,
      buffer: bytes,
    },
  };

  const uploadResponse = await request.post(signed.form.attributes.action, {
    multipart,
    timeout: 120_000,
  });
  if (!uploadResponse.ok()) {
    throw new Error(
      `Image upload to Famileo storage failed (${uploadResponse.status()}).`,
    );
  }

  const key = signed.form.inputs.key;
  if (!key) {
    throw new Error("Famileo did not return an uploaded image key.");
  }
  return key;
}

async function captureFailure(page, artifactsDir, label) {
  const stamp = new Date().toISOString().replaceAll(":", "-");
  const screenshotPath = path.join(artifactsDir, `${stamp}-${label}.png`);
  try {
    await page.screenshot({ path: screenshotPath, fullPage: true });
  } catch {
    // Ignore screenshot failures during teardown.
  }
  return screenshotPath;
}

