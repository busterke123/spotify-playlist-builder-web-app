import type { ReactElement } from "react";
import { historySummary } from "../lib/history";
import type { RebuildHistoryEntry } from "../lib/types";
import { formatDateTime } from "../lib/utils";

interface RebuildHistoryModalProps {
  entries: RebuildHistoryEntry[];
  onClose: () => void;
}

export function RebuildHistoryModal({ entries, onClose }: RebuildHistoryModalProps): ReactElement {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <section className="modal" onClick={(event) => event.stopPropagation()}>
        <div className="panel__header">
          <h2>Rebuild history</h2>
          <button className="button button--ghost" onClick={onClose}>
            Close
          </button>
        </div>
        {entries.length === 0 ? (
          <div className="panel__empty">Confirmed rebuilds for this configuration will appear here.</div>
        ) : (
          <div className="history-list">
            {entries.map((entry) => (
              <article className="history-card" key={entry.id}>
                <h3>{historySummary(entry)}</h3>
                <p>{formatDateTime(entry.finishedAt)}</p>
                {entry.sourceAllocations.map((allocation) => (
                  <p className="history-card__detail" key={allocation.sourcePlaylistID}>
                    {allocation.sourcePlaylistName}:{" "}
                    {allocation.requestedTrackCount === null
                      ? `${allocation.selectedTrackCount} selected`
                      : `requested ${allocation.requestedTrackCount}, actual ${allocation.selectedTrackCount}`}
                  </p>
                ))}
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
