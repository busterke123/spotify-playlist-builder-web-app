import type { ReactElement } from "react";
import { historySummary } from "../lib/history";
import type { RebuildHistoryEntry } from "../lib/types";
import { formatDateTime } from "../lib/utils";
import { Modal } from "./Modal";

interface RebuildHistoryModalProps {
  configurationName: string;
  entries: RebuildHistoryEntry[];
  onClose: () => void;
}

export function RebuildHistoryModal({ configurationName, entries, onClose }: RebuildHistoryModalProps): ReactElement {
  return (
    <Modal
      title="Rebuild history"
      onDismiss={onClose}
      headerAction={
        <button className="button button--ghost" onClick={onClose}>
          Close
        </button>
      }
    >
      <p className="inline-note">{configurationName}</p>
      {entries.length === 0 ? (
        <div className="panel__empty">Confirmed rebuilds for this configuration will appear here.</div>
      ) : (
        <ul className="history-list">
          {entries.map((entry) => (
            <li className={entry.status === "failed" ? "history-card history-card--failed" : "history-card"} key={entry.id}>
              <p className="history-card__time">{formatDateTime(entry.finishedAt)}</p>
              <p className="history-card__summary">{historySummary(entry)}</p>
              {entry.sourceAllocations.length > 0 ? (
                <ul className="history-card__sources">
                  {entry.sourceAllocations.map((allocation) => (
                    <li className="history-card__detail" key={allocation.sourcePlaylistID}>
                      {allocation.sourcePlaylistName}:{" "}
                      {allocation.requestedTrackCount === null || allocation.requestedTrackCount === allocation.selectedTrackCount
                        ? allocation.selectedTrackCount
                        : `${allocation.selectedTrackCount} of ${allocation.requestedTrackCount}`}
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
