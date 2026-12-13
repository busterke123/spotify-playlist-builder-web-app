// Entry point for the scheduled GitHub Actions rebuild (.github/workflows/scheduled-rebuild.yml).
// Bundled by `npm run build:automation` into automation-dist/scheduled-rebuild.mjs, which the
// workflow runs with plain Node and no installed dependencies.
import { writeFileSync } from "node:fs";
import { defaultConfigPath, parseRepoReference } from "../src/lib/configSync";
import {
  formatReportNotification,
  reportHasFailures,
  runScheduledRebuild,
  sendNtfyNotification
} from "../src/lib/scheduledRebuild";
import type { NtfyNotification } from "../src/lib/scheduledRebuild";
import { refreshTokenExpiry } from "../src/lib/spotifyAuth";
import type { RefreshTokenExpiry } from "../src/lib/spotifyAuth";

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required setting ${name}.`);
  }
  return value;
}

function mask(value: string): void {
  if (value && process.env.GITHUB_ACTIONS === "true") {
    process.stdout.write(`::add-mask::${value}\n`);
  }
}

function runURL(): string | undefined {
  const { GITHUB_SERVER_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID } = process.env;
  return GITHUB_SERVER_URL && GITHUB_REPOSITORY && GITHUB_RUN_ID
    ? `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`
    : undefined;
}

async function notify(notification: NtfyNotification): Promise<void> {
  const topic = process.env.NTFY_TOPIC?.trim();
  if (!topic) {
    console.log("NTFY_TOPIC not set; skipping notification.");
    return;
  }
  await sendNtfyNotification(
    {
      server: process.env.NTFY_SERVER?.trim() || "https://ntfy.sh",
      topic,
      accessToken: process.env.NTFY_ACCESS_TOKEN?.trim() || undefined,
      clickURL: runURL()
    },
    notification
  );
  const marker = process.env.NOTIFIED_MARKER_FILE;
  if (marker) {
    writeFileSync(marker, "notified\n");
  }
}

/** Reads AUTOMATION_TOKEN_CREATED, the date the automation token was created, to warn before it stops working. */
function automationTokenExpiry(): RefreshTokenExpiry | null {
  const createdOn = process.env.AUTOMATION_TOKEN_CREATED?.trim();
  if (!createdOn) {
    console.log(
      "::notice::Set the AUTOMATION_TOKEN_CREATED variable to the date you created the automation token (like 2026-12-12) to be warned before Spotify stops accepting it."
    );
    return null;
  }
  const expiry = refreshTokenExpiry(createdOn);
  if (!expiry) {
    console.log("::warning::AUTOMATION_TOKEN_CREATED must be a date like 2026-12-12.");
    return null;
  }
  console.log(`Spotify accepts the automation token until ${expiry.expiresOn} (${expiry.daysLeft} days left).`);
  return expiry;
}

async function main(): Promise<number> {
  // Mask every credential before anything can print.
  for (const name of ["SPOTIFY_REFRESH_TOKEN", "CONFIG_REPO_TOKEN", "NTFY_TOPIC", "NTFY_ACCESS_TOKEN"]) {
    mask(process.env[name]?.trim() ?? "");
  }

  const repo = parseRepoReference(requiredEnv("CONFIG_REPO"));
  if (!repo) {
    throw new Error("CONFIG_REPO must look like owner/repo.");
  }
  const rotatedTokenFile = process.env.ROTATED_TOKEN_FILE;
  const dryRun = process.env.DRY_RUN === "true";
  const tokenExpiry = automationTokenExpiry();

  const report = await runScheduledRebuild({
    configTarget: {
      ...repo,
      path: process.env.CONFIG_PATH?.trim() || defaultConfigPath,
      token: requiredEnv("CONFIG_REPO_TOKEN")
    },
    spotifyClientID: requiredEnv("SPOTIFY_CLIENT_ID"),
    spotifyRefreshToken: requiredEnv("SPOTIFY_REFRESH_TOKEN"),
    dryRun,
    onSecretValue: mask,
    onRefreshTokenRotated: (refreshToken) => {
      if (!rotatedTokenFile) {
        console.log("::warning::Spotify rotated the refresh token, but ROTATED_TOKEN_FILE is not set.");
        return;
      }
      writeFileSync(rotatedTokenFile, refreshToken, { mode: 0o600 });
      console.log("Spotify returned a new refresh token; it will be saved to the repo secret.");
    },
    log: (message) => console.log(message)
  });

  await notify(formatReportNotification(report, tokenExpiry));
  return reportHasFailures(report) || report.historyError ? 1 : 0;
}

main()
  .then((exitCode) => {
    process.exitCode = exitCode;
  })
  .catch(async (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.log(`::error::${message}`);
    try {
      await notify({
        title: "Scheduled playlist rebuild failed",
        message,
        priority: 4,
        tags: ["rotating_light", "headphones"]
      });
    } catch (notifyError) {
      console.log(`::warning::Could not send ntfy notification: ${String(notifyError)}`);
    }
    process.exitCode = 1;
  });
