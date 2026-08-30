import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { google } from "googleapis";
import {
  ensureJpegForPipeline,
  ensureThumb,
  extractPhotoMetadata,
  fileExtension,
  isDriveImageCandidate,
  resolveTakenAt,
  thumbPathFor,
} from "./images.js";

const EXTENSIONS_BY_MIME = new Map([
  ["image/jpeg", ".jpg"],
  ["image/png", ".png"],
  ["image/webp", ".webp"],
  ["image/gif", ".gif"],
  ["image/heic", ".heic"],
  ["image/heif", ".heif"],
]);

export function createDriveAuth(serviceAccountFile) {
  return new google.auth.GoogleAuth({
    keyFile: serviceAccountFile,
    scopes: ["https://www.googleapis.com/auth/drive.readonly"],
  });
}

export function createDriveClient(serviceAccountFile) {
  return google.drive({
    version: "v3",
    auth: createDriveAuth(serviceAccountFile),
  });
}

function readServiceAccountEmail(serviceAccountFile) {
  try {
    const raw = JSON.parse(fs.readFileSync(serviceAccountFile, "utf8"));
    return raw.client_email ?? null;
  } catch {
    return null;
  }
}

/**
 * Confirms the service-account key can obtain a Google access token
 * and that the configured Drive folder is reachable.
 */
export async function verifyDriveAuth({
  drive,
  serviceAccountFile,
  folderId,
  logger = console,
}) {
  const email = readServiceAccountEmail(serviceAccountFile);
  logger.info?.(
    `[drive] Service account: ${email ?? "(unknown email in key file)"}`,
  );
  logger.info?.(`[drive] Key file: ${serviceAccountFile}`);
  logger.info?.(`[drive] Folder ID: ${folderId}`);

  const auth = createDriveAuth(serviceAccountFile);
  const token = await auth.getAccessToken();
  if (!token) {
    throw new Error("Google auth did not return an access token.");
  }
  logger.info?.("[drive] Google OAuth access token obtained.");

  const about = await drive.about.get({
    fields: "user(displayName,emailAddress)",
  });
  const driveUser =
    about.data?.user?.emailAddress ||
    about.data?.user?.displayName ||
    "service account";
  logger.info?.(`[drive] Drive API accepted token (user: ${driveUser}).`);

  const images = await listFolderImages(drive, folderId);
  logger.info?.(
    `[drive] Auth OK · folder reachable · ${images.length} image(s) currently visible (jpg/png/webp/gif/heic…).`,
  );
  return { email, imageCount: images.length };
}

export async function listFolderImages(drive, folderId) {
  const files = [];
  let pageToken;

  do {
    const response = await drive.files.list({
      q: `'${folderId.replaceAll("'", "\\'")}' in parents and trashed = false`,
      spaces: "drive",
      pageSize: 100,
      pageToken,
      orderBy: "createdTime",
      fields:
        "nextPageToken, files(id,name,mimeType,createdTime,modifiedTime,size,imageMediaMetadata(time))",
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
    });
    files.push(...(response.data.files ?? []).filter(isDriveImageCandidate));
    pageToken = response.data.nextPageToken ?? undefined;
  } while (pageToken);

  return files;
}

function uniqueCaptureTime(times = []) {
  const unique = [...new Set(times.filter(Boolean))];
  return unique.length === 1 ? unique[0] : null;
}

function applyDriveCaptureDates(files, store) {
  const timesById = new Map();
  const timesByName = new Map();
  for (const file of files) {
    const takenAt = resolveTakenAt({
      driveName: file.name,
      driveImageTime: file.imageMediaMetadata?.time,
    });
    if (!takenAt) {
      continue;
    }
    if (file.id) {
      timesById.set(file.id, takenAt);
    }
    if (file.name) {
      const list = timesByName.get(file.name) ?? [];
      list.push(takenAt);
      timesByName.set(file.name, list);
    }
  }
  for (const photo of store.listPhotos()) {
    if (photo.taken_at) {
      continue;
    }
    const takenAt =
      timesById.get(photo.drive_file_id) ||
      uniqueCaptureTime(timesByName.get(photo.drive_name));
    if (takenAt) {
      store.fillCaptureMetadata(photo.id, { takenAt });
    }
  }
}

function safeExtension(file) {
  const fromMime = EXTENSIONS_BY_MIME.get((file.mimeType ?? "").toLowerCase());
  if (fromMime) {
    return fromMime;
  }
  const original = fileExtension(file.name ?? "");
  if (/^\.[a-z0-9]{1,5}$/.test(original)) {
    return original;
  }
  return ".image";
}

async function removeLocalPhoto(localPath) {
  if (!localPath) {
    return;
  }
  await fsp.rm(localPath, { force: true });
  await fsp.rm(thumbPathFor(localPath), { force: true });
}

function collapseDuplicateNames(store, liveIds, logger) {
  const seen = new Set();
  for (const photo of store.listPhotos()) {
    if (seen.has(photo.drive_name)) {
      continue;
    }
    seen.add(photo.drive_name);
    const group = store.findPhotosByDriveName(photo.drive_name);
    if (group.length < 2) {
      continue;
    }
    const ranked = [...group].sort((left, right) => {
      const score = (item) =>
        (liveIds.has(item.drive_file_id) ? 4 : 0) +
        (item.local_path && fs.existsSync(item.local_path) ? 2 : 0) +
        Number(item.id) / 1e9;
      return score(right) - score(left);
    });
    const keep = ranked[0];
    for (const extra of ranked.slice(1)) {
      if (extra.local_path && extra.local_path !== keep.local_path) {
        fs.rmSync(extra.local_path, { force: true });
        fs.rmSync(thumbPathFor(extra.local_path), { force: true });
      }
      store.removePhoto(extra.id);
      logger.info?.(
        `[drive] Removed duplicate ${extra.drive_name} (#${extra.id})`,
      );
    }
  }
}

async function downloadFile(drive, file, inboxDir) {
  await fsp.mkdir(inboxDir, { recursive: true, mode: 0o700 });
  const finalPath = path.join(inboxDir, `${file.id}${safeExtension(file)}`);
  const temporaryPath = `${finalPath}.part`;
  const response = await drive.files.get(
    { fileId: file.id, alt: "media", supportsAllDrives: true },
    { responseType: "stream" },
  );

  try {
    await pipeline(
      response.data,
      fs.createWriteStream(temporaryPath, { mode: 0o600 }),
    );
    await fsp.rename(temporaryPath, finalPath);
    return finalPath;
  } catch (error) {
    await fsp.rm(temporaryPath, { force: true });
    throw error;
  }
}

export async function importNewDrivePhotos({
  drive,
  folderId,
  inboxDir,
  store,
  logger = console,
}) {
  const startedAt = Date.now();
  const files = await listFolderImages(drive, folderId);
  let imported = 0;
  let skipped = 0;
  let failed = 0;
  let converted = 0;

  applyDriveCaptureDates(files, store);
  const liveIds = new Set(files.map((file) => file.id).filter(Boolean));
  collapseDuplicateNames(store, liveIds, logger);

  for (const file of files) {
    if (!file.id) {
      skipped += 1;
      continue;
    }
    const existing = store.getPhotoByDriveFileId(file.id);
    if (existing?.local_path && fs.existsSync(existing.local_path)) {
      skipped += 1;
      continue;
    }
    const sameName = store
      .findPhotosByDriveName(file.name ?? "")
      .find((photo) => photo.drive_file_id !== file.id);

    let localPath;
    try {
      logger.info?.(
        `[drive] Downloading new photo: ${file.name} (${file.mimeType || "unknown type"})`,
      );
      localPath = await downloadFile(drive, file, inboxDir);
      const metadata = await extractPhotoMetadata(localPath);
      if (metadata.takenAt) {
        logger.info?.(
          `[drive] EXIF date: ${metadata.takenAt}${metadata.locationLabel ? ` · GPS ${metadata.locationLabel}` : ""}`,
        );
      }
      const prepared = await ensureJpegForPipeline(
        localPath,
        { name: file.name, mimeType: file.mimeType },
        logger,
      );
      localPath = prepared.localPath;
      if (prepared.converted) {
        converted += 1;
      }

      const record = {
        driveFileId: file.id,
        driveName: file.name ?? file.id,
        mimeType: prepared.mimeType,
        localPath: prepared.localPath,
        takenAt: resolveTakenAt({
          exifTakenAt: metadata.takenAt,
          driveName: file.name,
          driveImageTime: file.imageMediaMetadata?.time,
        }),
        locationLabel: metadata.locationLabel,
      };

      let queued = false;
      if (existing) {
        if (existing.local_path && existing.local_path !== prepared.localPath) {
          await removeLocalPhoto(existing.local_path);
        }
        queued = store.replacePhotoFile(existing.id, record) > 0;
      } else if (sameName) {
        if (sameName.local_path && sameName.local_path !== prepared.localPath) {
          await removeLocalPhoto(sameName.local_path);
        }
        queued = store.replacePhotoFile(sameName.id, record) > 0;
      }
      if (!queued) {
        queued = store.addPhoto(record);
      }
      if (!queued) {
        await fsp.rm(prepared.localPath, { force: true });
      }

      if (!queued) {
        skipped += 1;
      } else {
        imported += 1;
        logger.info?.(
          `[drive] Queued for review: ${file.name}${prepared.converted ? " (converted HEIC→JPG)" : ""}`,
        );
        ensureThumb(prepared.localPath).catch((error) => {
          logger.warn?.(
            `[drive] Thumbnail skipped for ${file.name}: ${error.message || error}`,
          );
        });
      }
    } catch (error) {
      failed += 1;
      if (localPath) {
        await fsp.rm(localPath, { force: true });
        await fsp.rm(`${localPath.replace(/\.(heic|heif)$/i, "")}.jpg`, {
          force: true,
        });
      }
      logger.error?.(
        `[drive] Could not import ${file.name ?? file.id}:`,
        error.message || error,
      );
    }
  }

  return {
    scanned: files.length,
    imported,
    skipped,
    failed,
    converted,
    durationMs: Date.now() - startedAt,
  };
}
