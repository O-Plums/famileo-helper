#!/usr/bin/env node
import fs from "node:fs";
import process from "node:process";
import { getConfig } from "./config.js";
import {
  createDriveClient,
  importNewDrivePhotos,
  verifyDriveAuth,
} from "./drive.js";
import { publishToFamileo, fetchGazetteStatus, createGazetteStatusProvider } from "./famileo.js";
import { createPublisher } from "./publisher.js";
import { PhotoStore } from "./store.js";
import { backfillMissingCaptureDates, warmThumbs } from "./images.js";
import { createWebApp } from "./web.js";

function stamp() {
  return new Date().toISOString();
}

async function main() {
  const config = getConfig();
  fs.mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(config.inboxDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(config.artifactsDir, { recursive: true, mode: 0o700 });

  console.info(`[${stamp()}] Starting Famileo Gazette Automation`);
  console.info(
    `[${stamp()}] Poll every ${config.pollIntervalMs / 1000}s · dashboard http://${config.host}:${config.port}`,
  );

  const store = new PhotoStore(config.databaseFile);
  const recovered = store.recoverInterruptedPublishes();
  if (recovered > 0) {
    console.warn(
      `[${stamp()}] Recovered ${recovered} interrupted publish job(s) as failed.`,
    );
  }

  const drive = createDriveClient(config.googleServiceAccountFile);

  try {
    await verifyDriveAuth({
      drive,
      serviceAccountFile: config.googleServiceAccountFile,
      folderId: config.driveFolderId,
    });
  } catch (error) {
    console.error(`[${stamp()}] [drive] Google auth / folder check FAILED`);
    console.error(`[${stamp()}] [drive] ${error.message || error}`);
    console.error(
      `[${stamp()}] [drive] Share the Drive folder with the service-account email, then restart.`,
    );
    process.exitCode = 1;
    store.close();
    return;
  }

  const publisher = createPublisher({
    store,
    publishToFamileo,
    config,
    logger: console,
  });

  const getGazetteStatus = createGazetteStatusProvider(
    () => fetchGazetteStatus(config),
    { ttlMs: 60_000 },
  );

  // Warm the Famileo status cache without blocking startup if offline.
  getGazetteStatus().then((status) => {
    if (status?.ok) {
      const summary = (status.gazettes || [])
        .map((gazette) => `${gazette.padName} ${gazette.used}/${gazette.limit}`)
        .join(" · ");
      console.info(
        `[${stamp()}] [famileo] ${status.publishableCount}/${status.padCount} gazette(s) prête(s) · ${summary}`,
      );
    } else if (status?.error) {
      console.warn(`[${stamp()}] [famileo] Status unavailable: ${status.error}`);
    }
  });

  let drivePoll = null;
  async function pollDrive(reason = "interval") {
    if (drivePoll) {
      return drivePoll;
    }
    drivePoll = (async () => {
      const started = stamp();
      console.info(`[${started}] [drive] Poll start (${reason})`);
      try {
        const result = await importNewDrivePhotos({
          drive,
          folderId: config.driveFolderId,
          inboxDir: config.inboxDir,
          store,
        });
        console.info(
          `[${stamp()}] [drive] Poll done in ${result.durationMs}ms · scanned=${result.scanned} imported=${result.imported} converted_heic=${result.converted} already_known=${result.skipped} failed=${result.failed}`,
        );
        return result;
      } catch (error) {
        console.error(
          `[${stamp()}] [drive] Poll FAILED:`,
          error.message || error,
        );
        throw error;
      } finally {
        drivePoll = null;
      }
    })();
    return drivePoll;
  }

  const liveReload = process.execArgv.some(
    (arg) => arg === "--watch" || arg.startsWith("--watch-path"),
  );

  const app = createWebApp({
    store,
    publishPhoto: publisher.publishPhoto,
    getGazetteStatus,
    famileoAuthStateFile: config.famileoAuthStateFile,
    defaultLang: config.uiLang,
    liveReload,
    syncDrive: () => pollDrive("manual"),
  });

  const server = app.listen(config.port, config.host, () => {
    console.info(
      `[${stamp()}] Dashboard ready on http://${config.host}:${config.port}`,
    );
  });

  await backfillMissingCaptureDates(
    store.listPhotos(),
    (id, meta) => store.fillCaptureMetadata(id, meta),
    console,
  );

  warmThumbs(store.listPhotos(), console).then((ready) => {
    const total = store.listPhotos().length;
    if (total) {
      console.info(`[${stamp()}] Thumbnails ready ${ready}/${total}`);
    }
  });

  await pollDrive("startup").catch(() => {});
  const pollTimer = setInterval(
    () => pollDrive("interval").catch(() => {}),
    config.pollIntervalMs,
  );
  pollTimer.unref?.();

  async function shutdown(signal) {
    console.info(`[${stamp()}] Shutting down (${signal})…`);
    clearInterval(pollTimer);
    await new Promise((resolve) => server.close(resolve));
    store.close();
    process.exit(0);
  }

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
