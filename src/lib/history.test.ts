import { describe, expect, test } from "vitest";
import { historySummary } from "./history";
import type { RebuildHistoryEntry } from "./types";

function entry(overrides: Partial<RebuildHistoryEntry>): RebuildHistoryEntry {
  return {
    id: "h",
    configurationID: "c",
    finishedAt: "2026-12-12T10:00:00Z",
    status: "succeeded",
    rebuiltTrackCount: 50,
    skippedDuplicateTrackCount: 0,
    skippedLocalTrackCount: 0,
    skippedInvalidTrackCount: 0,
    sourceAllocations: [],
    errorMessage: null,
    ...overrides
  };
}

describe("historySummary", () => {
  test("leaves out kinds of skipped tracks with none skipped", () => {
    expect(historySummary(entry({}))).toBe("Rebuilt 50 tracks");
    expect(historySummary(entry({ skippedDuplicateTrackCount: 2, skippedInvalidTrackCount: 1 }))).toBe(
      "Rebuilt 50 tracks · skipped 2 duplicates, 1 unavailable track"
    );
    expect(historySummary(entry({ rebuiltTrackCount: 1, skippedLocalTrackCount: 3 }))).toBe(
      "Rebuilt 1 track · skipped 3 local-only tracks"
    );
  });

  test("shows the error of a failed rebuild", () => {
    expect(historySummary(entry({ status: "failed", errorMessage: "Spotify said no." }))).toBe("Spotify said no.");
    expect(historySummary(entry({ status: "failed" }))).toBe("Rebuild failed.");
  });
});
