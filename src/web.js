import fs from "node:fs";
import path from "node:path";
import express from "express";
import {
  gazettePublishWindow,
  isInGazetteWindow,
  normalizeLayout,
  saveFamileoAuthState,
} from "./famileo.js";
import { localeFor, normalizeLang, statusLabels, t } from "./i18n.js";
import { ensureThumb } from "./images.js";
import {
  MAX_MONTAGE_PHOTOS,
  MIN_MONTAGE_PHOTOS,
  MONTAGE_TEMPLATES,
  normalizeMontageTemplate,
  parseExtraIds,
} from "./montage.js";

const DEV_RELOAD_SCRIPT = `(() => {
  let reloading = false;
  const reload = () => {
    if (reloading) return;
    reloading = true;
    location.reload();
  };
  const connect = () => {
    const events = new EventSource("/__dev/events");
    events.onmessage = (event) => {
      if (event.data === "reload") reload();
    };
    events.onerror = () => {
      events.close();
      setTimeout(() => {
        fetch("/health", { cache: "no-store" })
          .then((response) => {
            if (response.ok) reload();
            else connect();
          })
          .catch(connect);
      }, 800);
    };
  };
  connect();
})();`;

function escapeHtml(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function parseCookies(header = "") {
  const out = {};
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) {
      continue;
    }
    const eq = trimmed.indexOf("=");
    if (eq === -1) {
      continue;
    }
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    try {
      out[key] = decodeURIComponent(value);
    } catch {
      out[key] = value;
    }
  }
  return out;
}

function resolveLang(request, defaultLang = "fr") {
  const queryLang = normalizeLang(request.query?.lang, "");
  if (queryLang) {
    return queryLang;
  }
  const cookieLang = normalizeLang(
    parseCookies(request.get("cookie")).ui_lang,
    "",
  );
  if (cookieLang) {
    return cookieLang;
  }
  return normalizeLang(defaultLang, "fr");
}

function hostsMatch(candidate, hostHeader) {
  if (!candidate || !hostHeader) {
    return false;
  }
  try {
    if (candidate === "null") {
      return false;
    }
    return new URL(candidate).host === hostHeader;
  } catch {
    return false;
  }
}

function sameOriginForWrites(defaultLang) {
  return (request, response, next) => {
    if (request.method === "GET" || request.method === "HEAD") {
      return next();
    }

    const host = request.get("host");
    const origin = request.get("origin");
    const referer = request.get("referer");
    const lang = resolveLang(request, defaultLang);
    const denied = t(lang, "crossOriginDenied");

    if (!origin) {
      if (!referer || hostsMatch(referer, host)) {
        return next();
      }
      return response.status(403).send(denied);
    }

    if (hostsMatch(origin, host)) {
      return next();
    }

    if (origin === "null") {
      if (!referer || hostsMatch(referer, host)) {
        return next();
      }
    }

    return response.status(403).send(denied);
  };
}

function formatDate(value, lang) {
  if (!value) {
    return null;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return new Intl.DateTimeFormat(localeFor(lang), {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
}

function toDatetimeLocalValue(value) {
  if (!value) {
    return "";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const pad = (number) => String(number).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromDatetimeLocalValue(value) {
  if (!value) {
    return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function clampDateToWindow(value, window) {
  const date = value ? new Date(value) : window.max;
  if (Number.isNaN(date.getTime()) || date < window.min) {
    return window.min;
  }
  if (date > window.max) {
    return window.max;
  }
  return date;
}

function formatDateTime(value, lang) {
  if (!value) {
    return null;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return new Intl.DateTimeFormat(localeFor(lang), {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function daysUntil(value) {
  if (!value) {
    return null;
  }
  const target = new Date(value);
  if (Number.isNaN(target.getTime())) {
    return null;
  }
  const now = new Date();
  const diff = target.getTime() - now.getTime();
  return Math.ceil(diff / (1000 * 60 * 60 * 24));
}

function driveRefreshMessage(result, lang) {
  const imported = result?.imported ?? 0;
  const failed = result?.failed ?? 0;
  const importedLabel =
    imported === 1
      ? t(lang, "driveRefreshOne")
      : imported > 1
        ? t(lang, "driveRefreshMany", { n: imported })
        : t(lang, "driveRefreshNone");
  if (failed <= 0) {
    return importedLabel;
  }
  const fails = t(lang, "driveRefreshFails", { n: failed });
  return imported > 0 ? `${importedLabel} ${fails}` : fails;
}

function shortPadNames(gazettes = []) {
  return gazettes.map((gazette) => gazette.padName.split(/\s+/)[0]).filter(Boolean);
}

function langSwitcher(lang, selectedStatus) {
  const statusQuery = selectedStatus
    ? `status=${encodeURIComponent(selectedStatus)}&`
    : "";
  return `
    <nav class="lang-switch" aria-label="${escapeHtml(t(lang, "langSwitchAria"))}">
      <a class="lang-switch__btn ${lang === "fr" ? "lang-switch__btn--active" : ""}"
        href="/?${statusQuery}lang=fr" hreflang="fr" title="${escapeHtml(t(lang, "langFr"))}"
        aria-label="${escapeHtml(t(lang, "langFr"))}" ${lang === "fr" ? 'aria-current="true"' : ""}><span aria-hidden="true">🇫🇷</span></a>
      <a class="lang-switch__btn ${lang === "en" ? "lang-switch__btn--active" : ""}"
        href="/?${statusQuery}lang=en" hreflang="en" title="${escapeHtml(t(lang, "langEn"))}"
        aria-label="${escapeHtml(t(lang, "langEn"))}" ${lang === "en" ? 'aria-current="true"' : ""}><span aria-hidden="true">🇬🇧</span></a>
    </nav>`;
}

function sessionUploadMarkup(lang, { emphasize = false } = {}) {
  const body = `
    <div class="session-upload" data-session-upload>
      <p class="session-upload__label">${escapeHtml(t(lang, "sessionUploadLabel"))}</p>
      <label class="button button--quiet session-upload__btn">
        ${escapeHtml(t(lang, "sessionUploadButton"))}
        <input type="file" accept="application/json,.json" data-session-file hidden>
      </label>
      <p class="gazette__hint">${t(lang, "sessionLoginHint")}</p>
      <p class="session-upload__status" data-session-status hidden></p>
    </div>`;
  if (!emphasize) {
    return `
      <details class="session-renew">
        <summary>${escapeHtml(t(lang, "sessionRenewDetails"))}</summary>
        ${body}
      </details>`;
  }
  return body;
}

function gazettePanel(status, lang) {
  if (!status) {
    return `
      <section class="gazette" aria-label="${escapeHtml(t(lang, "gazetteAria"))}">
        <p class="gazette__hint">${escapeHtml(t(lang, "gazetteUnavailable"))}</p>
        ${sessionUploadMarkup(lang, { emphasize: true })}
      </section>`;
  }

  if (!status.ok) {
    return `
      <section class="gazette gazette--warn" aria-label="${escapeHtml(t(lang, "gazetteAria"))}">
        <h2>${escapeHtml(t(lang, "sessionRenew"))}</h2>
        <p class="gazette__hint">${escapeHtml(status.error || t(lang, "sessionImpossible"))}</p>
        ${sessionUploadMarkup(lang, { emphasize: true })}
      </section>`;
  }

  const gazettes = status.gazettes ?? [];
  const shorts = shortPadNames(gazettes);
  const tone = status.exceeded
    ? "full"
    : status.remaining <= 3
      ? "tight"
      : "ok";
  const nextLabel = formatDate(status.nextGazetteAt, lang);
  const days = daysUntil(status.nextGazetteAt);
  const countdown =
    days == null
      ? ""
      : days <= 0
        ? t(lang, "sendImminent")
        : days === 1
          ? t(lang, "daysUntilOne")
          : t(lang, "daysUntilMany", { n: days });

  const rows = gazettes
    .map((gazette) => {
      const percent =
        gazette.limit > 0
          ? Math.min(100, Math.round((gazette.used / gazette.limit) * 100))
          : 0;
      const rowTone = gazette.exceeded
        ? "full"
        : gazette.remaining <= 3
          ? "tight"
          : "ok";
      const seats =
        gazette.remaining === 1
          ? t(lang, "seatsOne")
          : t(lang, "seatsMany", { n: gazette.remaining });
      return `
        <article class="gazette-row gazette-row--${rowTone}">
          <div class="gazette-row__head">
            <h3>${escapeHtml(gazette.padName)}</h3>
            <p>${escapeHtml(seats)}</p>
          </div>
          <div class="meter" role="img" aria-label="${escapeHtml(
            t(lang, "meterAria", { used: gazette.used, limit: gazette.limit }),
          )}">
            <div class="meter__track">
              <div class="meter__fill" style="width:${percent}%"></div>
            </div>
            <div class="meter__labels">
              <span>${gazette.used}/${gazette.limit}</span>
              <span>${gazette.exceeded ? escapeHtml(t(lang, "meterFull")) : `${percent}%`}</span>
            </div>
          </div>
        </article>`;
    })
    .join("");

  const publishable = status.publishableCount ?? 0;
  const readyLabel =
    publishable === 1 ? t(lang, "gazettesReadyOne") : t(lang, "gazettesReadyMany");

  return `
    <section class="gazette gazette--${tone}" aria-label="${escapeHtml(t(lang, "gazetteQuotaAria"))}">
      <div class="gazette__top">
        <p class="gazette__names">${escapeHtml(shorts.join(" · ") || t(lang, "gazetteEyebrow"))}</p>
        <p class="gazette__slots" aria-live="polite">
          <strong>${publishable}</strong>
          <span>${escapeHtml(readyLabel)}</span>
        </p>
        ${
          nextLabel
            ? `<p class="gazette__next"><span>${escapeHtml(t(lang, "nextSend"))}</span> ${escapeHtml(nextLabel)}${countdown ? ` · ${escapeHtml(countdown)}` : ""}</p>`
            : ""
        }
      </div>

      <div class="gazette-grid">
        ${rows}
      </div>

      ${
        status.exceeded
          ? `<p class="gazette__alert" role="alert">${escapeHtml(t(lang, "allFull"))}</p>`
          : status.fullCount > 0
            ? `<p class="gazette__alert gazette__alert--soft">${escapeHtml(
                t(lang, "partialFull", { n: status.fullCount }),
              )}</p>`
            : ""
      }
      ${
        status.missingPadNames?.length
          ? `<p class="gazette__alert" role="alert">${escapeHtml(
              t(lang, "missingPads", { names: status.missingPadNames.join(", ") }),
            )}</p>`
          : ""
      }
      ${
        status.refreshError
          ? `<p class="gazette__hint">${escapeHtml(
              t(lang, "refreshPartial", { error: status.refreshError }),
            )}</p>`
          : ""
      }
      ${sessionUploadMarkup(lang)}
    </section>`;
}

function montageCandidatesJson(photos) {
  const payload = photos
    .filter((photo) => photo.status === "pending" || photo.status === "failed")
    .map((photo) => ({ id: photo.id, name: photo.drive_name }));
  return JSON.stringify(payload).replaceAll("<", "\\u003c");
}

function montagePanel(lang, { canMontage = false } = {}) {
  const templates = MONTAGE_TEMPLATES.map((template) => {
    const cells = Array.from(
      { length: template.photoCount },
      () => "<i></i>",
    ).join("");
    return `
      <label class="montage-tpl" data-count="${template.photoCount}">
        <input type="radio" name="montage_template" value="${escapeHtml(template.id)}"
          data-montage-template data-count="${template.photoCount}"
          data-icon="${escapeHtml(template.icon)}" data-orientation="${escapeHtml(template.orientation)}">
        <span class="montage-icon montage-icon--${escapeHtml(template.icon)}" aria-hidden="true">${cells}</span>
        <span class="visually-hidden">${escapeHtml(
          t(lang, "montageTemplate", {
            n: template.photoCount,
            orientation: t(
              lang,
              template.orientation === "landscape" ? "layoutLandscape" : "layoutPortrait",
            ),
          }),
        )}</span>
      </label>`;
  }).join("");

  return `
    <div class="montage-panel" data-montage-panel hidden>
      <div class="montage-preview" data-montage-preview data-orientation="portrait"
        aria-label="${escapeHtml(t(lang, "montagePreview"))}">
        <div class="montage-preview__grid montage-icon--p5050" data-montage-grid>
          <img alt="" data-slot>
          <img alt="" data-slot>
          <img alt="" data-slot>
          <img alt="" data-slot>
        </div>
      </div>
      <div class="montage-tpls" role="radiogroup" aria-label="${escapeHtml(t(lang, "montageLayouts"))}">
        ${templates}
      </div>
      <div class="montage-add">
        <p>${escapeHtml(t(lang, "montageAddPhoto"))}</p>
        <p data-montage-count>1 / ${MAX_MONTAGE_PHOTOS}</p>
      </div>
      <p class="layout-options__hint montage-need" data-montage-need hidden>
        ${escapeHtml(t(lang, "montageNeedPhotos"))}
      </p>
      <div class="montage-picker" data-montage-picker>
        ${
          canMontage
            ? ""
            : `<p class="layout-options__hint">${escapeHtml(t(lang, "montageNoOthers"))}</p>`
        }
      </div>
      <label class="layout-option montage-fullpage">
        <input type="checkbox" name="montage_full_page" value="1">
        <span>${escapeHtml(t(lang, "layoutFullPage"))}</span>
      </label>
    </div>`;
}

function photoMarkup(photo, { canPublish, blockKey, lang, canMontage = false, dateWindow = null }) {
  const labels = statusLabels(lang);
  const editable = photo.status === "pending" || photo.status === "failed";
  const status = labels[photo.status] ?? photo.status;
  const disabled = editable && !canPublish;
  return `
    <article class="story story--${escapeHtml(photo.status)}" data-photo-id="${photo.id}">
      <figure class="story__photo">
        <img src="/photos/${photo.id}/thumb" alt="${escapeHtml(
          t(lang, "photoAlt", { name: photo.drive_name }),
        )}" width="140" height="140" loading="lazy" decoding="async">
        <figcaption class="status">${escapeHtml(status)}</figcaption>
      </figure>
      <div class="story__body">
        <p class="filename" title="${escapeHtml(photo.drive_name)}">${escapeHtml(photo.drive_name)}</p>
        ${
          !editable && (photo.taken_at || photo.location_label)
            ? `<p class="photo-meta">
                ${photo.taken_at ? `<span>${escapeHtml(formatDateTime(photo.taken_at, lang))}</span>` : ""}
                ${photo.location_label ? `<span>${escapeHtml(photo.location_label)}</span>` : ""}
              </p>`
            : ""
        }
        ${
          editable
            ? `<form action="/photos/${photo.id}/publish" method="post" class="story-form" data-caption-form>
                <label class="photo-date">
                  <span>${escapeHtml(t(lang, "dateLabel"))}</span>
                  <input type="datetime-local" name="taken_at"
                    value="${escapeHtml(toDatetimeLocalValue(dateWindow ? clampDateToWindow(photo.taken_at, dateWindow) : photo.taken_at))}"
                    ${dateWindow ? `min="${escapeHtml(toDatetimeLocalValue(dateWindow.min))}" max="${escapeHtml(toDatetimeLocalValue(dateWindow.max))}"` : ""}
                    data-photo-date data-date-url="/photos/${photo.id}/date">
                  ${
                    dateWindow
                      ? `<span class="photo-date__hint">${escapeHtml(t(lang, "dateWindowHint"))}</span>`
                      : ""
                  }
                </label>
                ${
                  photo.location_label
                    ? `<p class="photo-meta"><span>${escapeHtml(photo.location_label)}</span></p>`
                    : ""
                }
                <label class="visually-hidden" for="caption-${photo.id}">${escapeHtml(t(lang, "captionLabel"))}</label>
                <textarea id="caption-${photo.id}" name="caption" maxlength="1000"
                  placeholder="${escapeHtml(t(lang, "captionPlaceholder"))}" required
                  data-caption-input>${escapeHtml(photo.caption)}</textarea>
                <fieldset class="layout-options">
                  <legend>${escapeHtml(t(lang, "layoutLegend"))}</legend>
                  <div class="layout-options__row" role="radiogroup" aria-label="${escapeHtml(t(lang, "layoutLegend"))}">
                    <label class="layout-option">
                      <input type="radio" name="layout" value="portrait" checked>
                      <span>${escapeHtml(t(lang, "layoutPortrait"))}</span>
                    </label>
                    <label class="layout-option">
                      <input type="radio" name="layout" value="landscape">
                      <span>${escapeHtml(t(lang, "layoutLandscape"))}</span>
                    </label>
                    <label class="layout-option">
                      <input type="radio" name="layout" value="full_page">
                      <span>${escapeHtml(t(lang, "layoutFullPage"))}</span>
                    </label>
                    <label class="layout-option">
                      <input type="radio" name="layout" value="montage" ${canMontage ? "" : "disabled"}>
                      <span>${escapeHtml(t(lang, "layoutMontage"))}</span>
                    </label>
                  </div>
                  <p class="layout-options__hint layout-options__intro">${escapeHtml(
                    t(lang, canMontage ? "layoutHintMontage" : "layoutHint"),
                  )}</p>
                  ${montagePanel(lang, { canMontage })}
                </fieldset>
                <div class="form-meta">
                  <span data-caption-count>0 / 1000</span>
                  ${
                    disabled
                      ? `<span class="form-meta__warn">${escapeHtml(t(lang, blockKey || "publishBlocked"))}</span>`
                      : ""
                  }
                </div>
                ${photo.last_error ? `<p class="error" role="alert">${escapeHtml(photo.last_error)}</p>` : ""}
                <div class="actions">
                  <button class="button button--primary" type="submit" data-publish
                    ${disabled ? 'disabled data-blocked="true"' : ""}>
                    ${escapeHtml(t(lang, "publishButton"))}
                  </button>
                  <button class="button button--quiet" type="submit"
                    formaction="/photos/${photo.id}/skip" formnovalidate>${escapeHtml(t(lang, "skipButton"))}</button>
                </div>
              </form>`
            : `<p class="caption">${escapeHtml(photo.caption || t(lang, "noCaption"))}</p>
               ${photo.last_error ? `<p class="error" role="alert">${escapeHtml(photo.last_error)}</p>` : ""}
               ${
                 photo.published_at
                   ? `<p class="meta-line">${escapeHtml(
                       t(lang, "publishedOn", {
                         date: formatDate(photo.published_at, lang) || photo.published_at,
                       }),
                     )}</p>`
                   : ""
               }`
        }
      </div>
    </article>`;
}

function attachLiveReload(app, publicDirectory) {
  const clients = new Set();
  let reloadTimer = null;

  const broadcastReload = () => {
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => {
      for (const client of clients) {
        try {
          client.write("data: reload\n\n");
        } catch {
          clients.delete(client);
        }
      }
    }, 80);
  };

  app.get("/__dev/reload.js", (_request, response) => {
    response.type("js").send(DEV_RELOAD_SCRIPT);
  });

  app.get("/__dev/events", (request, response) => {
    response.set({
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
    });
    response.flushHeaders?.();
    response.write(": connected\n\n");
    clients.add(response);
    request.on("close", () => {
      clients.delete(response);
    });
  });

  try {
    const watcher = fs.watch(publicDirectory, { recursive: true }, broadcastReload);
    watcher.unref?.();
  } catch {
    try {
      const watcher = fs.watch(publicDirectory, broadcastReload);
      watcher.unref?.();
    } catch {
      // Live reload stays optional if the OS can't watch the folder.
    }
  }
}

function renderPage(photos, selectedStatus, message, gazetteStatus, lang, liveReload = false) {
  const labels = statusLabels(lang);
  const counts = Object.fromEntries(
    Object.keys(labels).map((status) => [
      status,
      photos.filter((photo) => photo.status === status).length,
    ]),
  );
  const visible = selectedStatus
    ? photos.filter((photo) => photo.status === selectedStatus)
    : photos;
  const montageReady = photos.filter(
    (photo) => photo.status === "pending" || photo.status === "failed",
  );
  const canPublish = Boolean(
    gazetteStatus?.ok && (gazetteStatus.publishableCount ?? 0) > 0,
  );
  const blockKey = !gazetteStatus?.ok
    ? "sessionRenew"
    : (gazetteStatus.publishableCount ?? 0) === 0
      ? "publishBlocked"
      : null;
  const dateWindow = gazettePublishWindow({
    lastGazetteAt: gazetteStatus?.lastGazetteAt,
    nextGazetteAt: gazetteStatus?.nextGazetteAt,
  });
  const pendingCount = counts.pending;
  const tabs = Object.entries(labels)
    .map(
      ([status, label]) =>
        `<a class="tab ${selectedStatus === status ? "tab--active" : ""}"
          href="/?status=${encodeURIComponent(status)}&lang=${encodeURIComponent(lang)}">${escapeHtml(label)} <span>${counts[status]}</span></a>`,
    )
    .join("");

  const noticeTone =
    message && /quota|refus|échou|fail|error|impossible|could not|blocked/i.test(message)
      ? "notice--error"
      : "notice--ok";

  const queueLabel =
    pendingCount > 1
      ? t(lang, "pendingMany", { n: pendingCount })
      : pendingCount === 1
        ? t(lang, "pendingOne")
        : t(lang, "pendingNone");

  const updatedAt = gazetteStatus?.fetchedAt
    ? new Date(gazetteStatus.fetchedAt).toLocaleTimeString(localeFor(lang))
    : null;

  return `<!doctype html>
  <html lang="${escapeHtml(lang)}">
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <meta name="color-scheme" content="light">
      <title>${escapeHtml(t(lang, "title"))}</title>
      <link rel="preconnect" href="https://fonts.googleapis.com">
      <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,400;9..40,500;9..40,650&family=Fraunces:opsz,wght@9..144,560;9..144,700&display=swap">
      <link rel="stylesheet" href="/app.css">
      <script src="/app.js" defer></script>
      ${liveReload ? '<script src="/__dev/reload.js" defer></script>' : ""}
    </head>
    <body>
      ${langSwitcher(lang, selectedStatus)}
      <div class="page">
        <header class="topbar">
          <h1>${escapeHtml(t(lang, "brandTitle"))}</h1>
          <form class="queue-tools" action="/drive/refresh" method="post" data-busy-submit>
            <input type="hidden" name="status" value="${escapeHtml(selectedStatus || "pending")}">
            <input type="hidden" name="lang" value="${escapeHtml(lang)}">
            <p class="queue-count" aria-live="polite">${escapeHtml(queueLabel)}</p>
            <button class="button button--quiet queue-refresh" type="submit"
              aria-label="${escapeHtml(t(lang, "driveRefreshAria"))}">
              ${escapeHtml(t(lang, "driveRefreshButton"))}
            </button>
          </form>
        </header>

        ${gazettePanel(gazetteStatus, lang)}

        <main>
          ${message ? `<p class="notice ${noticeTone}" role="status">${escapeHtml(message)}</p>` : ""}
          <nav class="tabs" aria-label="${escapeHtml(t(lang, "tabsAria"))}">${tabs}</nav>
          <section class="stories" aria-live="polite">
            ${
              visible.length
                ? visible
                    .map((photo) =>
                      photoMarkup(photo, {
                        canPublish,
                        blockKey,
                        lang,
                        dateWindow,
                        canMontage: montageReady.some((entry) => entry.id !== photo.id),
                      }),
                    )
                    .join("")
                : `<div class="empty">
                    <h2>${escapeHtml(
                      selectedStatus === "pending"
                        ? t(lang, "emptyPending")
                        : t(lang, "emptyOther"),
                    )}</h2>
                    <p>${escapeHtml(t(lang, "emptyHint"))}</p>
                  </div>`
            }
          </section>
        </main>

        ${
          updatedAt
            ? `<footer>${escapeHtml(t(lang, "footerUpdated", { time: updatedAt }))}</footer>`
            : ""
        }
      </div>
      <script type="application/json" id="montage-photos">${montageCandidatesJson(photos)}</script>
    </body>
  </html>`;
}

const STATUS_KEYS = ["pending", "failed", "publishing", "published", "skipped"];

export function createWebApp({
  store,
  publishPhoto,
  getGazetteStatus = async () => null,
  famileoAuthStateFile = null,
  publicDirectory = path.resolve(process.cwd(), "public"),
  defaultLang = "fr",
  liveReload = false,
  syncDrive = null,
}) {
  const resolvedDefault = normalizeLang(defaultLang, "fr");
  const app = express();
  app.disable("x-powered-by");
  app.use((request, response, next) => {
    if (!request.path.startsWith("/photos/")) {
      response.set("Cache-Control", "no-store");
    }
    response.set({
      "Content-Security-Policy":
        "default-src 'self'; img-src 'self' data:; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; form-action 'self'; frame-ancestors 'none'",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
    });
    next();
  });
  // No login: intended for VPN / private network only.
  app.use(sameOriginForWrites(resolvedDefault));
  app.use(express.urlencoded({ extended: false, limit: "16kb" }));
  app.use(express.json({ limit: "1mb" }));
  if (liveReload) {
    attachLiveReload(app, publicDirectory);
  }
  app.use(express.static(publicDirectory, { etag: false, maxAge: 0 }));

  app.get("/", async (request, response) => {
    const statusKey = STATUS_KEYS.includes(request.query.status)
      ? request.query.status
      : "pending";
    const lang = resolveLang(request, resolvedDefault);
    if (request.query.lang === "fr" || request.query.lang === "en") {
      response.setHeader(
        "Set-Cookie",
        `ui_lang=${lang}; Path=/; Max-Age=31536000; SameSite=Lax`,
      );
    }
    const gazetteStatus = await getGazetteStatus();
    response.send(
      renderPage(
        store.listPhotos(),
        statusKey,
        request.query.message,
        gazetteStatus,
        lang,
        liveReload,
      ),
    );
  });

  app.get("/health", (_request, response) => {
    response.json({ ok: true });
  });

  app.get("/api/gazette-status", async (_request, response) => {
    response.json(await getGazetteStatus({ force: true }));
  });

  app.post("/drive/refresh", async (request, response) => {
    const lang = resolveLang(request, resolvedDefault);
    const statusKey = STATUS_KEYS.includes(request.body?.status)
      ? request.body.status
      : "pending";
    const go = (message) =>
      response.redirect(
        `/?status=${encodeURIComponent(statusKey)}&lang=${encodeURIComponent(lang)}&message=${encodeURIComponent(message)}`,
      );
    if (!syncDrive) {
      return go(t(lang, "driveRefreshUnavailable"));
    }
    try {
      return go(driveRefreshMessage(await syncDrive(), lang));
    } catch (error) {
      return go(error.message || t(lang, "driveRefreshUnavailable"));
    }
  });

  app.post("/famileo/session", async (request, response) => {
    const lang = resolveLang(request, resolvedDefault);
    if (!famileoAuthStateFile) {
      return response.status(503).json({ ok: false, error: t(lang, "sessionImpossible") });
    }
    try {
      saveFamileoAuthState(famileoAuthStateFile, request.body);
      const status = await getGazetteStatus({ force: true });
      if (!status?.ok) {
        return response.status(400).json({
          ok: false,
          error: status?.error || t(lang, "sessionImpossible"),
        });
      }
      return response.json({
        ok: true,
        message: t(lang, "sessionUploadOk"),
        status,
      });
    } catch (error) {
      return response.status(400).json({
        ok: false,
        error: error.message || t(lang, "sessionUploadBad"),
      });
    }
  });

  function sendPhoto(response, filePath, mimeType, maxAgeSeconds = 86_400) {
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) {
      return response.status(404).end();
    }
    return response.type(mimeType).sendFile(resolved, {
      maxAge: maxAgeSeconds * 1000,
      lastModified: true,
    });
  }

  app.get("/photos/:id/thumb", async (request, response) => {
    const photo = store.getPhoto(Number(request.params.id));
    if (!photo) {
      const lang = resolveLang(request, resolvedDefault);
      return response.status(404).send(t(lang, "photoNotFound"));
    }
    try {
      const thumbPath = await ensureThumb(photo.local_path);
      return sendPhoto(response, thumbPath, "image/jpeg");
    } catch {
      return sendPhoto(response, photo.local_path, photo.mime_type, 60);
    }
  });

  app.get("/photos/:id/image", (request, response) => {
    const photo = store.getPhoto(Number(request.params.id));
    if (!photo) {
      const lang = resolveLang(request, resolvedDefault);
      return response.status(404).send(t(lang, "photoNotFound"));
    }
    return sendPhoto(response, photo.local_path, photo.mime_type);
  });

  app.post("/photos/:id/publish", async (request, response) => {
    const id = Number(request.params.id);
    const lang = resolveLang(request, resolvedDefault);
    try {
      const gazetteStatus = await getGazetteStatus();
      if (gazetteStatus?.ok && (gazetteStatus.publishableCount ?? 0) === 0) {
        throw new Error(t(lang, "quotaBlocked"));
      }
      const isMontage = request.body.layout === "montage";
      const extraIds = isMontage ? parseExtraIds(request.body.extra_ids, id) : [];
      if (isMontage && extraIds.length < MIN_MONTAGE_PHOTOS - 1) {
        throw new Error(t(lang, "montageNeedPhotos"));
      }
      for (const extraId of extraIds) {
        const extra = store.getPhoto(extraId);
        if (!extra || !["pending", "failed"].includes(extra.status)) {
          throw new Error(t(lang, "montageUnavailable"));
        }
      }
      const template = isMontage
        ? normalizeMontageTemplate(request.body.montage_template, extraIds.length + 1)
        : null;
      if (isMontage && !template) {
        throw new Error(t(lang, "montageNeedPhotos"));
      }
      const layout = isMontage
        ? request.body.montage_full_page
          ? "full_page"
          : "portrait"
        : normalizeLayout(request.body.layout, "portrait");
      const takenAt = fromDatetimeLocalValue(request.body.taken_at);
      if (takenAt) {
        const window = gazettePublishWindow({
          lastGazetteAt: gazetteStatus?.lastGazetteAt,
          nextGazetteAt: gazetteStatus?.nextGazetteAt,
        });
        if (!isInGazetteWindow(takenAt, window)) {
          throw new Error(t(lang, "dateOutside"));
        }
        store.setTakenAt(id, takenAt);
      }
      const result = await publishPhoto(id, request.body.caption ?? "", {
        layout,
        extraIds,
        montageTemplate: template?.id,
      });
      await getGazetteStatus({ force: true });
      const message = result?.warning ? result.warning : t(lang, "publishedOk");
      return response.redirect(
        "/?status=pending&message=" + encodeURIComponent(message),
      );
    } catch (error) {
      return response.redirect(
        `/?status=failed&message=${encodeURIComponent(error.message)}`,
      );
    }
  });

  app.post("/photos/:id/date", async (request, response) => {
    const lang = resolveLang(request, resolvedDefault);
    const statusKey = STATUS_KEYS.includes(request.body?.status)
      ? request.body.status
      : "pending";
    const go = (message) =>
      response.redirect(
        `/?status=${encodeURIComponent(statusKey)}&lang=${encodeURIComponent(lang)}&message=${encodeURIComponent(message)}`,
      );
    const takenAt = fromDatetimeLocalValue(request.body?.taken_at);
    const wantsJson = (request.get("accept") || "").includes("application/json");
    const reject = (message, status = 400) =>
      wantsJson ? response.status(status).json({ ok: false, error: message }) : go(message);
    if (!takenAt) {
      return reject(t(lang, "dateInvalid"));
    }
    const gazetteStatus = await getGazetteStatus();
    const window = gazettePublishWindow({
      lastGazetteAt: gazetteStatus?.lastGazetteAt,
      nextGazetteAt: gazetteStatus?.nextGazetteAt,
    });
    if (!isInGazetteWindow(takenAt, window)) {
      return reject(t(lang, "dateOutside"));
    }
    const changed = store.setTakenAt(Number(request.params.id), takenAt) > 0;
    const message = changed ? t(lang, "dateSaved") : t(lang, "dateFailed");
    return wantsJson
      ? response.status(changed ? 200 : 400).json({ ok: changed, message })
      : go(message);
  });

  app.post("/photos/:id/skip", (request, response) => {
    const lang = resolveLang(request, resolvedDefault);
    const changed = store.skip(Number(request.params.id));
    const message = changed ? t(lang, "skippedOk") : t(lang, "skipFailed");
    response.redirect(`/?status=pending&message=${encodeURIComponent(message)}`);
  });

  app.use((request, response) => {
    const lang = resolveLang(request, resolvedDefault);
    response.status(404).send(t(lang, "notFound"));
  });
  return app;
}
