import { useCallback, useEffect, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import {
  clearSyncSettings,
  fetchRemoteSnapshot,
  loadSyncSettings,
  mergeLocalIntoRemote,
  mergeRemoteIntoLocal,
  rebaseOnWritten,
  replaceRemoteConfigurations,
  shouldKeepLocalConfigurations,
  snapshotsMatch,
  storeSyncSettings,
  updateRemoteSnapshot
} from "./lib/configSync";
import type { GitHubSyncSettings } from "./lib/configSync";
import type { ConfigurationStoreSnapshot } from "./lib/types";

export type GitHubSyncStatus =
  | { type: "off" }
  | { type: "syncing" }
  | { type: "synced"; at: string }
  | { type: "unsaved" }
  | { type: "error"; message: string };

const pendingPushKey = "spotify-playlist-builder.github-sync.pending";
const autoSyncDelayMs = 1500;

// "1": a merge push is pending. "replace": the next push replaces the GitHub list of
// configurations (after a backup import), so configurations left out do not come back.
function markPendingPush(isPending: boolean): void {
  if (!isPending) {
    window.localStorage.removeItem(pendingPushKey);
  } else if (!pendingPushReplaces()) {
    window.localStorage.setItem(pendingPushKey, "1");
  }
}

function pendingPushReplaces(): boolean {
  return window.localStorage.getItem(pendingPushKey) === "replace";
}

function hasPendingPush(): boolean {
  return window.localStorage.getItem(pendingPushKey) !== null;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "GitHub sync failed.";
}

/**
 * Keeps the browser snapshot in sync with the config file in a private GitHub repo.
 * On open it pulls (GitHub configurations win), after every change it pushes
 * (this browser's configurations win). Rebuild history is merged both ways.
 */
export function useGitHubSync(
  snapshot: ConfigurationStoreSnapshot,
  setSnapshot: Dispatch<SetStateAction<ConfigurationStoreSnapshot>>
) {
  const [settings, setSettings] = useState<GitHubSyncSettings | null>(() => loadSyncSettings());
  const [status, setStatus] = useState<GitHubSyncStatus>(() => (loadSyncSettings() ? { type: "syncing" } : { type: "off" }));
  const [isReady, setIsReady] = useState(false);
  const lastSyncedJSON = useRef<string | null>(null);
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;

  const adopt = useCallback(
    (next: ConfigurationStoreSnapshot) => {
      lastSyncedJSON.current = JSON.stringify(next);
      setSnapshot(next);
    },
    [setSnapshot]
  );

  const push = useCallback(
    async (target: GitHubSyncSettings) => {
      setStatus({ type: "syncing" });
      markPendingPush(true);
      const replaces = pendingPushReplaces();
      try {
        const written = await updateRemoteSnapshot(
          target,
          (remote) =>
            replaces
              ? replaceRemoteConfigurations(snapshotRef.current, remote)
              : mergeLocalIntoRemote(snapshotRef.current, remote),
          replaces ? "Replace playlist configurations from a backup" : "Update playlist configurations"
        );
        // Edits made while the write was in flight stay; the auto-push effect sends them next.
        lastSyncedJSON.current = JSON.stringify(written);
        const rebased = rebaseOnWritten(snapshotRef.current, written);
        markPendingPush(false);
        if (rebased !== written) {
          markPendingPush(true);
        }
        setSnapshot(rebased);
        setStatus({ type: "synced", at: new Date().toISOString() });
      } catch (error) {
        setStatus({ type: "error", message: errorText(error) });
      }
    },
    [setSnapshot]
  );

  /**
   * "merge": configurations merge by id, so newer edits on this device survive and are
   * pushed next. "github": the GitHub list replaces this device's list (Load from GitHub).
   */
  const pull = useCallback(
    async (target: GitHubSyncSettings, mode: "merge" | "github" = "merge") => {
      setStatus({ type: "syncing" });
      try {
        const remote = await fetchRemoteSnapshot(target);
        if (
          remote.sha === null ||
          shouldKeepLocalConfigurations(snapshotRef.current, remote.snapshot)
        ) {
          await push(target);
          return;
        }
        if (mode === "github") {
          adopt(replaceRemoteConfigurations(remote.snapshot, snapshotRef.current));
        } else {
          // Compared against the GitHub copy, so anything newer here is pushed next.
          lastSyncedJSON.current = JSON.stringify(remote.snapshot);
          const merged = mergeRemoteIntoLocal(snapshotRef.current, remote.snapshot);
          setSnapshot(snapshotsMatch(merged, remote.snapshot) ? remote.snapshot : merged);
        }
        setStatus({ type: "synced", at: new Date().toISOString() });
      } catch (error) {
        setStatus({ type: "error", message: errorText(error) });
      }
    },
    [adopt, push, setSnapshot]
  );

  // Initial sync on open. A push that never finished (offline, closed tab) goes first,
  // so edits made on this device are not overwritten by the older GitHub copy.
  useEffect(() => {
    const initialSettings = loadSyncSettings();
    if (!initialSettings) {
      setIsReady(true);
      return;
    }
    void (async () => {
      if (hasPendingPush() && !initialSettings.autoSync) {
        // Manual mode with unsaved local edits: never overwrite them with the GitHub copy.
        setStatus({ type: "unsaved" });
      } else if (hasPendingPush()) {
        await push(initialSettings);
      } else {
        await pull(initialSettings);
      }
      setIsReady(true);
    })();
    // Run once on mount.
  }, []);

  // Track local changes, and auto-push them when automatic saving is on.
  useEffect(() => {
    if (!isReady || !settings) {
      return;
    }
    const currentJSON = JSON.stringify(snapshot);
    if (currentJSON === lastSyncedJSON.current) {
      return;
    }
    // Marked in manual mode too, so the next open does not replace these edits.
    markPendingPush(true);
    if (!settings.autoSync) {
      setStatus((current) => (current.type === "syncing" ? current : { type: "unsaved" }));
      return;
    }
    const timer = window.setTimeout(() => void push(settings), autoSyncDelayMs);
    return () => window.clearTimeout(timer);
  }, [snapshot, settings, isReady, push]);

  /**
   * Connects a repo. Returns how many configurations GitHub already has
   * (null when the file does not exist yet) so the caller can ask which copy to keep.
   */
  const inspect = useCallback(async (target: GitHubSyncSettings) => {
    const remote = await fetchRemoteSnapshot(target);
    return remote.sha === null ? null : remote.snapshot.configurations.length;
  }, []);

  const connect = useCallback(
    async (target: GitHubSyncSettings, keep: "github" | "this-device") => {
      storeSyncSettings(target);
      setSettings(target);
      if (keep === "github") {
        await pull(target, "github");
      } else {
        // "Overwrite the GitHub copy": replace its list rather than merging into it.
        window.localStorage.setItem(pendingPushKey, "replace");
        await push(target);
      }
    },
    [pull, push]
  );

  const disconnect = useCallback(() => {
    clearSyncSettings();
    markPendingPush(false);
    setSettings(null);
    setStatus({ type: "off" });
  }, []);

  const setAutoSync = useCallback((autoSync: boolean) => {
    setSettings((current) => {
      if (!current) {
        return current;
      }
      const next = { ...current, autoSync };
      storeSyncSettings(next);
      return next;
    });
  }, []);

  const syncNow = useCallback(async () => {
    if (settings) {
      await push(settings);
    }
  }, [settings, push]);

  const reloadFromGitHub = useCallback(async () => {
    if (settings) {
      markPendingPush(false);
      await pull(settings, "github");
    }
  }, [settings, pull]);

  /** Call before replacing the snapshot with an imported backup. */
  const replaceOnNextSave = useCallback(() => {
    if (settings) {
      window.localStorage.setItem(pendingPushKey, "replace");
    }
  }, [settings]);

  return {
    settings,
    status,
    inspect,
    connect,
    disconnect,
    setAutoSync,
    syncNow,
    reloadFromGitHub,
    replaceOnNextSave
  };
}
export type GitHubSync = ReturnType<typeof useGitHubSync>;
