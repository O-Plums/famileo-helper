#!/usr/bin/env node
/**
 * Opt-in end-to-end publish against real Famileo.
 * Usage:
 *   FAMILEO_E2E=1 node scripts/famileo-e2e-publish.js ./path/to/test.jpg "Test caption"
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { getConfig } from "../src/config.js";
import { publishToFamileo } from "../src/famileo.js";

if (process.env.FAMILEO_E2E !== "1") {
  console.error("Refusing to run. Set FAMILEO_E2E=1 to publish a real test photo.");
  process.exit(1);
}

const [, , imagePath, ...captionParts] = process.argv;
const caption = captionParts.join(" ").trim();

if (!imagePath || !caption) {
  console.error(
    'Usage: FAMILEO_E2E=1 node scripts/famileo-e2e-publish.js ./photo.jpg "Caption text"',
  );
  process.exit(1);
}

const absolute = path.resolve(imagePath);
if (!fs.existsSync(absolute)) {
  console.error(`File not found: ${absolute}`);
  process.exit(1);
}

const config = getConfig({ validateSecrets: false });
publishToFamileo(config, { localPath: absolute, caption })
  .then((result) => {
    console.log(`Published Famileo post ${result.reference} on pad ${result.padId}`);
  })
  .catch((error) => {
    console.error(error.message || error);
    process.exitCode = 1;
  });
