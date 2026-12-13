import type { ReactElement } from "react";
import type { PlaylistConfigurationDraft } from "../lib/types";

interface ArchivedPanelProps {
  configurations: PlaylistConfigurationDraft[];
  onRestore: (configurationID: string) => void;
  onDelete: (configuration: PlaylistConfigurationDraft) => void;
}

export function ArchivedPanel({ configurations, onRestore, onDelete }: ArchivedPanelProps): ReactElement {
  return (
    <section className="panel">
      <div className="panel__header">
        <h2>Archived</h2>
      </div>
      {configurations.length === 0 ? (
        <div className="panel__empty">Archived configurations will show up here.</div>
      ) : (
        <ul className="archived-list">
          {configurations.map((configuration) => (
            <li className="archived-row" key={configuration.id}>
              <div>
                <h3>{configuration.name}</h3>
                <p>{configuration.targetPlaylistName}</p>
              </div>
              <div className="card-actions">
                <button className="button button--secondary" onClick={() => onRestore(configuration.id)}>
                  Restore
                </button>
                <button className="button button--ghost button--danger" onClick={() => onDelete(configuration)}>
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
