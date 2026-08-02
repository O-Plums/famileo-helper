import path from "node:path";
import process from "node:process";
import { config as loadDotenv } from "dotenv";
import { normalizeLang } from "./i18n.js";

loadDotenv();

function positiveInteger(name, value, fallback) {
  const parsed = Number(value ?? fallback);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return parsed;
}

function required(name, value) {
  if (!value || value.startsWith("replace-with-")) {
    throw new Error(`${name} is required`);
  }
  return value;
}

function resolveFromCwd(value) {
  return path.resolve(process.cwd(), value);
}

export function getConfig({ validateSecrets = true } = {}) {
  const dataDir = resolveFromCwd(process.env.DATA_DIR ?? "./data");
  const config = {
    host: process.env.HOST ?? "127.0.0.1",
    port: positiveInteger("PORT", process.env.PORT, 3210),
    dataDir,
    inboxDir: path.join(dataDir, "inbox"),
    databaseFile: path.join(dataDir, "famileo.db"),
    artifactsDir: path.join(dataDir, "artifacts"),
    pollIntervalMs:
      positiveInteger(
        "POLL_INTERVAL_SECONDS",
        process.env.POLL_INTERVAL_SECONDS,
        300,
      ) * 1_000,
    dashboardUsername: process.env.DASHBOARD_USERNAME ?? "admin",
    dashboardPassword: process.env.DASHBOARD_PASSWORD,
    driveFolderId: process.env.DRIVE_FOLDER_ID,
    googleServiceAccountFile: resolveFromCwd(
      process.env.GOOGLE_SERVICE_ACCOUNT_FILE ?? "./credentials.json",
    ),
    famileoWallUrl:
      process.env.FAMILEO_WALL_URL ??
      "https://www.famileo.com/web-family/#/wall",
    famileoAuthStateFile: resolveFromCwd(
      process.env.FAMILEO_AUTH_STATE_FILE ?? "./auth/famileo-state.json",
    ),
    famileoHeadless:
      (process.env.FAMILEO_HEADLESS ?? "true").toLowerCase() !== "false",
    famileoPadNames: (
      process.env.FAMILEO_PAD_NAMES ??
      "Mimose Obach,Paul Floren,Marie-emmanuelle Miraglio"
    )
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean),
    uiLang: normalizeLang(process.env.UI_LANG ?? process.env.DEFAULT_UI_LANG, "fr"),
  };

  if (validateSecrets) {
    required("DASHBOARD_PASSWORD", config.dashboardPassword);
    required("DRIVE_FOLDER_ID", config.driveFolderId);
  }

  return config;
}
