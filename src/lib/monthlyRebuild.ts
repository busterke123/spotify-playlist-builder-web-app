import { validateConfiguration } from "./configuration";
import { updateRemoteSnapshot, fetchRemoteSnapshot } from "./configSync";
import type { GitHubConfigTarget } from "./configSync";
import { createHistoryEntry } from "./history";
import { applyPreview, preparePreview } from "./rebuildService";
import { setSessionValidator } from "./spotifyApi";
import { refreshSpotifySession, sessionIsExpiring } from "./spotifyAuth";
import { mergeRebuildHistory, recordRebuildHistory } from "./storage";
import type { ConfigurationStoreSnapshot, RebuildHistoryEntry, SpotifySession } from "./types";
import { generateID } from "./utils";

/**
 * Headless rebuild of every active configuration. Runs in the scheduled GitHub
 * Actions job. It has no browser dependencies: configurations come from the
 * private config repo and rebuild history is written back there.
 */

export interface MonthlyRebuildOptions {
  configTarget: GitHubConfigTarget;
  spotifyClientID: string;
  spotifyRefreshToken: string;
  dryRun: boolean;
  /** Called when Spotify returns a new refresh token, so the caller can persist it. */
  onRefreshTokenRotated: (refreshToken: string) => Promise<void> | void;
  /** Called with every credential value before it could appear anywhere, so the caller can mask it. */
  onSecretValue: (value: string) => void;
  log: (message: string) => void;
}

export interface ConfigurationOutcome {
  configurationID: string;
  name: string;
  status: "succeeded" | "failed" | "previewed";
  trackCount: number;
  errorMessage: string | null;
}

export interface MonthlyRebuildReport {
  dryRun: boolean;
  outcomes: ConfigurationOutcome[];
  historyError: string | null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function failedEntry(configurationID: string, message: string): RebuildHistoryEntry {
  return {
    id: generateID(),
    configurationID,
    finishedAt: new Date().toISOString(),
    status: "failed",
    rebuiltTrackCount: 0,
    skippedDuplicateTrackCount: 0,
    skippedLocalTrackCount: 0,
    skippedInvalidTrackCount: 0,
    sourceAllocations: [],
    errorMessage: message
  };
}

export async function runMonthlyRebuild(options: MonthlyRebuildOptions): Promise<MonthlyRebuildReport> {
  let knownRefreshToken = options.spotifyRefreshToken;
  options.onSecretValue(knownRefreshToken);

  const refresh = async (session: SpotifySession): Promise<SpotifySession> => {
    let refreshed: SpotifySession;
    try {
      refreshed = await refreshSpotifySession(options.spotifyClientID, session);
    } catch (error) {
      const message = errorMessage(error);
      if (message.includes("invalid_grant")) {
        throw new Error(
          "Spotify rejected the automation refresh token. Create a new automation token in the app and update the SPOTIFY_REFRESH_TOKEN secret."
        );
      }
      throw new Error(`Spotify token refresh failed: ${message}`);
    }
    options.onSecretValue(refreshed.accessToken);
    options.onSecretValue(refreshed.refreshToken);
    if (refreshed.refreshToken !== knownRefreshToken) {
      knownRefreshToken = refreshed.refreshToken;
      await options.onRefreshTokenRotated(refreshed.refreshToken);
    }
    return refreshed;
  };

  setSessionValidator(async (session) => (sessionIsExpiring(session) ? refresh(session) : session));

  // Refresh first, so a broken token fails fast and a rotated token is saved before anything else.
  let session = await refresh({
    accessToken: "",
    refreshToken: knownRefreshToken,
    expiryDate: new Date(0).toISOString(),
    scopeString: ""
  });

  // Workflow logs of a public repo are public: log counts and positions, never names.
  options.log("Reading configurations from the config repo…");
  const remote = await fetchRemoteSnapshot(options.configTarget);
  if (remote.sha === null) {
    throw new Error(
      `Config file ${options.configTarget.path} not found. Turn on GitHub sync in the app and save once.`
    );
  }

  const configurations = remote.snapshot.configurations.filter((configuration) => !configuration.isArchived);
  options.log(`Found ${configurations.length} active configuration(s).`);

  const outcomes: ConfigurationOutcome[] = [];
  let history: ConfigurationStoreSnapshot = { configurations: [], rebuildHistoryByConfigurationID: {} };

  for (const [index, configuration] of configurations.entries()) {
    const label = configuration.name || configuration.targetPlaylistName || configuration.id;
    const logLabel = `Configuration ${index + 1}/${configurations.length}`;
    const issues = validateConfiguration(configuration);
    if (issues.length > 0) {
      const message = `Invalid configuration: ${issues.join(" ")}`;
      outcomes.push({ configurationID: configuration.id, name: label, status: "failed", trackCount: 0, errorMessage: message });
      history = recordRebuildHistory(history, failedEntry(configuration.id, message));
      options.log(`✗ ${logLabel}: ${message}`);
      continue;
    }

    let preview;
    try {
      const prepared = await preparePreview({ configuration, session });
      session = prepared.session;
      preview = prepared.preview;
    } catch (error) {
      const message = errorMessage(error);
      outcomes.push({ configurationID: configuration.id, name: label, status: "failed", trackCount: 0, errorMessage: message });
      history = recordRebuildHistory(history, failedEntry(configuration.id, message));
      options.log(`✗ ${logLabel}: ${message}`);
      continue;
    }

    const trackCount = preview.selection.selectedTracks.length;
    if (options.dryRun) {
      outcomes.push({ configurationID: configuration.id, name: label, status: "previewed", trackCount, errorMessage: null });
      options.log(`• ${logLabel}: would rebuild with ${trackCount} tracks (dry run).`);
      continue;
    }

    try {
      const applied = await applyPreview({ preview, session });
      session = applied.session;
      history = recordRebuildHistory(
        history,
        createHistoryEntry({ configurationID: configuration.id, preview, finishedAt: applied.rebuiltAt })
      );
      outcomes.push({ configurationID: configuration.id, name: label, status: "succeeded", trackCount, errorMessage: null });
      options.log(`✓ ${logLabel}: rebuilt with ${trackCount} tracks.`);
    } catch (error) {
      const message = errorMessage(error);
      history = recordRebuildHistory(
        history,
        createHistoryEntry({
          configurationID: configuration.id,
          preview,
          finishedAt: new Date().toISOString(),
          errorMessage: message
        })
      );
      outcomes.push({ configurationID: configuration.id, name: label, status: "failed", trackCount: 0, errorMessage: message });
      options.log(`✗ ${logLabel}: ${message}`);
    }
  }

  let historyError: string | null = null;
  if (!options.dryRun && outcomes.length > 0) {
    try {
      await updateRemoteSnapshot(
        options.configTarget,
        (latest) => ({
          ...latest,
          rebuildHistoryByConfigurationID: mergeRebuildHistory(
            latest.rebuildHistoryByConfigurationID,
            history.rebuildHistoryByConfigurationID
          )
        }),
        "Record monthly rebuild history"
      );
      options.log("Saved rebuild history to the config repo.");
    } catch (error) {
      historyError = errorMessage(error);
      options.log(`Could not save rebuild history: ${historyError}`);
    }
  }

  return { dryRun: options.dryRun, outcomes, historyError };
}

export interface NtfyNotification {
  title: string;
  message: string;
  priority: 3 | 4;
  tags: string[];
}

export function reportHasFailures(report: MonthlyRebuildReport): boolean {
  return report.outcomes.some((outcome) => outcome.status === "failed");
}

export function formatReportNotification(report: MonthlyRebuildReport): NtfyNotification {
  const failed = report.outcomes.filter((outcome) => outcome.status === "failed");
  const done = report.outcomes.filter((outcome) => outcome.status !== "failed");
  const totalTracks = done.reduce((total, outcome) => total + outcome.trackCount, 0);
  const verb = report.dryRun ? "previewed" : "rebuilt";

  const lines = [
    ...done.map((outcome) => `✓ ${outcome.name}: ${outcome.trackCount} tracks`),
    ...failed.map((outcome) => `✗ ${outcome.name}: ${outcome.errorMessage ?? "failed"}`)
  ];
  if (report.outcomes.length === 0) {
    lines.push("No active configurations found.");
  }
  if (report.historyError) {
    lines.push(`History not saved: ${report.historyError}`);
  }

  const title =
    failed.length === 0
      ? `${report.dryRun ? "Dry run: " : ""}${done.length} playlist${done.length === 1 ? "" : "s"} ${verb} (${totalTracks} tracks)`
      : `${failed.length} of ${report.outcomes.length} playlist rebuild${report.outcomes.length === 1 ? "" : "s"} failed`;

  return {
    title,
    message: lines.join("\n"),
    priority: failed.length === 0 ? 3 : 4,
    tags: failed.length === 0 ? ["white_check_mark", "headphones"] : ["warning", "headphones"]
  };
}

/** Publishes with ntfy's JSON API, which keeps any playlist name intact in the title. */
export async function sendNtfyNotification(
  params: { server: string; topic: string; accessToken?: string; clickURL?: string },
  notification: NtfyNotification,
  fetchImpl: typeof fetch = fetch
): Promise<void> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (params.accessToken) {
    headers.Authorization = `Bearer ${params.accessToken}`;
  }

  const response = await fetchImpl(params.server.replace(/\/+$/, ""), {
    method: "POST",
    headers,
    body: JSON.stringify({
      topic: params.topic,
      title: notification.title,
      message: notification.message,
      priority: notification.priority,
      tags: notification.tags,
      ...(params.clickURL ? { click: params.clickURL } : {})
    })
  });
  if (!response.ok) {
    throw new Error(`ntfy notification failed (${response.status}).`);
  }
}
