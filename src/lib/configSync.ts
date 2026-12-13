import { applyDeletions, createSnapshotBackup, defaultSnapshot, mergeRebuildHistory, parseSnapshotBackup } from "./storage";
import type { ConfigurationStoreSnapshot } from "./types";

/**
 * Syncs the configuration snapshot with a JSON file in a private GitHub repo,
 * using the GitHub contents API. The browser and the scheduled rebuild job both
 * read and write the same file, so configurations never need a manual export.
 */

export interface GitHubConfigTarget {
  owner: string;
  repo: string;
  path: string;
  token: string;
}

export interface GitHubSyncSettings extends GitHubConfigTarget {
  autoSync: boolean;
}

export interface RemoteSnapshot {
  snapshot: ConfigurationStoreSnapshot;
  sha: string | null;
}

type FetchLike = typeof fetch;

export const defaultConfigPath = "playlist-builder.json";
const syncSettingsKey = "spotify-playlist-builder.github-sync.v1";
const maxConflictRetries = 3;

export class GitHubConflictError extends Error {}

export function loadSyncSettings(): GitHubSyncSettings | null {
  const rawValue = window.localStorage.getItem(syncSettingsKey);
  if (!rawValue) {
    return null;
  }

  try {
    const value = JSON.parse(rawValue) as Partial<GitHubSyncSettings>;
    if (typeof value.owner !== "string" || typeof value.repo !== "string" || typeof value.token !== "string") {
      return null;
    }
    return {
      owner: value.owner,
      repo: value.repo,
      path: typeof value.path === "string" && value.path ? value.path : defaultConfigPath,
      token: value.token,
      autoSync: value.autoSync !== false
    };
  } catch {
    return null;
  }
}

export function storeSyncSettings(settings: GitHubSyncSettings): void {
  window.localStorage.setItem(syncSettingsKey, JSON.stringify(settings));
}

export function clearSyncSettings(): void {
  window.localStorage.removeItem(syncSettingsKey);
}

/** Accepts "owner/repo" or a github.com URL. */
export function parseRepoReference(value: string): { owner: string; repo: string } | null {
  const trimmed = value
    .trim()
    .replace(/^https?:\/\/github\.com\//i, "")
    .replace(/\.git$/i, "")
    .replace(/\/+$/, "");
  const match = /^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/.exec(trimmed);
  return match ? { owner: match[1], repo: match[2] } : null;
}

function encodeBase64Utf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

function decodeBase64Utf8(value: string): string {
  const binary = atob(value.replace(/\s/g, ""));
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function contentsURL(target: GitHubConfigTarget): string {
  const path = target.path
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `https://api.github.com/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/contents/${path}`;
}

function githubHeaders(target: GitHubConfigTarget): Record<string, string> {
  return {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${target.token}`,
    "X-GitHub-Api-Version": "2022-11-28"
  };
}

async function githubError(response: Response, action: string): Promise<Error> {
  let detail = response.statusText;
  try {
    const body = (await response.json()) as { message?: string };
    detail = body.message ?? detail;
  } catch {
    // Keep the status text.
  }
  if (response.status === 401) {
    return new Error(`GitHub ${action} failed: the token is invalid or expired.`);
  }
  if (response.status === 403 || response.status === 404) {
    return new Error(
      `GitHub ${action} failed (${response.status}): check the repo name and that the token can access its contents.`
    );
  }
  return new Error(`GitHub ${action} failed (${response.status}): ${detail}`);
}

export async function fetchRemoteSnapshot(
  target: GitHubConfigTarget,
  fetchImpl: FetchLike = fetch
): Promise<RemoteSnapshot> {
  const response = await fetchImpl(contentsURL(target), {
    headers: githubHeaders(target),
    cache: "no-store"
  });

  if (response.status === 404) {
    // Either the file does not exist yet or the repo is not reachable. Check the repo.
    const repoResponse = await fetchImpl(
      `https://api.github.com/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}`,
      { headers: githubHeaders(target), cache: "no-store" }
    );
    if (!repoResponse.ok) {
      throw await githubError(repoResponse, "read");
    }
    return { snapshot: defaultSnapshot(), sha: null };
  }

  if (!response.ok) {
    throw await githubError(response, "read");
  }

  const body = (await response.json()) as { content?: string; sha?: string; encoding?: string };
  if (typeof body.content !== "string" || typeof body.sha !== "string" || body.encoding !== "base64") {
    throw new Error("GitHub config file could not be read. Is the path a file under 1 MB?");
  }

  return {
    snapshot: parseSnapshotBackup(decodeBase64Utf8(body.content)),
    sha: body.sha
  };
}

export async function writeRemoteSnapshot(
  target: GitHubConfigTarget,
  snapshot: ConfigurationStoreSnapshot,
  sha: string | null,
  message: string,
  fetchImpl: FetchLike = fetch
): Promise<string> {
  const response = await fetchImpl(contentsURL(target), {
    method: "PUT",
    headers: { ...githubHeaders(target), "Content-Type": "application/json" },
    body: JSON.stringify({
      message,
      content: encodeBase64Utf8(`${createSnapshotBackup(snapshot)}\n`),
      ...(sha ? { sha } : {})
    })
  });

  if (response.status === 409 || response.status === 422) {
    throw new GitHubConflictError("The config file changed on GitHub while saving.");
  }

  if (!response.ok) {
    throw await githubError(response, "write");
  }

  const body = (await response.json()) as { content?: { sha?: string } };
  return body.content?.sha ?? "";
}

/**
 * Reads the remote file, lets `merge` combine it with local state, and writes
 * the result. Retries when another writer (the browser or the scheduled job)
 * changed the file in between. Returns the snapshot that was written.
 */
export async function updateRemoteSnapshot(
  target: GitHubConfigTarget,
  merge: (remote: ConfigurationStoreSnapshot, remoteExists: boolean) => ConfigurationStoreSnapshot,
  message: string,
  fetchImpl: FetchLike = fetch
): Promise<ConfigurationStoreSnapshot> {
  for (let attempt = 0; ; attempt += 1) {
    const remote = await fetchRemoteSnapshot(target, fetchImpl);
    const next = merge(remote.snapshot, remote.sha !== null);
    try {
      await writeRemoteSnapshot(target, next, remote.sha, message, fetchImpl);
      return next;
    } catch (error) {
      if (error instanceof GitHubConflictError && attempt < maxConflictRetries) {
        continue;
      }
      throw error;
    }
  }
}

type Configuration = ConfigurationStoreSnapshot["configurations"][number];

function isNewer(candidate: Configuration, current: Configuration): boolean {
  return (candidate.updatedAt ?? "") > (current.updatedAt ?? "");
}

/**
 * Merges two configuration lists by id. A configuration on both sides keeps the copy
 * with the later `updatedAt`; on a tie, or when neither has one, `preferred` wins.
 * Configurations on only one side are kept. Order follows `preferred`, then `other`.
 */
export function mergeConfigurations(
  preferred: Configuration[],
  other: Configuration[]
): Configuration[] {
  const otherByID = new Map(other.map((configuration) => [configuration.id, configuration]));
  const preferredIDs = new Set(preferred.map((configuration) => configuration.id));
  const merged = preferred.map((configuration) => {
    const otherCopy = otherByID.get(configuration.id);
    return otherCopy && isNewer(otherCopy, configuration) ? otherCopy : configuration;
  });
  return [...merged, ...other.filter((configuration) => !preferredIDs.has(configuration.id))];
}

/**
 * Browser save: merges configurations by id (newest edit wins, local on a tie) and history
 * by entry id. A configuration deleted on either side stays deleted.
 */
export function mergeLocalIntoRemote(
  local: ConfigurationStoreSnapshot,
  remote: ConfigurationStoreSnapshot
): ConfigurationStoreSnapshot {
  return applyDeletions(
    {
      configurations: mergeConfigurations(local.configurations, remote.configurations),
      rebuildHistoryByConfigurationID: mergeRebuildHistory(
        local.rebuildHistoryByConfigurationID,
        remote.rebuildHistoryByConfigurationID
      ),
      ...(local.deletedConfigurationIDs ? { deletedConfigurationIDs: local.deletedConfigurationIDs } : {})
    },
    remote.deletedConfigurationIDs
  );
}

/**
 * Browser save after a backup import: this browser's configurations replace the
 * GitHub list outright, so configurations left out of the backup do not come back.
 */
export function replaceRemoteConfigurations(
  local: ConfigurationStoreSnapshot,
  remote: ConfigurationStoreSnapshot
): ConfigurationStoreSnapshot {
  return applyDeletions(
    {
      configurations: local.configurations,
      rebuildHistoryByConfigurationID: mergeRebuildHistory(
        local.rebuildHistoryByConfigurationID,
        remote.rebuildHistoryByConfigurationID
      ),
      ...(local.deletedConfigurationIDs ? { deletedConfigurationIDs: local.deletedConfigurationIDs } : {})
    },
    remote.deletedConfigurationIDs
  );
}

/** Browser load: merges configurations by id (newest edit wins, GitHub on a tie) and history by entry id. */
export function mergeRemoteIntoLocal(
  local: ConfigurationStoreSnapshot,
  remote: ConfigurationStoreSnapshot
): ConfigurationStoreSnapshot {
  return mergeLocalIntoRemote(remote, local);
}

/**
 * An empty GitHub copy never replaces configurations on a device: when GitHub has
 * no file or no configurations and this device has some, push instead of pulling.
 */
export function shouldKeepLocalConfigurations(
  local: ConfigurationStoreSnapshot,
  remote: ConfigurationStoreSnapshot | null
): boolean {
  return (remote === null || remote.configurations.length === 0) && local.configurations.length > 0;
}

/**
 * After a push, combines what was written with the browser's current state, which may
 * have changed while the write was in flight. Returns `written` itself when the current
 * state adds nothing, so the caller can tell that no further push is needed.
 */
export function rebaseOnWritten(
  current: ConfigurationStoreSnapshot,
  written: ConfigurationStoreSnapshot
): ConfigurationStoreSnapshot {
  const rebased = mergeLocalIntoRemote(current, written);
  return snapshotsMatch(rebased, written) ? written : rebased;
}

/** Compares snapshots by content; the order of history keys does not matter. */
export function snapshotsMatch(lhs: ConfigurationStoreSnapshot, rhs: ConfigurationStoreSnapshot): boolean {
  const canonical = (snapshot: ConfigurationStoreSnapshot) =>
    JSON.stringify({
      configurations: snapshot.configurations,
      deleted: Object.entries(snapshot.deletedConfigurationIDs ?? {}).sort(([lhs], [rhs]) => lhs.localeCompare(rhs)),
      history: Object.keys(snapshot.rebuildHistoryByConfigurationID)
        .sort()
        .map((key) => [key, snapshot.rebuildHistoryByConfigurationID[key]])
    });
  return canonical(lhs) === canonical(rhs);
}
