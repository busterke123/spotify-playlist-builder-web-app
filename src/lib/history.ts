import type {
  PlaylistRebuildPreview,
  RebuildHistoryEntry,
  RebuildHistoryStatus
} from "./types";
import { generateID } from "./utils";

type SkippedCounts = Pick<
  RebuildHistoryEntry,
  "skippedDuplicateTrackCount" | "skippedLocalTrackCount" | "skippedInvalidTrackCount"
>;

function countOf(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

/** Short descriptions of the skipped tracks, leaving out kinds with none skipped. */
export function skippedTrackParts(counts: SkippedCounts): string[] {
  return [
    counts.skippedDuplicateTrackCount > 0
      ? countOf(counts.skippedDuplicateTrackCount, "duplicate", "duplicates")
      : null,
    counts.skippedLocalTrackCount > 0 ? countOf(counts.skippedLocalTrackCount, "local-only track", "local-only tracks") : null,
    counts.skippedInvalidTrackCount > 0
      ? countOf(counts.skippedInvalidTrackCount, "unavailable track", "unavailable tracks")
      : null
  ].filter((part): part is string => part !== null);
}

/** One-line outcome, for example "Rebuilt 50 tracks · skipped 2 duplicates". */
export function historySummary(entry: RebuildHistoryEntry): string {
  if (entry.status === "failed") {
    return entry.errorMessage ?? "Rebuild failed.";
  }

  const skipped = skippedTrackParts(entry);
  const rebuilt = `Rebuilt ${countOf(entry.rebuiltTrackCount, "track", "tracks")}`;
  return skipped.length > 0 ? `${rebuilt} · skipped ${skipped.join(", ")}` : rebuilt;
}

export function createHistoryEntry(params: {
  configurationID: string;
  preview: PlaylistRebuildPreview;
  finishedAt: string;
  errorMessage?: string | null;
}): RebuildHistoryEntry {
  const status: RebuildHistoryStatus = params.errorMessage ? "failed" : "succeeded";

  return {
    id: generateID(),
    configurationID: params.configurationID,
    finishedAt: params.finishedAt,
    status,
    rebuiltTrackCount: params.preview.selection.selectedTracks.length,
    skippedDuplicateTrackCount: params.preview.selection.skippedDuplicateTrackCount,
    skippedLocalTrackCount: params.preview.selection.skippedLocalTrackCount,
    skippedInvalidTrackCount: params.preview.selection.skippedInvalidTrackCount,
    sourceAllocations: params.preview.sourceAllocations,
    errorMessage: params.errorMessage ?? null
  };
}
