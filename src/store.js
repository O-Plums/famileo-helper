import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

const STATUSES = new Set([
  "pending",
  "publishing",
  "published",
  "skipped",
  "failed",
]);

export class PhotoStore {
  constructor(databaseFile) {
    fs.mkdirSync(path.dirname(databaseFile), { recursive: true, mode: 0o700 });
    this.db = new Database(databaseFile);
    this.db.pragma("busy_timeout = 5000");
    this.db.exec(
      fs.readFileSync(new URL("./schema.sql", import.meta.url), "utf8"),
    );
    this.ensureColumn("taken_at", "TEXT");
    this.ensureColumn("location_label", "TEXT");
  }

  ensureColumn(name, typeSql) {
    const columns = this.db.prepare("PRAGMA table_info(photos)").all();
    if (!columns.some((column) => column.name === name)) {
      this.db.exec(`ALTER TABLE photos ADD COLUMN ${name} ${typeSql}`);
    }
  }

  close() {
    this.db.close();
  }

  recoverInterruptedPublishes() {
    return this.db
      .prepare(
        `UPDATE photos
         SET status = 'failed',
             last_error = 'Publishing was interrupted; verify Famileo before retrying.',
             updated_at = CURRENT_TIMESTAMP
         WHERE status = 'publishing'`,
      )
      .run().changes;
  }

  getPhotoByDriveFileId(driveFileId) {
    return this.db
      .prepare("SELECT * FROM photos WHERE drive_file_id = ?")
      .get(driveFileId);
  }

  findPhotosByDriveName(driveName) {
    return this.db
      .prepare(
        `SELECT * FROM photos
         WHERE drive_name = ? AND status IN ('pending', 'failed')
         ORDER BY id ASC`,
      )
      .all(driveName);
  }

  replacePhotoFile(
    id,
    {
      driveFileId,
      mimeType,
      localPath,
      takenAt = null,
      locationLabel = null,
    },
  ) {
    return this.db
      .prepare(
        `UPDATE photos
         SET drive_file_id = ?,
             mime_type = ?,
             local_path = ?,
             taken_at = COALESCE(?, taken_at),
             location_label = COALESCE(?, location_label),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status IN ('pending', 'failed')`,
      )
      .run(driveFileId, mimeType, localPath, takenAt, locationLabel, id)
      .changes;
  }

  removePhoto(id) {
    return this.db.prepare("DELETE FROM photos WHERE id = ?").run(id).changes;
  }

  addPhoto({
    driveFileId,
    driveName,
    mimeType,
    localPath,
    takenAt = null,
    locationLabel = null,
  }) {
    const result = this.db
      .prepare(
        `INSERT OR IGNORE INTO photos
          (drive_file_id, drive_name, mime_type, local_path, taken_at, location_label)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        driveFileId,
        driveName,
        mimeType,
        localPath,
        takenAt,
        locationLabel,
      );
    return result.changes === 1;
  }

  listPhotos(status = null) {
    if (status && !STATUSES.has(status)) {
      throw new Error(`Unknown status: ${status}`);
    }
    if (status) {
      return this.db
        .prepare(
          `SELECT * FROM photos WHERE status = ?
           ORDER BY COALESCE(taken_at, imported_at) ASC, id ASC`,
        )
        .all(status);
    }
    return this.db
      .prepare(
        "SELECT * FROM photos ORDER BY COALESCE(taken_at, imported_at) ASC, id ASC",
      )
      .all();
  }

  setTakenAt(id, takenAt) {
    if (!takenAt) {
      return 0;
    }
    return this.db
      .prepare(
        `UPDATE photos
         SET taken_at = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status IN ('pending', 'failed')`,
      )
      .run(takenAt, id).changes;
  }

  fillCaptureMetadata(id, { takenAt = null, locationLabel = null } = {}) {
    return this.db
      .prepare(
        `UPDATE photos
         SET taken_at = COALESCE(taken_at, ?),
             location_label = COALESCE(location_label, ?),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
      )
      .run(takenAt, locationLabel, id).changes;
  }

  getPhoto(id) {
    return this.db.prepare("SELECT * FROM photos WHERE id = ?").get(id);
  }

  updateCaption(id, caption) {
    return this.db
      .prepare(
        `UPDATE photos
         SET caption = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status IN ('pending', 'failed')`,
      )
      .run(caption.trim(), id).changes;
  }

  claimForPublishing(id, caption) {
    return this.db.transaction(() => {
      const cleanCaption = caption.trim();
      if (!cleanCaption) {
        throw new Error("A caption is required before publishing.");
      }
      const result = this.db
        .prepare(
          `UPDATE photos
           SET caption = ?, status = 'publishing', last_error = NULL,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND status IN ('pending', 'failed')`,
        )
        .run(cleanCaption, id);
      return result.changes === 1 ? this.getPhoto(id) : null;
    })();
  }

  claimMontage(primaryId, extraIds, caption) {
    const extras = [...new Set(extraIds.map(Number))].filter((id) => id !== primaryId);
    if (extras.length < 1 || extras.length > 3) {
      throw new Error("A montage needs 2 to 4 photos.");
    }
    return this.db.transaction(() => {
      const primary = this.claimForPublishing(primaryId, caption);
      if (!primary) {
        return null;
      }
      const claimedExtras = [];
      for (const id of extras) {
        const result = this.db
          .prepare(
            `UPDATE photos
             SET caption = ?, status = 'publishing', last_error = NULL,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = ? AND status IN ('pending', 'failed')`,
          )
          .run(primary.caption, id);
        if (result.changes !== 1) {
          throw new Error("A montage photo is no longer available.");
        }
        claimedExtras.push(this.getPhoto(id));
      }
      return { primary, extras: claimedExtras };
    })();
  }

  markPublished(id, famileoReference = null) {
    return this.db
      .prepare(
        `UPDATE photos
         SET status = 'published', famileo_reference = ?, published_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP, last_error = NULL
         WHERE id = ? AND status = 'publishing'`,
      )
      .run(famileoReference, id).changes;
  }

  markFailed(id, error) {
    return this.db
      .prepare(
        `UPDATE photos
         SET status = 'failed', last_error = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status = 'publishing'`,
      )
      .run(String(error).slice(0, 2_000), id).changes;
  }

  skip(id) {
    return this.db
      .prepare(
        `UPDATE photos
         SET status = 'skipped', updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status IN ('pending', 'failed')`,
      )
      .run(id).changes;
  }
}
