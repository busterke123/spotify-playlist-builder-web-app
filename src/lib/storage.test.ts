import { afterEach, describe, expect, test } from "vitest";
import {
  createSnapshotBackup,
  deleteConfiguration,
  loadSnapshot,
  parseSnapshotBackup,
  persistSnapshot,
  saveConfiguration,
  setArchiveState,
  unreadableSnapshotKey
} from "./storage";
import type { ConfigurationStoreSnapshot } from "./types";

function makeSnapshot(): ConfigurationStoreSnapshot {
  return {
    configurations: [
      {
        id: "config-1",
        name: "Road Trip",
        targetPlaylistName: "Road Trip Mix",
        targetPlaylistID: "target-1",
        sourcePlaylists: [
          { id: "source-1", playlistName: "Indie", playlistID: "playlist-1", percentage: 60 },
          { id: "source-2", playlistName: "Dance", playlistID: "playlist-2", percentage: 40 }
        ],
        targetTrackCount: 25,
        selectionMode: "percent",
        isArchived: false
      }
    ],
    rebuildHistoryByConfigurationID: {
      "config-1": [
        {
          id: "history-1",
          configurationID: "config-1",
          finishedAt: "2026-03-08T12:00:00.000Z",
          status: "succeeded",
          rebuiltTrackCount: 25,
          skippedDuplicateTrackCount: 1,
          skippedLocalTrackCount: 0,
          skippedInvalidTrackCount: 0,
          sourceAllocations: [
            {
              sourcePlaylistID: "playlist-1",
              sourcePlaylistName: "Indie",
              requestedTrackCount: 15,
              selectedTrackCount: 15
            }
          ],
          errorMessage: null
        }
      ]
    }
  };
}

describe("storage backup", () => {
  test("round-trips a versioned backup file", () => {
    const snapshot = makeSnapshot();

    const backup = createSnapshotBackup(snapshot);

    expect(parseSnapshotBackup(backup)).toEqual(snapshot);
  });

  test("supports importing a raw snapshot file", () => {
    const snapshot = makeSnapshot();

    expect(parseSnapshotBackup(JSON.stringify(snapshot))).toEqual(snapshot);
  });

  test("rejects malformed backup content", () => {
    expect(() =>
      parseSnapshotBackup('{"version":1,"exportedAt":"2026-03-08T12:00:00.000Z","snapshot":{"configurations":"bad","rebuildHistoryByConfigurationID":{}}}')
    ).toThrow("Backup configurations are invalid.");
  });
});

describe("configuration edit timestamps", () => {
  const draft = {
    id: "a",
    name: "A",
    targetPlaylistName: "Target",
    targetPlaylistID: "target",
    sourcePlaylists: [{ id: "s", playlistName: "Source", playlistID: "source" }],
    targetTrackCount: 10,
    selectionMode: "random" as const,
    isArchived: false
  };

  test("saving and archiving stamp updatedAt, and backups keep it", () => {
    const saved = saveConfiguration({ configurations: [], rebuildHistoryByConfigurationID: {} }, draft, "2026-12-12T10:00:00Z");
    expect(saved.configurations[0].updatedAt).toBe("2026-12-12T10:00:00Z");

    const archived = setArchiveState(saved, "a", true, "2026-12-12T11:00:00Z");
    expect(archived.configurations[0]).toMatchObject({ isArchived: true, updatedAt: "2026-12-12T11:00:00Z" });

    expect(parseSnapshotBackup(createSnapshotBackup(archived)).configurations[0].updatedAt).toBe("2026-12-12T11:00:00Z");
  });

  test("older files without updatedAt still load", () => {
    const parsed = parseSnapshotBackup(JSON.stringify({ configurations: [draft], rebuildHistoryByConfigurationID: {} }));
    expect(parsed.configurations[0].updatedAt).toBeUndefined();
  });
});

describe("configuration deletion", () => {
  test("removes the configuration and its history and records the deletion", () => {
    const deleted = deleteConfiguration(makeSnapshot(), "config-1", "2026-12-12T10:00:00.000Z");

    expect(deleted.configurations).toEqual([]);
    expect(deleted.rebuildHistoryByConfigurationID).toEqual({});
    expect(deleted.deletedConfigurationIDs).toEqual({ "config-1": "2026-12-12T10:00:00.000Z" });
    expect(parseSnapshotBackup(createSnapshotBackup(deleted))).toEqual(deleted);
  });
});

describe("browser snapshot loading", () => {
  afterEach(() => window.localStorage.clear());

  test("loads a stored snapshot", () => {
    persistSnapshot(makeSnapshot());

    expect(loadSnapshot()).toEqual({ snapshot: makeSnapshot(), wasUnreadable: false });
  });

  test("keeps unreadable data aside instead of losing it", () => {
    window.localStorage.setItem("spotify-playlist-builder.snapshot.v1", '{"configurations":"bad"}');

    const loaded = loadSnapshot();

    expect(loaded.wasUnreadable).toBe(true);
    expect(loaded.snapshot.configurations).toEqual([]);
    expect(window.localStorage.getItem(unreadableSnapshotKey)).toBe('{"configurations":"bad"}');
  });
});
