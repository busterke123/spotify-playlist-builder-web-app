import { act, renderHook, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { ConfigurationStoreSnapshot, PlaylistConfigurationDraft } from "./lib/types";

vi.mock("./lib/configSync", async (importOriginal) => {
  const original = await importOriginal<typeof import("./lib/configSync")>();
  return { ...original, fetchRemoteSnapshot: vi.fn(), updateRemoteSnapshot: vi.fn() };
});

const configSync = await import("./lib/configSync");
const { useGitHubSync } = await import("./useGitHubSync");
const fetchRemoteSnapshot = vi.mocked(configSync.fetchRemoteSnapshot);
const updateRemoteSnapshot = vi.mocked(configSync.updateRemoteSnapshot);

const settingsKey = "spotify-playlist-builder.github-sync.v1";
const pendingKey = "spotify-playlist-builder.github-sync.pending";

function configuration(id: string): PlaylistConfigurationDraft {
  return {
    id,
    name: `Config ${id}`,
    targetPlaylistName: "Target",
    targetPlaylistID: `target-${id}`,
    sourcePlaylists: [{ id: "s", playlistName: "Source", playlistID: "source" }],
    targetTrackCount: 10,
    selectionMode: "random",
    isArchived: false
  };
}

function snapshotOf(...ids: string[]): ConfigurationStoreSnapshot {
  return { configurations: ids.map(configuration), rebuildHistoryByConfigurationID: {} };
}

function storeSettings(autoSync: boolean): void {
  window.localStorage.setItem(
    settingsKey,
    JSON.stringify({ owner: "me", repo: "config", path: "playlist-builder.json", token: "token", autoSync })
  );
}

function renderSync(initial: ConfigurationStoreSnapshot) {
  return renderHook(() => {
    const [snapshot, setSnapshot] = useState(initial);
    const sync = useGitHubSync(snapshot, setSnapshot);
    return { snapshot, setSnapshot, sync };
  });
}

function ids(snapshot: ConfigurationStoreSnapshot): string[] {
  return snapshot.configurations.map((item) => item.id);
}

beforeEach(() => {
  window.localStorage.clear();
  fetchRemoteSnapshot.mockReset();
  updateRemoteSnapshot.mockReset();
});

afterEach(() => {
  window.localStorage.clear();
});

describe("useGitHubSync", () => {
  test("keeps edits made while a push is in flight and pushes them next", async () => {
    storeSettings(true);
    fetchRemoteSnapshot.mockResolvedValue({ snapshot: snapshotOf("a"), sha: "sha-1" });

    let finishFirstPush: (written: ConfigurationStoreSnapshot) => void = () => undefined;
    updateRemoteSnapshot
      .mockImplementationOnce(
        () => new Promise<ConfigurationStoreSnapshot>((resolve) => (finishFirstPush = resolve))
      )
      .mockImplementation(async (_target, merge) => merge(snapshotOf(), true));

    const { result } = renderSync(snapshotOf());
    await waitFor(() => expect(result.current.sync.status.type).toBe("synced"));
    expect(ids(result.current.snapshot)).toEqual(["a"]);

    act(() => result.current.setSnapshot(snapshotOf("a", "b")));
    await waitFor(() => expect(updateRemoteSnapshot).toHaveBeenCalledTimes(1), { timeout: 4000 });

    // The user edits again before GitHub answers.
    act(() => result.current.setSnapshot(snapshotOf("a", "b", "c")));
    await act(async () => finishFirstPush(snapshotOf("a", "b")));

    expect(ids(result.current.snapshot)).toEqual(["a", "b", "c"]);
    await waitFor(() => expect(updateRemoteSnapshot).toHaveBeenCalledTimes(2), { timeout: 4000 });
    await waitFor(() => expect(window.localStorage.getItem(pendingKey)).toBeNull());
  });

  test("with automatic saving off, unsaved edits survive reopening the app", async () => {
    storeSettings(false);
    window.localStorage.setItem(pendingKey, "1");
    fetchRemoteSnapshot.mockResolvedValue({ snapshot: snapshotOf("remote"), sha: "sha-1" });

    const { result } = renderSync(snapshotOf("local"));

    await waitFor(() => expect(result.current.sync.status.type).toBe("unsaved"));
    expect(ids(result.current.snapshot)).toEqual(["local"]);
    expect(fetchRemoteSnapshot).not.toHaveBeenCalled();
    expect(updateRemoteSnapshot).not.toHaveBeenCalled();
  });

  test("with automatic saving off, a local edit is flagged as unsaved", async () => {
    storeSettings(false);
    fetchRemoteSnapshot.mockResolvedValue({ snapshot: snapshotOf("a"), sha: "sha-1" });

    const { result } = renderSync(snapshotOf());
    await waitFor(() => expect(result.current.sync.status.type).toBe("synced"));

    act(() => result.current.setSnapshot(snapshotOf("a", "b")));

    await waitFor(() => expect(result.current.sync.status.type).toBe("unsaved"));
    expect(window.localStorage.getItem(pendingKey)).toBe("1");
    expect(updateRemoteSnapshot).not.toHaveBeenCalled();
  });

  test("on open, a newer edit on this device survives and is pushed", async () => {
    storeSettings(true);
    const remoteA = { ...configuration("a"), name: "GitHub", updatedAt: "2026-12-12T09:00:00Z" };
    const localA = { ...configuration("a"), name: "This device", updatedAt: "2026-12-12T10:00:00Z" };
    fetchRemoteSnapshot.mockResolvedValue({
      snapshot: { configurations: [remoteA, configuration("b")], rebuildHistoryByConfigurationID: {} },
      sha: "sha-1"
    });
    updateRemoteSnapshot.mockImplementation(async (_target, merge) =>
      merge({ configurations: [remoteA, configuration("b")], rebuildHistoryByConfigurationID: {} }, true)
    );

    const { result } = renderSync({ configurations: [localA], rebuildHistoryByConfigurationID: {} });

    await waitFor(() => expect(updateRemoteSnapshot).toHaveBeenCalledTimes(1), { timeout: 4000 });
    await waitFor(() => expect(result.current.sync.status.type).toBe("synced"));
    expect(result.current.snapshot.configurations.map((item) => item.name)).toEqual(["This device", "Config b"]);
  });

  test("Load from GitHub replaces this device's configurations", async () => {
    storeSettings(false);
    fetchRemoteSnapshot.mockResolvedValue({ snapshot: snapshotOf("a"), sha: "sha-1" });

    const { result } = renderSync(snapshotOf("a"));
    await waitFor(() => expect(result.current.sync.status.type).toBe("synced"));
    act(() =>
      result.current.setSnapshot({
        configurations: [configuration("a"), { ...configuration("local-only"), updatedAt: "2026-12-12T10:00:00Z" }],
        rebuildHistoryByConfigurationID: {}
      })
    );
    await waitFor(() => expect(result.current.sync.status.type).toBe("unsaved"));

    await act(async () => result.current.sync.reloadFromGitHub());

    expect(ids(result.current.snapshot)).toEqual(["a"]);
    expect(window.localStorage.getItem(pendingKey)).toBeNull();
  });

  test("after a backup import, the next save replaces the GitHub list", async () => {
    storeSettings(true);
    fetchRemoteSnapshot.mockResolvedValue({ snapshot: snapshotOf("a", "b"), sha: "sha-1" });
    updateRemoteSnapshot.mockImplementation(async (_target, merge) => merge(snapshotOf("a", "b"), true));

    const { result } = renderSync(snapshotOf("a", "b"));
    await waitFor(() => expect(result.current.sync.status.type).toBe("synced"));

    act(() => {
      result.current.sync.replaceOnNextSave();
      result.current.setSnapshot(snapshotOf("imported"));
    });

    await waitFor(() => expect(updateRemoteSnapshot).toHaveBeenCalledTimes(1), { timeout: 4000 });
    await waitFor(() => expect(window.localStorage.getItem(pendingKey)).toBeNull());
    expect(ids(result.current.snapshot)).toEqual(["imported"]);
  });

  test("connecting with this device's copy overwrites the GitHub list", async () => {
    updateRemoteSnapshot.mockImplementation(async (_target, merge) => merge(snapshotOf("remote"), true));

    const { result } = renderSync(snapshotOf("local"));
    await act(async () =>
      result.current.sync.connect(
        { owner: "me", repo: "config", path: "playlist-builder.json", token: "token", autoSync: true },
        "this-device"
      )
    );

    expect(ids(result.current.snapshot)).toEqual(["local"]);
    expect(window.localStorage.getItem(pendingKey)).toBeNull();
  });
});
