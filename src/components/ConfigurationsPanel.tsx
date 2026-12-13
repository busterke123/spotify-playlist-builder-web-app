import type { ReactElement } from "react";
import { selectionModeLabels } from "../lib/configuration";
import { historySummary } from "../lib/history";
import type {
  ConfigurationRebuildState,
  ConfigurationStoreSnapshot,
  PlaylistConfigurationDraft,
  RebuildHistoryEntry
} from "../lib/types";
import { formatDateTime } from "../lib/utils";
import { EditIcon, HistoryIcon } from "./icons";

interface CardStatus {
  text: string;
  detail: string | null;
  tone: "busy" | "error" | "plain";
}

function cardStatus(state: ConfigurationRebuildState, latestEntry: RebuildHistoryEntry | undefined): CardStatus | null {
  if (state.type === "preparing-preview" || state.type === "rebuilding") {
    return { text: state.step, detail: null, tone: "busy" };
  }
  if (state.type === "failed") {
    return { text: state.message, detail: null, tone: "error" };
  }
  if (!latestEntry) {
    return null;
  }
  return {
    text: historySummary(latestEntry),
    detail: `${latestEntry.status === "failed" ? "Failed" : "Last rebuild"} ${formatDateTime(latestEntry.finishedAt)}`,
    tone: latestEntry.status === "failed" ? "error" : "plain"
  };
}

function rebuildButtonLabel(state: ConfigurationRebuildState): string {
  switch (state.type) {
    case "preparing-preview":
      return "Preparing…";
    case "rebuilding":
      return "Rebuilding…";
    default:
      return "Rebuild";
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
        <button className="button button--secondary" onClick={onNew}>
          New
        </button>
      </div>
      {configurations.length === 0 ? (
        <div className="panel__empty">
          Create a saved setup with one target playlist and one or more source playlists.
        </div>
      ) : (
        <ul className="configuration-grid">
          {configurations.map((configuration) => {
            const rebuildState = rebuildStatesByConfigurationID[configuration.id] ?? { type: "idle" as const };
            const status = cardStatus(rebuildState, historyByConfigurationID[configuration.id]?.[0]);
            const isBusy = activeConfigurationID === configuration.id;
            return (
              <li className="configuration-card" key={configuration.id}>
                <div className="configuration-card__top">
                  <h3>{configuration.name}</h3>
                  <p>
                    {configuration.targetTrackCount} tracks into <strong>{configuration.targetPlaylistName}</strong>
                  </p>
                </div>
                <p className="configuration-summary">
                  {selectionModeLabels[configuration.selectionMode]} from {configuration.sourcePlaylists.length}{" "}
                  {configuration.sourcePlaylists.length === 1 ? "source" : "sources"}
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
                {status ? (
                  <div className={`status-text status-text--${status.tone}`} role="status">
                    {status.tone === "busy" ? <span className="spinner spinner--dark" aria-hidden="true" /> : null}
                    <span>
                      {status.text}
                      {status.detail ? <span className="status-text__detail">{status.detail}</span> : null}
                    </span>
                  </div>
                ) : null}
                <div className="card-actions">
                  <button
                    className="button button--primary"
                    onClick={() => onRebuild(configuration)}
                    disabled={activeConfigurationID !== null}
                  >
                    {isBusy ? <span className="spinner" aria-hidden="true" /> : null}
                    {rebuildButtonLabel(rebuildState)}
                  </button>
                  <button className="button button--ghost button--with-icon" onClick={() => onEdit(configuration)}>
                    <EditIcon />
                    Edit
                  </button>
                  <button
                    className="button button--ghost button--with-icon"
                    onClick={() => onShowHistory(configuration.id)}
                  >
                    <HistoryIcon />
                    History
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
