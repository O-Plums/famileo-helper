import fsp from "node:fs/promises";
import path from "node:path";
import convert from "heic-convert";
import exifr from "exifr";
import sharp from "sharp";

const HEIC_EXTENSIONS = new Set([".heic", ".heif"]);
const HEIC_MIME_TYPES = new Set([
  "image/heic",
  "image/heif",
  "image/heic-sequence",
  "image/heif-sequence",
]);

const IMAGE_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".gif",
  ".heic",
  ".heif",
  ".tif",
  ".tiff",
  ".bmp",
]);

export function fileExtension(name = "") {
  return path.extname(name).toLowerCase();
}

export function isHeicLike({ name = "", mimeType = "" } = {}) {
  const ext = fileExtension(name);
  const mime = mimeType.toLowerCase();
  return HEIC_EXTENSIONS.has(ext) || HEIC_MIME_TYPES.has(mime);
}

export function isDriveImageCandidate(file) {
  const mime = (file.mimeType ?? "").toLowerCase();
  if (mime.startsWith("image/")) {
    return true;
  }
  // Drive sometimes labels HEIC as application/octet-stream.
  return IMAGE_EXTENSIONS.has(fileExtension(file.name));
}

function formatGpsLabel(latitude, longitude) {
  if (
    typeof latitude !== "number" ||
    typeof longitude !== "number" ||
    Number.isNaN(latitude) ||
    Number.isNaN(longitude)
  ) {
    return null;
  }
  const latRef = latitude >= 0 ? "N" : "S";
  const lonRef = longitude >= 0 ? "E" : "W";
  return `${Math.abs(latitude).toFixed(5)}°${latRef}, ${Math.abs(longitude).toFixed(5)}°${lonRef}`;
}

/**
 * Read capture date/time (+ optional GPS) from the original image bytes.
 * Must run before HEIC→JPEG conversion, which drops EXIF.
 */
export async function extractPhotoMetadata(filePath) {
  try {
    const parsed = await exifr.parse(filePath, {
      pick: [
        "DateTimeOriginal",
        "CreateDate",
        "DateTimeDigitized",
        "ModifyDate",
        "latitude",
        "longitude",
      ],
      translateKeys: false,
      reviveValues: true,
    });

    const rawDate =
      parsed?.DateTimeOriginal ||
      parsed?.CreateDate ||
      parsed?.DateTimeDigitized ||
      parsed?.ModifyDate ||
      null;

    let takenAt = null;
    if (rawDate instanceof Date && !Number.isNaN(rawDate.getTime())) {
      // Famileo rejects future dates for auto-dating; clamp to now.
      takenAt = (rawDate > new Date() ? new Date() : rawDate).toISOString();
    }

    const locationLabel = formatGpsLabel(parsed?.latitude, parsed?.longitude);

    return {
      takenAt,
      latitude: typeof parsed?.latitude === "number" ? parsed.latitude : null,
      longitude: typeof parsed?.longitude === "number" ? parsed.longitude : null,
      locationLabel,
    };
  } catch {
    return {
      takenAt: null,
      latitude: null,
      longitude: null,
      locationLabel: null,
    };
  }
}

/**
 * Convert Apple HEIC/HEIF to JPEG for dashboard preview + Famileo upload.
 * Returns the JPEG path and deletes the original HEIC on success.
 * Call extractPhotoMetadata() on the original path first.
 */
export async function ensureJpegForPipeline(localPath, { name, mimeType } = {}, logger = console) {
  if (!isHeicLike({ name: name ?? localPath, mimeType })) {
    return {
      localPath,
      mimeType: mimeType || guessMimeFromPath(localPath),
      converted: false,
    };
  }

  const jpegPath = localPath.replace(/\.(heic|heif)$/i, "") + ".jpg";
  logger.info?.(`[drive] Converting HEIC → JPEG: ${path.basename(localPath)}`);

  const inputBuffer = await fsp.readFile(localPath);
  const outputBuffer = await convert({
    buffer: inputBuffer,
    format: "JPEG",
    quality: 0.92,
  });

  await fsp.writeFile(jpegPath, Buffer.from(outputBuffer), { mode: 0o600 });
  await fsp.rm(localPath, { force: true });

  logger.info?.(`[drive] Converted to ${path.basename(jpegPath)}`);
  return {
    localPath: jpegPath,
    mimeType: "image/jpeg",
    converted: true,
  };
}

const THUMB_MAX_EDGE = 360;
const thumbJobs = new Map();

export function thumbPathFor(localPath) {
  const ext = path.extname(localPath);
  const base = ext ? localPath.slice(0, -ext.length) : localPath;
  return `${base}.thumb.jpg`;
}

/**
 * Dashboard-sized JPEG next to the original. Reuses the file if it is already
 * newer than the source. Concurrent callers share the same in-flight job.
 */
export function ensureThumb(localPath) {
  const existing = thumbJobs.get(localPath);
  if (existing) {
    return existing;
  }
  const job = createThumb(localPath).finally(() => {
    thumbJobs.delete(localPath);
  });
  thumbJobs.set(localPath, job);
  return job;
}

async function createThumb(localPath) {
  const thumbPath = thumbPathFor(localPath);
  const source = await fsp.stat(localPath);
  try {
    const thumb = await fsp.stat(thumbPath);
    if (thumb.mtimeMs >= source.mtimeMs && thumb.size > 0) {
      return thumbPath;
    }
  } catch {
    // Missing thumb is the usual first-request case.
  }

  const temporaryPath = `${thumbPath}.part`;
  try {
    await sharp(localPath)
      .autoOrient()
      .resize(THUMB_MAX_EDGE, THUMB_MAX_EDGE, {
        fit: "inside",
        withoutEnlargement: true,
      })
      .jpeg({ quality: 70, mozjpeg: true })
      .toFile(temporaryPath);
    await fsp.chmod(temporaryPath, 0o600);
    await fsp.rename(temporaryPath, thumbPath);
    return thumbPath;
  } catch (error) {
    await fsp.rm(temporaryPath, { force: true });
    throw error;
  }
}

export async function warmThumbs(photos = [], logger = console) {
  let ready = 0;
  for (const photo of photos) {
    if (!photo?.local_path) {
      continue;
    }
    try {
      await ensureThumb(photo.local_path);
      ready += 1;
    } catch (error) {
      logger.warn?.(
        `[thumbs] ${path.basename(photo.local_path)}: ${error.message || error}`,
      );
    }
  }
  return ready;
}

function guessMimeFromPath(filePath) {
  switch (fileExtension(filePath)) {
    case ".png":
      return "image/png";
    case ".webp":
      return "image/webp";
    case ".gif":
      return "image/gif";
    case ".heic":
      return "image/heic";
    case ".heif":
      return "image/heif";
    default:
      return "image/jpeg";
  }
}
