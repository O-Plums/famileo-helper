#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { chromium } from "playwright";
import { getConfig } from "../src/config.js";
import {
  dismissCookieBanner,
  ensureRememberMe,
  verifySession,
  waitForAuthenticatedSession,
} from "../src/famileo.js";

async function main() {
  const config = getConfig({ validateSecrets: false });
  fs.mkdirSync(path.dirname(config.famileoAuthStateFile), {
    recursive: true,
    mode: 0o700,
  });
  fs.mkdirSync(config.artifactsDir, { recursive: true, mode: 0o700 });

  console.log("Opening Famileo in a visible browser.");
  console.log("1. Accept or refuse cookies if asked.");
  console.log("2. Sign in with your Famileo account.");
  console.log("3. Wait until the family wall is visible.");
  console.log("This window stays open until login succeeds.\n");

  const browser = await chromium.launch({
    headless: false,
    slowMo: 50,
  });
  const context = await browser.newContext({
    locale: "fr-FR",
    viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage();

  try {
    await page.goto("https://www.famileo.com/login", {
      waitUntil: "domcontentloaded",
    });
    await dismissCookieBanner(page);
    const remembered = await ensureRememberMe(page);
    if (remembered) {
      console.log('Checked "Remember me" / "Se souvenir de moi".');
    } else {
      console.log(
        'Tip: tick "Se souvenir de moi" / "Remember me" before signing in.',
      );
    }

    console.log("Complete the login in the browser window…");
    await waitForAuthenticatedSession(page, config.famileoWallUrl);

    await page.goto(config.famileoWallUrl, { waitUntil: "domcontentloaded" });
    await dismissCookieBanner(page);
    if (page.url().includes("/login")) {
      throw new Error("Still on the login page after authentication.");
    }

    await context.storageState({ path: config.famileoAuthStateFile });
    fs.chmodSync(config.famileoAuthStateFile, 0o600);
    console.log(`\nSaved session to ${config.famileoAuthStateFile}`);
  } catch (error) {
    const screenshot = path.join(
      config.artifactsDir,
      `login-failed-${Date.now()}.png`,
    );
    try {
      await page.screenshot({ path: screenshot, fullPage: true });
      console.error(`Login failed. Screenshot: ${screenshot}`);
    } catch {
      // ignore
    }
    throw error;
  } finally {
    await browser.close();
  }

  const rl = readline.createInterface({ input, output });
  try {
    const answer = (
      await rl.question(
        "Verify the saved session against Famileo APIs now? [Y/n] ",
      )
    )
      .trim()
      .toLowerCase();
    if (answer === "n" || answer === "no") {
      console.log("Skipped API verification.");
      return;
    }
  } finally {
    rl.close();
  }

  const check = await verifySession({
    ...config,
    famileoHeadless: true,
  });
  console.log(
    `Session OK · pad ${check.padId}${check.padName ? ` (${check.padName})` : ""} · ${check.padCount} pad(s)`,
  );
  console.log(
    "Note: login uses reCAPTCHA in the browser. Unattended publishing reuses this saved session and Famileo HTTP APIs (no password stored).",
  );
}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
