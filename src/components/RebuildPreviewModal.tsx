import type { ReactElement } from "react";
import type { PreviewState } from "../hooks/useRebuild";
import { skippedTrackParts } from "../lib/history";
import type { PlaylistRebuildPreview } from "../lib/types";
import { Modal } from "./Modal";

function allocationWasRebalanced(allocation: PlaylistRebuildPreview["sourceAllocations"][number]): boolean {
  return allocation.requestedTrackCount !== null && allocation.requestedTrackCount !== allocation.selectedTrackCount;
}

interface RebuildPreviewModalProps {
  previewState: PreviewState;
  onClose: () => void;
  onConfirm: () => void;
}

export function RebuildPreviewModal({ previewState, onClose, onConfirm }: RebuildPreviewModalProps): ReactElement {
  const { preview, isApplying } = previewState;
  const trackCount = preview.selection.selectedTracks.length;
  const skippedParts = skippedTrackParts({
    skippedDuplicateTrackCount: preview.selection.skippedDuplicateTrackCount,
    skippedLocalTrackCount: preview.selection.skippedLocalTrackCount,
    skippedInvalidTrackCount: preview.selection.skippedInvalidTrackCount
  });

  return (
    <Modal
      title="Rebuild preview"
      onDismiss={isApplying ? undefined : onClose}
      footer={
        <>
          <button className="button button--ghost" onClick={onClose} disabled={isApplying}>
            Cancel
          </button>
          <button className="button button--primary" onClick={onConfirm} disabled={isApplying}>
            {isApplying ? <span className="spinner" aria-hidden="true" /> : null}
            {isApplying ? "Rebuilding…" : "Confirm rebuild"}
          </button>
        </>
      }
    >
      <p className="preview-summary">
        <strong>{trackCount} tracks</strong> will replace everything in <strong>{preview.targetPlaylistName}</strong>.
      </p>
      {trackCount < preview.requestedTrackCount ? (
        <p className="inline-note">
          {preview.requestedTrackCount} were requested; the source playlists did not have enough usable tracks.
        </p>
      ) : null}
      {skippedParts.length > 0 ? <p className="inline-note">Skipped: {skippedParts.join(" · ")}.</p> : null}

      <h3 className="section-label">From each source</h3>
      <ul className="allocation-list">
        {preview.sourceAllocations.map((allocation) => (
          <li className="allocation-row" key={allocation.sourcePlaylistID}>
            <span className="allocation-row__name">{allocation.sourcePlaylistName}</span>
            <span className={allocationWasRebalanced(allocation) ? "allocation-row__count allocation-card__warn" : "allocation-row__count"}>
              {allocation.requestedTrackCount === null || !allocationWasRebalanced(allocation)
                ? `${allocation.selectedTrackCount}`
                : `${allocation.selectedTrackCount} of ${allocation.requestedTrackCount}`}
            </span>
          </li>
        ))}
      </ul>

      {isApplying ? (
        <p className="notice" role="status">
          {previewState.progressMessage ?? "Updating target playlist…"}
        </p>
      ) : null}
    </Modal>
  );
}
