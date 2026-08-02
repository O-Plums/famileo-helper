import crypto from "node:crypto";
import path from "node:path";
import express from "express";

const STATUS_LABELS = {
  pending: "À légender",
  failed: "À revoir",
  publishing: "Envoi…",
  published: "Publié",
  skipped: "Ignoré",
};

function escapeHtml(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function secureEqual(actual, expected) {
  const actualBuffer = Buffer.from(actual);
  const expectedBuffer = Buffer.from(expected);
  return (
    actualBuffer.length === expectedBuffer.length &&
    crypto.timingSafeEqual(actualBuffer, expectedBuffer)
  );
}

function basicAuth(username, password) {
  return (request, response, next) => {
    const [scheme, encoded = ""] = (request.get("authorization") ?? "").split(" ");
    let suppliedUsername = "";
    let suppliedPassword = "";
    if (scheme === "Basic") {
      [suppliedUsername, suppliedPassword] = Buffer.from(encoded, "base64")
        .toString("utf8")
        .split(/:(.*)/s, 2);
    }

    if (
      secureEqual(suppliedUsername, username) &&
      secureEqual(suppliedPassword, password)
    ) {
      return next();
    }
    response.set("WWW-Authenticate", 'Basic realm="Bureau famille", charset="UTF-8"');
    return response.status(401).send("Authentification requise.");
  };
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

function sameOriginForWrites(request, response, next) {
  if (request.method === "GET" || request.method === "HEAD") {
    return next();
  }

  const host = request.get("host");
  const origin = request.get("origin");
  const referer = request.get("referer");

  if (!origin) {
    if (!referer || hostsMatch(referer, host)) {
      return next();
    }
    return response.status(403).send("Envoi cross-origin refusé.");
  }

  if (hostsMatch(origin, host)) {
    return next();
  }

  if (origin === "null") {
    if (!referer || hostsMatch(referer, host)) {
      return next();
    }
  }

  return response.status(403).send("Envoi cross-origin refusé.");
}

function formatDateFr(value) {
  if (!value) {
    return null;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return new Intl.DateTimeFormat("fr-FR", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
}

function formatDateTimeFr(value) {
  if (!value) {
    return null;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return new Intl.DateTimeFormat("fr-FR", {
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

function gazettePanel(status) {
  if (!status) {
    return `
      <section class="gazette" aria-label="État Famileo">
        <p class="gazette__eyebrow">Gazettes Famileo</p>
        <p class="gazette__hint">État Famileo indisponible pour le moment.</p>
      </section>`;
  }

  if (!status.ok) {
    return `
      <section class="gazette gazette--warn" aria-label="État Famileo">
        <p class="gazette__eyebrow">Gazettes Famileo</p>
        <h2>Session à renouveler</h2>
        <p class="gazette__hint">${escapeHtml(status.error || "Connexion Famileo impossible.")}</p>
        <p class="gazette__hint">Sur la machine : <code>npm run famileo:login</code></p>
      </section>`;
  }

  const gazettes = status.gazettes ?? [];
  const tone = status.exceeded
    ? "full"
    : status.remaining <= 3
      ? "tight"
      : "ok";
  const nextLabel = formatDateFr(status.nextGazetteAt);
  const days = daysUntil(status.nextGazetteAt);
  const countdown =
    days == null
      ? ""
      : days <= 0
        ? "Envoi imminent"
        : `${days} jour${days > 1 ? "s" : ""} avant envoi`;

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
      return `
        <article class="gazette-row gazette-row--${rowTone}">
          <div class="gazette-row__head">
            <h3>${escapeHtml(gazette.padName)}</h3>
            <p>${gazette.remaining} place${gazette.remaining === 1 ? "" : "s"}</p>
          </div>
          <div class="meter" role="img" aria-label="${gazette.used} sur ${gazette.limit} photos">
            <div class="meter__track">
              <div class="meter__fill" style="width:${percent}%"></div>
            </div>
            <div class="meter__labels">
              <span>${gazette.used} / ${gazette.limit}</span>
              <span>${gazette.exceeded ? "Plein" : `${percent}%`}</span>
            </div>
          </div>
        </article>`;
    })
    .join("");

  return `
    <section class="gazette gazette--${tone}" aria-label="Quota des gazettes Famileo">
      <div class="gazette__top">
        <div>
          <p class="gazette__eyebrow">Publication sur ${gazettes.length} gazette${gazettes.length > 1 ? "s" : ""}</p>
          <h2>Mimose · Paul · Marie-emmanuelle</h2>
        </div>
        <p class="gazette__slots" aria-live="polite">
          <strong>${status.publishableCount ?? 0}</strong>
          <span>gazette${(status.publishableCount ?? 0) === 1 ? "" : "s"} prête${(status.publishableCount ?? 0) === 1 ? "" : "s"}</span>
        </p>
      </div>

      <div class="gazette-grid">
        ${rows}
      </div>

      <div class="gazette__meta">
        ${
          nextLabel
            ? `<p><span>Prochain envoi</span><strong>${escapeHtml(nextLabel)}</strong>${countdown ? `<em>${escapeHtml(countdown)}</em>` : ""}</p>`
            : ""
        }
        <p><span>Cibles</span><strong>${gazettes.length} gazettes</strong></p>
        <p><span>Session</span><strong>Connectée</strong></p>
      </div>

      ${
        status.exceeded
          ? `<p class="gazette__alert" role="alert">Les 3 gazettes sont pleines. Famileo refuse les nouvelles photos jusqu’à suppression ou prochain cycle.</p>`
          : status.fullCount > 0
            ? `<p class="gazette__alert gazette__alert--soft">Publication partielle possible : ${status.fullCount} gazette${status.fullCount > 1 ? "s" : ""} déjà pleine${status.fullCount > 1 ? "s" : ""}. Les autres recevront le post.</p>`
            : `<p class="gazette__hint">Chaque publication est envoyée aux 3 gazettes : Mimose Obach, Paul Floren et Marie-emmanuelle Miraglio.</p>`
      }
      ${
        status.missingPadNames?.length
          ? `<p class="gazette__alert" role="alert">Gazettes introuvables : ${escapeHtml(status.missingPadNames.join(", "))}</p>`
          : ""
      }
      ${
        status.refreshError
          ? `<p class="gazette__hint">Dernière MAJ partielle : ${escapeHtml(status.refreshError)}</p>`
          : ""
      }
    </section>`;
}

function photoMarkup(photo, { canPublish }) {
  const editable = photo.status === "pending" || photo.status === "failed";
  const status = STATUS_LABELS[photo.status] ?? photo.status;
  const disabled = editable && !canPublish;
  return `
    <article class="story story--${escapeHtml(photo.status)}">
      <figure class="story__photo">
        <img src="/photos/${photo.id}/image" alt="Photo ${escapeHtml(photo.drive_name)}" loading="lazy">
        <figcaption class="status">${escapeHtml(status)}</figcaption>
      </figure>
      <div class="story__body">
        <p class="filename" title="${escapeHtml(photo.drive_name)}">${escapeHtml(photo.drive_name)}</p>
        ${
          photo.taken_at || photo.location_label
            ? `<p class="photo-meta">
                ${photo.taken_at ? `<span>${escapeHtml(formatDateTimeFr(photo.taken_at))}</span>` : ""}
                ${photo.location_label ? `<span>${escapeHtml(photo.location_label)}</span>` : ""}
              </p>`
            : ""
        }
        ${
          editable
            ? `<form action="/photos/${photo.id}/publish" method="post" class="story-form" data-caption-form>
                <label for="caption-${photo.id}">Raconte ce moment</label>
                <textarea id="caption-${photo.id}" name="caption" maxlength="1000"
                  placeholder="Quelques mots chaleureux pour la gazette…" required
                  data-caption-input>${escapeHtml(photo.caption)}</textarea>
                <div class="form-meta">
                  <span data-caption-count>0 / 1000</span>
                  ${disabled ? `<span class="form-meta__warn">Publication bloquée : les 3 gazettes sont pleines</span>` : `<span class="form-meta__ok">Envoi vers Mimose, Paul et Marie-emmanuelle</span>`}
                </div>
                ${photo.last_error ? `<p class="error" role="alert">${escapeHtml(photo.last_error)}</p>` : ""}
                <div class="actions">
                  <button class="button button--primary" type="submit" ${disabled ? "disabled" : ""}>
                    Publier sur Famileo
                  </button>
                  <button class="button button--quiet" type="submit"
                    formaction="/photos/${photo.id}/skip" formnovalidate>Ignorer</button>
                </div>
              </form>`
            : `<p class="caption">${escapeHtml(photo.caption || "Sans légende")}</p>
               ${photo.last_error ? `<p class="error" role="alert">${escapeHtml(photo.last_error)}</p>` : ""}
               ${photo.published_at ? `<p class="meta-line">Publié le ${escapeHtml(formatDateFr(photo.published_at) || photo.published_at)}</p>` : ""}`
        }
      </div>
    </article>`;
}

function renderPage(photos, selectedStatus, message, gazetteStatus) {
  const counts = Object.fromEntries(
    Object.keys(STATUS_LABELS).map((status) => [
      status,
      photos.filter((photo) => photo.status === status).length,
    ]),
  );
  const visible = selectedStatus
    ? photos.filter((photo) => photo.status === selectedStatus)
    : photos;
  const canPublish = Boolean(
    gazetteStatus?.ok && (gazetteStatus.publishableCount ?? 0) > 0,
  );
  const pendingCount = counts.pending;
  const tabs = Object.entries(STATUS_LABELS)
    .map(
      ([status, label]) =>
        `<a class="tab ${selectedStatus === status ? "tab--active" : ""}"
          href="/?status=${status}">${escapeHtml(label)} <span>${counts[status]}</span></a>`,
    )
    .join("");

  const noticeTone =
    message && /quota|refus|échou|fail|error|impossible/i.test(message)
      ? "notice--error"
      : "notice--ok";

  return `<!doctype html>
  <html lang="fr">
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <meta name="color-scheme" content="light">
      <title>Bureau famille · Famileo</title>
      <link rel="stylesheet" href="/app.css">
      <script src="/app.js" defer></script>
    </head>
    <body>
      <div class="page">
        <header class="topbar">
          <div>
            <p class="eyebrow">Bureau famille</p>
            <h1>Légender, puis imprimer.</h1>
          </div>
          <p class="lede">
            ${
              pendingCount > 0
                ? `<strong>${pendingCount}</strong> photo${pendingCount > 1 ? "s" : ""} à légender.`
                : "Rien en attente — le dossier Drive sera revérifié automatiquement."
            }
          </p>
        </header>

        ${gazettePanel(gazetteStatus)}

        <main>
          ${message ? `<p class="notice ${noticeTone}" role="status">${escapeHtml(message)}</p>` : ""}
          <nav class="tabs" aria-label="Statut des photos">${tabs}</nav>
          <section class="stories" aria-live="polite">
            ${
              visible.length
                ? visible.map((photo) => photoMarkup(photo, { canPublish })).join("")
                : `<div class="empty">
                    <p class="empty__mark">File vide</p>
                    <h2>${selectedStatus === "pending" ? "Aucune photo à légender." : "Rien dans cette liste."}</h2>
                    <p>Ajoute une image dans le dossier Google Drive partagé : elle apparaîtra ici après le prochain passage.</p>
                  </div>`
            }
          </section>
        </main>

        <footer>
          Espace privé · ${photos.length} photo${photos.length === 1 ? "" : "s"} suivie${photos.length === 1 ? "" : "s"}
          ${gazetteStatus?.fetchedAt ? ` · Maj Famileo ${escapeHtml(new Date(gazetteStatus.fetchedAt).toLocaleTimeString("fr-FR"))}` : ""}
        </footer>
      </div>
    </body>
  </html>`;
}

export function createWebApp({
  store,
  publishPhoto,
  username,
  password,
  getGazetteStatus = async () => null,
  publicDirectory = path.resolve(process.cwd(), "public"),
}) {
  const app = express();
  app.disable("x-powered-by");
  app.use((request, response, next) => {
    response.set({
      "Cache-Control": "no-store",
      "Content-Security-Policy":
        "default-src 'self'; img-src 'self' data:; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; form-action 'self'; frame-ancestors 'none'",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
    });
    next();
  });
  app.use(basicAuth(username, password));
  app.use(sameOriginForWrites);
  app.use(express.urlencoded({ extended: false, limit: "16kb" }));
  app.use(express.static(publicDirectory, { etag: false, maxAge: 0 }));

  app.get("/", async (request, response) => {
    const selectedStatus = STATUS_LABELS[request.query.status]
      ? request.query.status
      : "pending";
    const gazetteStatus = await getGazetteStatus();
    response.send(
      renderPage(
        store.listPhotos(),
        selectedStatus,
        request.query.message,
        gazetteStatus,
      ),
    );
  });

  app.get("/health", (_request, response) => {
    response.json({ ok: true });
  });

  app.get("/api/gazette-status", async (_request, response) => {
    response.json(await getGazetteStatus({ force: true }));
  });

  app.get("/photos/:id/image", (request, response) => {
    const photo = store.getPhoto(Number(request.params.id));
    if (!photo) {
      return response.status(404).send("Photo introuvable.");
    }
    return response.type(photo.mime_type).sendFile(path.resolve(photo.local_path));
  });

  app.post("/photos/:id/publish", async (request, response) => {
    const id = Number(request.params.id);
    try {
      const gazetteStatus = await getGazetteStatus();
      if (gazetteStatus?.ok && (gazetteStatus.publishableCount ?? 0) === 0) {
        throw new Error(
          "Quota Famileo atteint sur les 3 gazettes. Supprime des photos sur Famileo ou attends le prochain envoi.",
        );
      }
      const result = await publishPhoto(id, request.body.caption ?? "");
      await getGazetteStatus({ force: true });
      const message = result?.warning
        ? result.warning
        : "Publié sur les 3 gazettes Famileo.";
      return response.redirect(
        "/?status=pending&message=" + encodeURIComponent(message),
      );
    } catch (error) {
      return response.redirect(
        `/?status=failed&message=${encodeURIComponent(error.message)}`,
      );
    }
  });

  app.post("/photos/:id/skip", (request, response) => {
    const changed = store.skip(Number(request.params.id));
    const message = changed ? "Photo ignorée." : "Impossible d’ignorer cette photo.";
    response.redirect(`/?status=pending&message=${encodeURIComponent(message)}`);
  });

  app.use((_request, response) => response.status(404).send("Introuvable."));
  return app;
}
