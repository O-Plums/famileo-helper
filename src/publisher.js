/**
 * Single-flight publisher: claim → publish → mark published/failed.
 * Concurrent Publish clicks on the same photo are ignored after the first claim.
 */
export function createPublisher({ store, publishToFamileo, config, logger = console }) {
  let active = null;

  async function publishPhoto(id, caption, options = {}) {
    if (active) {
      throw new Error("Another photo is already being published. Wait for it to finish.");
    }

    const run = (async () => {
      const claimed = store.claimForPublishing(id, caption);
      if (!claimed) {
        throw new Error("This photo is not available to publish (already publishing or done).");
      }

      try {
        const result = await publishToFamileo(config, {
          localPath: claimed.local_path,
          caption: claimed.caption,
          takenAt: claimed.taken_at || null,
          layout: options.layout,
        });
        const marked = store.markPublished(claimed.id, result.reference ?? null);
        if (!marked) {
          throw new Error(
            "Famileo accepted the post, but local state could not be updated. Check Famileo before retrying.",
          );
        }
        logger.info?.(
          `Published photo ${claimed.id} as Famileo post ${result.reference}`,
        );
        return result;
      } catch (error) {
        store.markFailed(claimed.id, error.message || error);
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
