import { describe, expect, test, vi } from "vitest";
import {
  fetchRemoteSnapshot,
  mergeConfigurations,
  mergeLocalIntoRemote,
  mergeRemoteIntoLocal,
  parseRepoReference,
  replaceRemoteConfigurations,
  shouldKeepLocalConfigurations,
  updateRemoteSnapshot
} from "./configSync";
import { createSnapshotBackup, deleteConfiguration, mergeRebuildHistory } from "./storage";
import type { ConfigurationStoreSnapshot, PlaylistConfigurationDraft, RebuildHistoryEntry } from "./types";

const target = { owner: "me", repo: "config", path: "playlist-builder.json", token: "token" };

function configuration(id: string): PlaylistConfigurationDraft {
  return {
    id,
    name: `Config ${id}`,
    targetPlaylistName: "Target",
    targetPlaylistID: "target",
    sourcePlaylists: [{ id: "s", playlistName: "Source", playlistID: "source" }],
    targetTrackCount: 10,
    selectionMode: "random",
    isArchived: false
  };
}

function historyEntry(id: string, finishedAt: string): RebuildHistoryEntry {
  return {
    id,
    configurationID: "a",
    finishedAt,
    status: "succeeded",
    rebuiltTrackCount: 10,
    skippedDuplicateTrackCount: 0,
    skippedLocalTrackCount: 0,
    skippedInvalidTrackCount: 0,
    sourceAllocations: [],
    errorMessage: null
  };
}

function snapshotOf(configurations: PlaylistConfigurationDraft[], history: RebuildHistoryEntry[] = []): ConfigurationStoreSnapshot {
  return { configurations, rebuildHistoryByConfigurationID: history.length ? { a: history } : {} };
}

function fileResponse(snapshot: ConfigurationStoreSnapshot, sha: string): Response {
  const bytes = new TextEncoder().encode(createSnapshotBackup(snapshot));
  const content = btoa(String.fromCharCode(...bytes));
  return new Response(JSON.stringify({ content, sha, encoding: "base64" }), { status: 200 });
}

describe("configSync", () => {
  test("parses owner/repo and GitHub URLs", () => {
    expect(parseRepoReference("me/config")).toEqual({ owner: "me", repo: "config" });
    expect(parseRepoReference("https://github.com/me/config.git")).toEqual({ owner: "me", repo: "config" });
    expect(parseRepoReference("not a repo")).toBeNull();
  });

  test("merges history from both sides by id, newest first", () => {
    const merged = mergeRebuildHistory(
      { a: [historyEntry("1", "2026-01-01T00:00:00Z")] },
      { a: [historyEntry("2", "2026-02-01T00:00:00Z"), historyEntry("1", "2026-01-01T00:00:00Z")] }
    );
    expect(merged.a.map((entry) => entry.id)).toEqual(["2", "1"]);
  });

  test("a browser save keeps configurations from both sides and remote history", () => {
    const local = snapshotOf([configuration("local")]);
    const remote = snapshotOf([configuration("remote")], [historyEntry("job", "2026-02-01T00:00:00Z")]);
    const merged = mergeLocalIntoRemote(local, remote);
    expect(merged.configurations.map((item) => item.id)).toEqual(["local", "remote"]);
    expect(merged.rebuildHistoryByConfigurationID.a.map((entry) => entry.id)).toEqual(["job"]);
  });

  test("edits to different configurations on two devices both survive", () => {
    const base = [configuration("techno"), configuration("floaty")];
    // Phone changes the track count of one configuration...
    const phone = [{ ...base[0], targetTrackCount: 60, updatedAt: "2026-12-12T10:00:00Z" }, base[1]];
    // ...while an older laptop session archives the other one.
    const laptop = [base[0], { ...base[1], isArchived: true, updatedAt: "2026-12-12T10:05:00Z" }];

    const merged = mergeConfigurations(laptop, phone);
    expect(merged.find((item) => item.id === "techno")?.targetTrackCount).toBe(60);
    expect(merged.find((item) => item.id === "floaty")?.isArchived).toBe(true);
  });

  test("the newer edit of the same configuration wins, the preferred side on a tie", () => {
    const older = { ...configuration("a"), name: "Older", updatedAt: "2026-12-12T10:00:00Z" };
    const newer = { ...configuration("a"), name: "Newer", updatedAt: "2026-12-12T11:00:00Z" };
    expect(mergeConfigurations([older], [newer])[0].name).toBe("Newer");
    expect(mergeConfigurations([newer], [older])[0].name).toBe("Newer");
    const untimedLocal = { ...configuration("a"), name: "Local" };
    const untimedRemote = { ...configuration("a"), name: "Remote" };
    expect(mergeConfigurations([untimedLocal], [untimedRemote])[0].name).toBe("Local");
    expect(mergeConfigurations([untimedLocal], [newer])[0].name).toBe("Newer");
  });

  test("a configuration deleted on one device stays deleted after merging both ways", () => {
    const remote = snapshotOf([configuration("keep"), configuration("gone")], [historyEntry("job", "2026-02-01T00:00:00Z")]);
    const local = deleteConfiguration(remote, "a", "2026-12-12T10:00:00Z");
    const phone = deleteConfiguration(snapshotOf([configuration("keep"), configuration("gone")]), "gone", "2026-12-12T09:00:00Z");

    const pushed = mergeLocalIntoRemote(phone, remote);
    expect(pushed.configurations.map((item) => item.id)).toEqual(["keep"]);
    expect(pushed.deletedConfigurationIDs).toEqual({ gone: "2026-12-12T09:00:00Z" });

    // Another device still has "gone" locally: loading GitHub's copy removes it there too.
    const otherDevice = snapshotOf([configuration("keep"), configuration("gone")]);
    const loaded = mergeRemoteIntoLocal(otherDevice, pushed);
    expect(loaded.configurations.map((item) => item.id)).toEqual(["keep"]);
    expect(mergeLocalIntoRemote(otherDevice, pushed).configurations.map((item) => item.id)).toEqual(["keep"]);

    // Deletions from both sides combine, and the history of a deleted configuration goes.
    const combined = mergeLocalIntoRemote(local, pushed);
    expect(Object.keys(combined.deletedConfigurationIDs ?? {})).toEqual(["a", "gone"]);
    expect(combined.rebuildHistoryByConfigurationID.a).toBeUndefined();
    expect(replaceRemoteConfigurations(otherDevice, pushed).configurations.map((item) => item.id)).toEqual(["keep"]);
  });

  test("a backup import replaces the GitHub list and keeps history", () => {
    const local = snapshotOf([configuration("imported")]);
    const remote = snapshotOf([configuration("old")], [historyEntry("job", "2026-02-01T00:00:00Z")]);
    const replaced = replaceRemoteConfigurations(local, remote);
    expect(replaced.configurations.map((item) => item.id)).toEqual(["imported"]);
    expect(replaced.rebuildHistoryByConfigurationID.a.map((entry) => entry.id)).toEqual(["job"]);
  });

  test("reads and decodes the config file", async () => {
    const snapshot = snapshotOf([configuration("a")]);
    const fetchMock = vi.fn().mockResolvedValue(fileResponse(snapshot, "sha-1"));
    const remote = await fetchRemoteSnapshot(target, fetchMock);
    expect(remote.sha).toBe("sha-1");
    expect(remote.snapshot.configurations[0].id).toBe("a");
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.github.com/repos/me/config/contents/playlist-builder.json");
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe("Bearer token");
  });

  test("treats a missing file in a reachable repo as empty", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("{}", { status: 404 }))
      .mockResolvedValueOnce(new Response("{}", { status: 200 }));
    const remote = await fetchRemoteSnapshot(target, fetchMock);
    expect(remote.sha).toBeNull();
    expect(remote.snapshot.configurations).toEqual([]);
  });

  test("reports an unreachable repo instead of treating it as empty", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 404 }));
    await expect(fetchRemoteSnapshot(target, fetchMock)).rejects.toThrow("check the repo name");
  });

  test("retries a write after a conflict with the latest remote state", async () => {
    const first = snapshotOf([configuration("a")]);
    const second = snapshotOf([configuration("a")], [historyEntry("job", "2026-02-01T00:00:00Z")]);
    const writes: Array<{ sha?: string }> = [];
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as { sha?: string };
        writes.push(body);
        return body.sha === "sha-1"
          ? new Response("{}", { status: 409 })
          : new Response(JSON.stringify({ content: { sha: "sha-3" } }), { status: 200 });
      }
      return writes.length === 0 ? fileResponse(first, "sha-1") : fileResponse(second, "sha-2");
    });

    const written = await updateRemoteSnapshot(
      target,
      (remote) => mergeLocalIntoRemote(snapshotOf([configuration("b")]), remote),
      "test",
      fetchMock as unknown as typeof fetch
    );

    expect(writes.map((write) => write.sha)).toEqual(["sha-1", "sha-2"]);
    expect(written.configurations.map((item) => item.id)).toEqual(["b", "a"]);
    expect(written.rebuildHistoryByConfigurationID.a.map((entry) => entry.id)).toEqual(["job"]);
  });

  test("an empty GitHub copy never replaces configurations on a device", () => {
    const local = snapshotOf([configuration("a")]);
    expect(shouldKeepLocalConfigurations(local, null)).toBe(true);
    expect(shouldKeepLocalConfigurations(local, snapshotOf([]))).toBe(true);
    expect(shouldKeepLocalConfigurations(local, snapshotOf([configuration("b")]))).toBe(false);
    expect(shouldKeepLocalConfigurations(snapshotOf([]), snapshotOf([]))).toBe(false);
  });
});
