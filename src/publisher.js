/**
 * Single-flight publisher: claim → publish → mark published/failed.
 * Concurrent Publish clicks on the same photo are ignored after the first claim.
 */
export function createPublisher({ store, publishToFamileo, config, logger = console }) {
  let active = null;

  function latestTakenAt(photos) {
    return (
      photos
        .map((photo) => photo.taken_at)
        .filter(Boolean)
        .sort()
        .at(-1) || null
    );
  }

  async function publishPhoto(id, caption, options = {}) {
    if (active) {
      throw new Error("Another photo is already being published. Wait for it to finish.");
    }

    const extraIds = Array.isArray(options.extraIds) ? options.extraIds : [];
    const isMontage = extraIds.length > 0;

    const run = (async () => {
      let photos = [];
      if (isMontage) {
        const claimed = store.claimMontage(id, extraIds, caption);
        if (!claimed) {
          throw new Error("This photo is not available to publish (already publishing or done).");
        }
        photos = [claimed.primary, ...claimed.extras];
      } else {
        const claimed = store.claimForPublishing(id, caption);
        if (!claimed) {
          throw new Error("This photo is not available to publish (already publishing or done).");
        }
        photos = [claimed];
      }

      const [primary, ...extras] = photos;
      try {
        const result = await publishToFamileo(config, {
          localPath: primary.local_path,
          extraPaths: extras.map((photo) => photo.local_path),
          caption: primary.caption,
          takenAt: latestTakenAt(photos),
          layout: options.layout,
          montageTemplate: options.montageTemplate,
        });
        for (const photo of photos) {
          if (!store.markPublished(photo.id, result.reference ?? null)) {
            throw new Error(
              "Famileo accepted the post, but local state could not be updated. Check Famileo before retrying.",
            );
          }
        }
        logger.info?.(
          `Published photo ${primary.id} as Famileo post ${result.reference}`,
        );
        return result;
      } catch (error) {
        for (const photo of photos) {
          store.markFailed(photo.id, error.message || error);
        }
        throw error;
      }
    })();

    active = run;
    try {
      return await run;
    } finally {
      if (active === run) {
        active = null;
      }
    }
  }

  return {
    publishPhoto,
    isBusy() {
      return Boolean(active);
    },
  };
}
