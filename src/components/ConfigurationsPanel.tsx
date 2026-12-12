import type { ReactElement } from "react";
import { selectionModeLabels } from "../lib/configuration";
import { historySummary } from "../lib/history";
import type {
  ConfigurationRebuildState,
  ConfigurationStoreSnapshot,
  PlaylistConfigurationDraft
} from "../lib/types";

function renderRebuildState(state: ConfigurationRebuildState): string | null {
  switch (state.type) {
    case "idle":
      return null;
    case "preparing-preview":
    case "rebuilding":
      return state.step;
    case "succeeded":
    case "failed":
      return state.message;
  }
}

interface ConfigurationsPanelProps {
  configurations: PlaylistConfigurationDraft[];
  historyByConfigurationID: ConfigurationStoreSnapshot["rebuildHistoryByConfigurationID"];
  rebuildStatesByConfigurationID: Record<string, ConfigurationRebuildState>;
  activeConfigurationID: string | null;
  onNew: () => void;
  onRebuild: (configuration: PlaylistConfigurationDraft) => void;
  onEdit: (configuration: PlaylistConfigurationDraft) => void;
  onShowHistory: (configurationID: string) => void;
}

/** Active configurations as cards with rebuild, edit and history actions. */
export function ConfigurationsPanel({
  configurations,
  historyByConfigurationID,
  rebuildStatesByConfigurationID,
  activeConfigurationID,
  onNew,
  onRebuild,
  onEdit,
  onShowHistory
}: ConfigurationsPanelProps): ReactElement {
  return (
    <section className="panel">
      <div className="panel__header">
        <h2>Configurations</h2>
        <button className="button button--ghost" onClick={onNew}>
          New
        </button>
      </div>
      {configurations.length === 0 ? (
        <div className="panel__empty">
          Create a saved setup with one target playlist and one or more source playlists.
        </div>
      ) : (
        <div className="configuration-grid">
          {configurations.map((configuration) => {
            const rebuildState = rebuildStatesByConfigurationID[configuration.id] ?? { type: "idle" as const };
            const latestHistoryEntry = historyByConfigurationID[configuration.id]?.[0];
            const statusMessage = renderRebuildState(rebuildState) ?? (latestHistoryEntry ? historySummary(latestHistoryEntry) : null);
            return (
              <article className="configuration-card" key={configuration.id}>
                <div className="configuration-card__top">
                  <div>
                    <h3>{configuration.name}</h3>
                    <p>Target: {configuration.targetPlaylistName}</p>
                  </div>
                </div>
                <p className="configuration-summary">
                  <span>{configuration.targetTrackCount} tracks</span>
                  <span>{selectionModeLabels[configuration.selectionMode]}</span>
                </p>
                <ul className="configuration-source-list">
                  {configuration.sourcePlaylists.map((sourcePlaylist) => (
                    <li className="configuration-source-item" key={sourcePlaylist.id}>
                      <span>{sourcePlaylist.playlistName}</span>
                      {configuration.selectionMode === "percent" ? (
                        <span className="configuration-source-share">{sourcePlaylist.percentage ?? 0}%</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {statusMessage ? <p className="status-text">{statusMessage}</p> : null}
                <div className="card-actions">
                  <button
                    className="button button--primary"
                    onClick={() => onRebuild(configuration)}
                    disabled={activeConfigurationID !== null && activeConfigurationID !== configuration.id}
                  >
                    Rebuild
                  </button>
                  <button
                    className="button button--secondary icon-button"
                    onClick={() => onEdit(configuration)}
                    aria-label="Edit configuration"
                    title="Edit configuration"
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M3 17.25V21h3.75L17.8 9.94l-3.75-3.75L3 17.25Zm2.92 2.33H5v-.92l9.06-9.06.92.92L5.92 19.58ZM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.13 1.13 3.75 3.75 1.13-1.13Z" />
                    </svg>
                  </button>
                  <button
                    className="button button--ghost icon-button"
                    onClick={() => onShowHistory(configuration.id)}
                    aria-label="Show rebuild history"
                    title="Show rebuild history"
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M13 3a9 9 0 1 0 8.95 10h-2.02A7 7 0 1 1 13 5c1.93 0 3.68.78 4.95 2.05L15 10h7V3l-2.63 2.63A8.96 8.96 0 0 0 13 3Zm-1 5v5.41l3.29 3.29 1.42-1.41L14 12.59V8h-2Z" />
                    </svg>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
