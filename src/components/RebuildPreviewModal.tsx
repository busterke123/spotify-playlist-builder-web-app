import type { ReactElement } from "react";
import type { PreviewState } from "../hooks/useRebuild";
import type { PlaylistRebuildPreview } from "../lib/types";

function allocationWasRebalanced(allocation: PlaylistRebuildPreview["sourceAllocations"][number]): boolean {
  return allocation.requestedTrackCount !== null && allocation.requestedTrackCount !== allocation.selectedTrackCount;
}

interface RebuildPreviewModalProps {
  previewState: PreviewState;
  onClose: () => void;
  onConfirm: () => void;
}

export function RebuildPreviewModal({ previewState, onClose, onConfirm }: RebuildPreviewModalProps): ReactElement {
  return (
    <div className="modal-backdrop" onClick={() => !previewState.isApplying && onClose()}>
      <section className="modal" onClick={(event) => event.stopPropagation()}>
        <div className="panel__header">
          <h2>Rebuild preview</h2>
          <button className="button button--ghost" onClick={onClose} disabled={previewState.isApplying}>
            Close
          </button>
        </div>
        <dl className="account-grid">
          <div>
            <dt>Target playlist</dt>
            <dd>{previewState.preview.targetPlaylistName}</dd>
          </div>
          <div>
            <dt>Tracks to write</dt>
            <dd>{previewState.preview.selection.selectedTracks.length}</dd>
          </div>
          <div>
            <dt>Duplicates skipped</dt>
            <dd>{previewState.preview.selection.skippedDuplicateTrackCount}</dd>
          </div>
          <div>
            <dt>Local-only skipped</dt>
            <dd>{previewState.preview.selection.skippedLocalTrackCount}</dd>
          </div>
          <div>
            <dt>Unavailable skipped</dt>
            <dd>{previewState.preview.selection.skippedInvalidTrackCount}</dd>
          </div>
        </dl>
        <div className="allocation-list">
          {previewState.preview.sourceAllocations.map((allocation) => (
            <article className="allocation-card" key={allocation.sourcePlaylistID}>
              <h3>{allocation.sourcePlaylistName}</h3>
              <p className={allocationWasRebalanced(allocation) ? "allocation-card__warn" : ""}>
                {allocation.requestedTrackCount === null
                  ? `Selected ${allocation.selectedTrackCount}`
                  : `Requested ${allocation.requestedTrackCount} • actual ${allocation.selectedTrackCount}`}
              </p>
            </article>
          ))}
        </div>
        <p className="inline-note">
          Confirming will replace the current contents of {previewState.preview.targetPlaylistName}.
        </p>
        {previewState.isApplying ? <div className="notice">{previewState.progressMessage ?? "Updating target playlist…"}</div> : null}
        <div className="modal__footer">
          <button className="button button--ghost" onClick={onClose} disabled={previewState.isApplying}>
            Cancel
          </button>
          <button className="button button--primary" onClick={onConfirm} disabled={previewState.isApplying}>
            {previewState.isApplying ? "Rebuilding…" : "Confirm rebuild"}
          </button>
        </div>
      </section>
    </div>
  );
}
