import { useCallback, useEffect, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import {
  clearSyncSettings,
  fetchRemoteSnapshot,
  loadSyncSettings,
  mergeLocalIntoRemote,
  mergeRemoteIntoLocal,
  shouldKeepLocalConfigurations,
  storeSyncSettings,
  updateRemoteSnapshot
} from "./lib/configSync";
import type { GitHubSyncSettings } from "./lib/configSync";
import type { ConfigurationStoreSnapshot } from "./lib/types";

export type GitHubSyncStatus =
  | { type: "off" }
  | { type: "syncing" }
  | { type: "synced"; at: string }
  | { type: "error"; message: string };

const pendingPushKey = "spotify-playlist-builder.github-sync.pending";
const autoSyncDelayMs = 1500;

function markPendingPush(isPending: boolean): void {
  if (isPending) {
    window.localStorage.setItem(pendingPushKey, "1");
  } else {
    window.localStorage.removeItem(pendingPushKey);
  }
}

function hasPendingPush(): boolean {
  return window.localStorage.getItem(pendingPushKey) === "1";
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
      try {
        const written = await updateRemoteSnapshot(
          target,
          (remote) => mergeLocalIntoRemote(snapshotRef.current, remote),
          "Update playlist configurations"
        );
        markPendingPush(false);
        adopt(written);
        setStatus({ type: "synced", at: new Date().toISOString() });
      } catch (error) {
        setStatus({ type: "error", message: errorText(error) });
      }
    },
    [adopt]
  );

  const pull = useCallback(
    async (target: GitHubSyncSettings) => {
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
        adopt(mergeRemoteIntoLocal(snapshotRef.current, remote.snapshot));
        setStatus({ type: "synced", at: new Date().toISOString() });
      } catch (error) {
        setStatus({ type: "error", message: errorText(error) });
      }
    },
    [adopt, push]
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
      if (hasPendingPush()) {
        await push(initialSettings);
      } else {
        await pull(initialSettings);
      }
      setIsReady(true);
    })();
    // Run once on mount.
  }, []);

  // Auto-push after local changes.
  useEffect(() => {
    if (!isReady || !settings?.autoSync) {
      return;
    }
    const currentJSON = JSON.stringify(snapshot);
    if (currentJSON === lastSyncedJSON.current) {
      return;
    }
    markPendingPush(true);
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
        await pull(target);
      } else {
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
      await pull(settings);
    }
  }, [settings, pull]);

  return { settings, status, inspect, connect, disconnect, setAutoSync, syncNow, reloadFromGitHub };
}
