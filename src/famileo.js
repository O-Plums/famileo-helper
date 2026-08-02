import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

const BASE_URL = "https://www.famileo.com";
const PRESIGN_TYPE = "post.image";

function assertAuthState(authStateFile) {
  if (!fs.existsSync(authStateFile)) {
    throw new Error(
      `Famileo session missing at ${authStateFile}. Run: npm run famileo:login`,
    );
  }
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
    return await run({ browser, context, page, headers, request: context.request });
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
  { caption, imageKey, publishedAt, duplicatePadIds = [] },
) {
  const form = {
    text: caption.trim(),
    is_private: "false",
    is_mosaic_excluded: "false",
    is_full_page: "false",
    published_at: publishedAt || new Date().toISOString(),
    image: imageKey,
  };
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

/**
 * Publish one photo+caption using the saved Famileo browser session.
 * Posts to every configured gazette (default: Mimose, Paul, Marie-emmanuelle).
 */
export async function publishToFamileo(config, { localPath, caption, takenAt = null }) {
  if (!caption?.trim()) {
    throw new Error("Caption is required.");
  }
  if (!fs.existsSync(localPath)) {
    throw new Error(`Photo file not found: ${localPath}`);
  }

  return withFamileoContext(config, async ({ request, headers, page }) => {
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

      // Prefer EXIF capture time so Famileo shows the real photo date/hour.
      let publishedAt = takenAt;
      if (!publishedAt) {
        const { extractPhotoMetadata } = await import("./images.js");
        const metadata = await extractPhotoMetadata(localPath);
        publishedAt = metadata.takenAt;
      }
      publishedAt = publishedAt || new Date().toISOString();

      const imageKey = await uploadPostImage(request, headers, localPath);
      const results = [];

      // Prefer Famileo's native duplication when every target still has room:
      // one primary create + duplicate_options for the others.
      if (blocked.length === 0 && publishable.length > 1) {
        const [primary, ...rest] = publishable;
        const created = await createPostOnPad(request, headers, primary.padId, {
          caption,
          imageKey,
          publishedAt,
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
        results,
        partial: false,
      };
    } catch (error) {
      const screenshot = await captureFailure(page, config.artifactsDir, "publish-failed");
      error.message = `${error.message} (screenshot: ${screenshot})`;
      throw error;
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

