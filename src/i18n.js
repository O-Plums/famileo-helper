export const SUPPORTED_LANGS = ["fr", "en"];

const strings = {
  fr: {
    statusPending: "À faire",
    statusFailed: "Erreur",
    statusPublishing: "Envoi…",
    statusPublished: "Publié",
    statusSkipped: "Ignoré",
    authRequired: "Authentification requise.",
    authRealm: "Famileo",
    crossOriginDenied: "Envoi cross-origin refusé.",
    photoNotFound: "Photo introuvable.",
    notFound: "Introuvable.",
    title: "Famileo",
    brandTitle: "Famileo",
    pendingOne: "1 photo",
    pendingMany: "{n} photos",
    pendingNone: "File vide",
    tabsAria: "Statut des photos",
    emptyPending: "Aucune photo à légender.",
    emptyOther: "Rien ici.",
    emptyHint: "Ajoute une image dans le dossier Drive partagé.",
    footerUpdated: "Maj {time}",
    gazetteAria: "État Famileo",
    gazetteEyebrow: "Gazettes",
    gazetteUnavailable: "État Famileo indisponible.",
    sessionRenew: "Session à renouveler",
    sessionImpossible: "Connexion Famileo impossible.",
    sessionLoginHint:
      "Sur ton Mac (navigateur) : <code>npm run famileo:login</code>, puis importe <code>auth/famileo-state.json</code> ici.",
    sessionUploadLabel: "Importer la session Famileo",
    sessionUploadButton: "Choisir famileo-state.json",
    sessionUploadOk: "Session Famileo mise à jour.",
    sessionUploadBad: "Fichier de session invalide.",
    sessionRenewDetails: "Renouveler la session",
    gazetteQuotaAria: "Quota des gazettes",
    gazettesReadyOne: "prête",
    gazettesReadyMany: "prêtes",
    seatsOne: "1 place",
    seatsMany: "{n} places",
    meterAria: "{used} sur {limit}",
    meterFull: "Plein",
    nextSend: "Prochain envoi",
    sendImminent: "Imminent",
    daysUntilOne: "dans 1 jour",
    daysUntilMany: "dans {n} jours",
    allFull: "Gazettes pleines — publication bloquée.",
    partialFull: "{n} gazette(s) pleine(s) — publication partielle.",
    missingPads: "Gazettes introuvables : {names}",
    refreshPartial: "MAJ partielle : {error}",
    captionLabel: "Légende",
    captionPlaceholder: "Quelques mots pour la gazette…",
    layoutLegend: "Affichage",
    layoutPortrait: "Portrait",
    layoutLandscape: "Paysage",
    layoutFullPage: "Pleine page",
    layoutHint: "La photo est recadrée au format choisi avant envoi.",
    publishBlocked: "Gazettes pleines",
    publishButton: "Publier",
    skipButton: "Ignorer",
    noCaption: "Sans légende",
    publishedOn: "Publié le {date}",
    photoAlt: "Photo {name}",
    langSwitchAria: "Langue",
    langFr: "Français",
    langEn: "English",
    publishedOk: "Publié.",
    quotaBlocked:
      "Quota Famileo atteint. Supprime des photos sur Famileo ou attends le prochain envoi.",
    skippedOk: "Photo ignorée.",
    skipFailed: "Impossible d’ignorer cette photo.",
  },
  en: {
    statusPending: "To do",
    statusFailed: "Failed",
    statusPublishing: "Sending…",
    statusPublished: "Published",
    statusSkipped: "Skipped",
    authRequired: "Authentication required.",
    authRealm: "Famileo",
    crossOriginDenied: "Cross-origin submit denied.",
    photoNotFound: "Photo not found.",
    notFound: "Not found.",
    title: "Famileo",
    brandTitle: "Famileo",
    pendingOne: "1 photo",
    pendingMany: "{n} photos",
    pendingNone: "Queue empty",
    tabsAria: "Photo status",
    emptyPending: "No photos to caption.",
    emptyOther: "Nothing here.",
    emptyHint: "Add an image to the shared Drive folder.",
    footerUpdated: "Updated {time}",
    gazetteAria: "Famileo status",
    gazetteEyebrow: "Gazettes",
    gazetteUnavailable: "Famileo status unavailable.",
    sessionRenew: "Session needs renewal",
    sessionImpossible: "Could not connect to Famileo.",
    sessionLoginHint:
      "On your Mac (with a browser): <code>npm run famileo:login</code>, then upload <code>auth/famileo-state.json</code> here.",
    sessionUploadLabel: "Import Famileo session",
    sessionUploadButton: "Choose famileo-state.json",
    sessionUploadOk: "Famileo session updated.",
    sessionUploadBad: "Invalid session file.",
    sessionRenewDetails: "Renew session",
    gazetteQuotaAria: "Gazette quotas",
    gazettesReadyOne: "ready",
    gazettesReadyMany: "ready",
    seatsOne: "1 slot",
    seatsMany: "{n} slots",
    meterAria: "{used} of {limit}",
    meterFull: "Full",
    nextSend: "Next print",
    sendImminent: "Soon",
    daysUntilOne: "in 1 day",
    daysUntilMany: "in {n} days",
    allFull: "Gazettes full — publishing blocked.",
    partialFull: "{n} gazette(s) full — partial publish.",
    missingPads: "Gazettes not found: {names}",
    refreshPartial: "Partial refresh: {error}",
    captionLabel: "Caption",
    captionPlaceholder: "A few words for the gazette…",
    layoutLegend: "Display",
    layoutPortrait: "Portrait",
    layoutLandscape: "Landscape",
    layoutFullPage: "Full page",
    layoutHint: "The photo is cropped to the chosen format before upload.",
    publishBlocked: "Gazettes full",
    publishButton: "Publish",
    skipButton: "Skip",
    noCaption: "No caption",
    publishedOn: "Published {date}",
    photoAlt: "Photo {name}",
    langSwitchAria: "Language",
    langFr: "Français",
    langEn: "English",
    publishedOk: "Published.",
    quotaBlocked:
      "Famileo quota reached. Delete photos on Famileo or wait for the next send.",
    skippedOk: "Photo skipped.",
    skipFailed: "Could not skip this photo.",
  },
};

export function normalizeLang(value, fallback = "fr") {
  const lang = String(value ?? "")
    .trim()
    .toLowerCase()
    .slice(0, 2);
  return SUPPORTED_LANGS.includes(lang) ? lang : fallback;
}

export function t(lang, key, vars = {}) {
  const table = strings[normalizeLang(lang)] ?? strings.fr;
  let text = table[key] ?? strings.fr[key] ?? key;
  for (const [name, value] of Object.entries(vars)) {
    text = text.replaceAll(`{${name}}`, String(value));
  }
  return text;
}

export function statusLabels(lang) {
  return {
    pending: t(lang, "statusPending"),
    failed: t(lang, "statusFailed"),
    publishing: t(lang, "statusPublishing"),
    published: t(lang, "statusPublished"),
    skipped: t(lang, "statusSkipped"),
  };
}

export function localeFor(lang) {
  return normalizeLang(lang) === "en" ? "en-GB" : "fr-FR";
}
