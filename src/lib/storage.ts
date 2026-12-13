import type {
  ConfigurationStoreSnapshot,
  PlaylistConfigurationDraft,
  RebuildHistoryEntry,
  SourcePlaylistConfigurationDraft
} from "./types";

const storageKey = "spotify-playlist-builder.snapshot.v1";
/** Where an unreadable stored snapshot is kept, so a reset never destroys it. */
export const unreadableSnapshotKey = "spotify-playlist-builder.snapshot.v1.unreadable";
export const maxHistoryEntriesPerConfiguration = 10;
const backupVersion = 1;

interface SnapshotBackupFile {
  version: number;
  exportedAt: string;
  snapshot: ConfigurationStoreSnapshot;
}

export function defaultSnapshot(): ConfigurationStoreSnapshot {
  return {
    configurations: [],
    rebuildHistoryByConfigurationID: {}
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseSourcePlaylist(value: unknown, index: number): SourcePlaylistConfigurationDraft {
  if (!isRecord(value)) {
    throw new Error(`Source playlist ${index + 1} is invalid.`);
  }

  if (typeof value.id !== "string" || typeof value.playlistName !== "string" || typeof value.playlistID !== "string") {
    throw new Error(`Source playlist ${index + 1} is missing required fields.`);
  }

  if (value.percentage !== undefined && typeof value.percentage !== "number") {
    throw new Error(`Source playlist ${index + 1} percentage is invalid.`);
  }

  return {
    id: value.id,
    playlistName: value.playlistName,
    playlistID: value.playlistID,
    percentage: value.percentage
  };
}

function parseConfiguration(value: unknown, index: number): PlaylistConfigurationDraft {
  if (!isRecord(value)) {
    throw new Error(`Configuration ${index + 1} is invalid.`);
  }

  if (
    typeof value.id !== "string" ||
    typeof value.name !== "string" ||
    typeof value.targetPlaylistName !== "string" ||
    typeof value.targetPlaylistID !== "string" ||
    typeof value.targetTrackCount !== "number" ||
    (value.selectionMode !== "random" && value.selectionMode !== "percent") ||
    typeof value.isArchived !== "boolean" ||
    (value.updatedAt !== undefined && typeof value.updatedAt !== "string") ||
    !Array.isArray(value.sourcePlaylists)
  ) {
    throw new Error(`Configuration ${index + 1} is missing required fields.`);
  }

  return {
    id: value.id,
    name: value.name,
    targetPlaylistName: value.targetPlaylistName,
    targetPlaylistID: value.targetPlaylistID,
    sourcePlaylists: value.sourcePlaylists.map((sourcePlaylist, sourceIndex) =>
      parseSourcePlaylist(sourcePlaylist, sourceIndex)
    ),
    targetTrackCount: value.targetTrackCount,
    selectionMode: value.selectionMode,
    isArchived: value.isArchived,
    ...(typeof value.updatedAt === "string" ? { updatedAt: value.updatedAt } : {})
  };
}

function parseHistoryEntry(value: unknown): RebuildHistoryEntry {
  if (!isRecord(value)) {
    throw new Error("A rebuild history entry is invalid.");
  }

  if (
    typeof value.id !== "string" ||
    typeof value.configurationID !== "string" ||
    typeof value.finishedAt !== "string" ||
    (value.status !== "succeeded" && value.status !== "failed") ||
    typeof value.rebuiltTrackCount !== "number" ||
    typeof value.skippedDuplicateTrackCount !== "number" ||
    typeof value.skippedLocalTrackCount !== "number" ||
    typeof value.skippedInvalidTrackCount !== "number" ||
    !Array.isArray(value.sourceAllocations) ||
    (value.errorMessage !== null && typeof value.errorMessage !== "string")
  ) {
    throw new Error("A rebuild history entry is missing required fields.");
  }

  const sourceAllocations = value.sourceAllocations.map((allocation, index) => {
    if (
      !isRecord(allocation) ||
      typeof allocation.sourcePlaylistID !== "string" ||
      typeof allocation.sourcePlaylistName !== "string" ||
      (allocation.requestedTrackCount !== null && typeof allocation.requestedTrackCount !== "number") ||
      typeof allocation.selectedTrackCount !== "number"
    ) {
      throw new Error(`Source allocation ${index + 1} is invalid.`);
    }

    return {
      sourcePlaylistID: allocation.sourcePlaylistID,
      sourcePlaylistName: allocation.sourcePlaylistName,
      requestedTrackCount: allocation.requestedTrackCount,
      selectedTrackCount: allocation.selectedTrackCount
    };
  });

  return {
    id: value.id,
    configurationID: value.configurationID,
    finishedAt: value.finishedAt,
    status: value.status,
    rebuiltTrackCount: value.rebuiltTrackCount,
    skippedDuplicateTrackCount: value.skippedDuplicateTrackCount,
    skippedLocalTrackCount: value.skippedLocalTrackCount,
    skippedInvalidTrackCount: value.skippedInvalidTrackCount,
    sourceAllocations,
    errorMessage: value.errorMessage
  };
}

function parseDeletedConfigurationIDs(value: unknown): Record<string, string> | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (!isRecord(value) || Object.values(value).some((deletedAt) => typeof deletedAt !== "string")) {
    throw new Error("Backup deleted configurations are invalid.");
  }

  const entries = Object.entries(value as Record<string, string>);
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

function normalizeSnapshot(value: unknown): ConfigurationStoreSnapshot {
  if (!isRecord(value)) {
    throw new Error("Backup content is invalid.");
  }

  if (!Array.isArray(value.configurations)) {
    throw new Error("Backup configurations are invalid.");
  }

  if (!isRecord(value.rebuildHistoryByConfigurationID)) {
    throw new Error("Backup rebuild history is invalid.");
  }

  const deletedConfigurationIDs = parseDeletedConfigurationIDs(value.deletedConfigurationIDs);

  return {
    configurations: value.configurations.map((configuration, index) => parseConfiguration(configuration, index)),
    ...(deletedConfigurationIDs ? { deletedConfigurationIDs } : {}),
    rebuildHistoryByConfigurationID: Object.fromEntries(
      Object.entries(value.rebuildHistoryByConfigurationID).map(([configurationID, entries]) => {
        if (!Array.isArray(entries)) {
          throw new Error(`Rebuild history for ${configurationID} is invalid.`);
        }

        return [configurationID, entries.map((entry) => parseHistoryEntry(entry))];
      })
    )
  };
}

export interface LoadedSnapshot {
  snapshot: ConfigurationStoreSnapshot;
  /** True when stored data could not be read; it was kept under `unreadableSnapshotKey`. */
  wasUnreadable: boolean;
}

/**
 * Reads the browser snapshot. Data that cannot be parsed is copied to
 * `unreadableSnapshotKey` before an empty snapshot is returned, so the next save
 * does not destroy it.
 */
export function loadSnapshot(): LoadedSnapshot {
  const rawValue = window.localStorage.getItem(storageKey);
  if (!rawValue) {
    return { snapshot: defaultSnapshot(), wasUnreadable: false };
  }

  try {
    return { snapshot: normalizeSnapshot(JSON.parse(rawValue)), wasUnreadable: false };
  } catch {
    window.localStorage.setItem(unreadableSnapshotKey, rawValue);
    return { snapshot: defaultSnapshot(), wasUnreadable: true };
  }
}

export function persistSnapshot(snapshot: ConfigurationStoreSnapshot): void {
  window.localStorage.setItem(storageKey, JSON.stringify(snapshot));
}

export function createSnapshotBackup(snapshot: ConfigurationStoreSnapshot): string {
  const backupFile: SnapshotBackupFile = {
    version: backupVersion,
    exportedAt: new Date().toISOString(),
    snapshot
  };

  return JSON.stringify(backupFile, null, 2);
}

export function parseSnapshotBackup(rawValue: string): ConfigurationStoreSnapshot {
  let parsedValue: unknown;

  try {
    parsedValue = JSON.parse(rawValue);
  } catch {
    throw new Error("Backup file is not valid JSON.");
  }

  if (isRecord(parsedValue) && "snapshot" in parsedValue) {
    if (parsedValue.version !== backupVersion) {
      throw new Error("Backup file version is not supported.");
    }

    if (typeof parsedValue.exportedAt !== "string") {
      throw new Error("Backup export date is invalid.");
    }

    return normalizeSnapshot(parsedValue.snapshot);
  }

  return normalizeSnapshot(parsedValue);
}

export function saveConfiguration(
  snapshot: ConfigurationStoreSnapshot,
  draft: PlaylistConfigurationDraft,
  now: string = new Date().toISOString()
): ConfigurationStoreSnapshot {
  const configurations = snapshot.configurations.filter((configuration) => configuration.id !== draft.id);
  return {
    ...snapshot,
    configurations: [{ ...draft, updatedAt: now }, ...configurations]
  };
}

export function setArchiveState(
  snapshot: ConfigurationStoreSnapshot,
  configurationID: string,
  isArchived: boolean,
  now: string = new Date().toISOString()
): ConfigurationStoreSnapshot {
  return {
    ...snapshot,
    configurations: snapshot.configurations.map((configuration) =>
      configuration.id === configurationID ? { ...configuration, isArchived, updatedAt: now } : configuration
    )
  };
}

/**
 * Removes a configuration and its history, and records the deletion so sync does not
 * bring it back from GitHub or another device.
 */
export function deleteConfiguration(
  snapshot: ConfigurationStoreSnapshot,
  configurationID: string,
  now: string = new Date().toISOString()
): ConfigurationStoreSnapshot {
  const { [configurationID]: _removed, ...rebuildHistoryByConfigurationID } = snapshot.rebuildHistoryByConfigurationID;
  return {
    configurations: snapshot.configurations.filter((configuration) => configuration.id !== configurationID),
    rebuildHistoryByConfigurationID,
    deletedConfigurationIDs: { ...snapshot.deletedConfigurationIDs, [configurationID]: now }
  };
}

/**
 * Combines the deletion records of two snapshots (earliest deletion wins) and drops
 * deleted configurations and their history from `snapshot`.
 */
export function applyDeletions(
  snapshot: ConfigurationStoreSnapshot,
  other: ConfigurationStoreSnapshot["deletedConfigurationIDs"]
): ConfigurationStoreSnapshot {
  const deleted: Record<string, string> = { ...other };
  for (const [configurationID, deletedAt] of Object.entries(snapshot.deletedConfigurationIDs ?? {})) {
    const existing = deleted[configurationID];
    deleted[configurationID] = existing && existing < deletedAt ? existing : deletedAt;
  }

  const deletedIDs = Object.keys(deleted);
  if (deletedIDs.length === 0) {
    return snapshot;
  }

  const isDeleted = new Set(deletedIDs);
  return {
    configurations: snapshot.configurations.filter((configuration) => !isDeleted.has(configuration.id)),
    rebuildHistoryByConfigurationID: Object.fromEntries(
      Object.entries(snapshot.rebuildHistoryByConfigurationID).filter(([configurationID]) => !isDeleted.has(configurationID))
    ),
    deletedConfigurationIDs: Object.fromEntries(deletedIDs.sort().map((configurationID) => [configurationID, deleted[configurationID]]))
  };
}

export function recordRebuildHistory(
  snapshot: ConfigurationStoreSnapshot,
  entry: RebuildHistoryEntry
): ConfigurationStoreSnapshot {
  const existingEntries = snapshot.rebuildHistoryByConfigurationID[entry.configurationID] ?? [];
  return {
    ...snapshot,
    rebuildHistoryByConfigurationID: {
      ...snapshot.rebuildHistoryByConfigurationID,
      [entry.configurationID]: [entry, ...existingEntries].slice(0, maxHistoryEntriesPerConfiguration)
    }
  };
}

/**
 * Combines rebuild history from two snapshots (for example this browser and the
 * GitHub config repo, where the scheduled job records its runs). Entries are
 * matched by id, newest first, capped per configuration.
 */
export function mergeRebuildHistory(
  lhs: ConfigurationStoreSnapshot["rebuildHistoryByConfigurationID"],
  rhs: ConfigurationStoreSnapshot["rebuildHistoryByConfigurationID"]
): ConfigurationStoreSnapshot["rebuildHistoryByConfigurationID"] {
  const configurationIDs = new Set([...Object.keys(lhs), ...Object.keys(rhs)]);
  return Object.fromEntries(
    [...configurationIDs].map((configurationID) => {
      const entriesByID = new Map<string, RebuildHistoryEntry>();
      for (const entry of [...(lhs[configurationID] ?? []), ...(rhs[configurationID] ?? [])]) {
        entriesByID.set(entry.id, entry);
      }
      const entries = [...entriesByID.values()]
        // Ties break on id, so merging the same entries in either order gives the same result.
        .sort(
          (first, second) =>
            second.finishedAt.localeCompare(first.finishedAt) || first.id.localeCompare(second.id)
        )
        .slice(0, maxHistoryEntriesPerConfiguration);
      return [configurationID, entries];
    })
  );
}
