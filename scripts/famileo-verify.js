#!/usr/bin/env node
import { getConfig } from "../src/config.js";
import { verifySession } from "../src/famileo.js";

const config = getConfig({ validateSecrets: false });
verifySession(config)
  .then((result) => {
    console.log(
      `OK · pad ${result.padId}${result.padName ? ` (${result.padName})` : ""} · ${result.padCount} pad(s)`,
    );
  })
  .catch((error) => {
    console.error(error.message || error);
    process.exitCode = 1;
  });
