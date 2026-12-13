import { useState } from "react";
import type { ReactElement } from "react";
import { createEmptyConfiguration, validateConfiguration } from "../lib/configuration";
import type { PlaylistConfigurationDraft, PlaylistSummary } from "../lib/types";
import { clamp } from "../lib/utils";

type PickerMode = "target" | "sources";

interface EditorState {
  draft: PlaylistConfigurationDraft;
  validationIssues: string[];
  saveError: string | null;
  pickerMode: PickerMode | null;
  isCreatingTargetPlaylist: boolean;
}

function initialEditorState(configuration?: PlaylistConfigurationDraft): EditorState {
  return {
    draft: configuration ? structuredClone(configuration) : createEmptyConfiguration(),
    validationIssues: [],
    saveError: null,
    pickerMode: null,
    isCreatingTargetPlaylist: false
  };
}

interface ConfigurationEditorProps {
  /** The configuration to edit, or undefined for a new one. */
  configuration?: PlaylistConfigurationDraft;
  isExisting: boolean;
  playlistCache: PlaylistSummary[];
  onLoadPlaylists: () => Promise<unknown>;
  onCreatePlaylist: (name: string) => Promise<PlaylistSummary>;
  onSave: (draft: PlaylistConfigurationDraft) => void;
  onClose: () => void;
  onError: (message: string) => void;
}

/** Modal editor for one configuration, with the Spotify playlist picker. */
export function ConfigurationEditor({
  configuration,
  isExisting,
  playlistCache,
  onLoadPlaylists,
  onCreatePlaylist,
  onSave,
  onClose,
  onError
}: ConfigurationEditorProps): ReactElement {
  const [editorState, setEditorState] = useState<EditorState>(() => initialEditorState(configuration));
  // Known once the playlists have been loaded for the picker.
  const followedPlaylistIDs = new Set(
    playlistCache.filter((playlist) => !playlist.isOwnOrCollaborative).map((playlist) => playlist.id)
  );

  const saveDraft = () => {
    const issues = validateConfiguration(editorState.draft);
    if (issues.length > 0) {
      setEditorState({
        ...editorState,
        validationIssues: issues
      });
      return;
    }

    onSave(editorState.draft);
  };

  const updateDraft = (updater: (draft: PlaylistConfigurationDraft) => PlaylistConfigurationDraft) => {
    setEditorState((currentState) => ({
      ...currentState,
      draft: updater(currentState.draft),
      validationIssues: [],
      saveError: null
    }));
  };

  const openPicker = async (pickerMode: PickerMode) => {
    try {
      await onLoadPlaylists();
      setEditorState((currentState) => ({ ...currentState, pickerMode }));
    } catch (error) {
      onError(error instanceof Error ? error.message : "Could not load playlists.");
    }
  };

  const createTargetPlaylist = async () => {
    try {
      setEditorState({
        ...editorState,
        isCreatingTargetPlaylist: true,
        saveError: null
      });
      const playlist = await onCreatePlaylist(editorState.draft.targetPlaylistName);
      setEditorState((currentState) => ({
        ...currentState,
        isCreatingTargetPlaylist: false,
        draft: {
          ...currentState.draft,
          targetPlaylistID: playlist.id,
          targetPlaylistName: playlist.name
        }
      }));
    } catch (error) {
      setEditorState((currentState) => ({
        ...currentState,
        isCreatingTargetPlaylist: false,
        saveError: error instanceof Error ? error.message : "Could not create playlist."
      }));
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <section className="modal modal--large" onClick={(event) => event.stopPropagation()}>
        <div className="panel__header">
          <h2>{isExisting ? "Edit configuration" : "New configuration"}</h2>
          <button className="button button--ghost" onClick={onClose}>
            Close
          </button>
        </div>
        <div className="editor-grid">
          <div className="field">
            <label>Configuration name</label>
            <input
              value={editorState.draft.name}
              onChange={(event) => updateDraft((draft) => ({ ...draft, name: event.target.value }))}
            />
          </div>
          <div className="field">
            <label>Selection mode</label>
            <select
              value={editorState.draft.selectionMode}
              onChange={(event) =>
                updateDraft((draft) => ({
                  ...draft,
                  selectionMode: event.target.value as PlaylistConfigurationDraft["selectionMode"],
                  sourcePlaylists:
                    event.target.value === "percent"
                      ? draft.sourcePlaylists.map((sourcePlaylist) => ({
                          ...sourcePlaylist,
                          percentage: sourcePlaylist.percentage ?? 0
                        }))
                      : draft.sourcePlaylists
                }))
              }
            >
              <option value="random">Random</option>
              <option value="percent">Percent</option>
            </select>
          </div>
          <div className="field">
            <label>Target track count</label>
            <input
              type="number"
              min={1}
              max={500}
              value={editorState.draft.targetTrackCount}
              onChange={(event) =>
                updateDraft((draft) => ({
                  ...draft,
                  targetTrackCount: clamp(Number(event.target.value) || 1, 1, 500)
                }))
              }
            />
          </div>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={editorState.draft.isArchived}
              onChange={(event) =>
                updateDraft((draft) => ({
                  ...draft,
                  isArchived: event.target.checked
                }))
              }
            />
            Archive configuration
          </label>
        </div>

        <section className="subpanel">
          <div className="panel__header">
            <h3>Target playlist</h3>
          </div>
          <div className="editor-grid">
            <div className="field field--full">
              <label>Target playlist name</label>
              <input
                value={editorState.draft.targetPlaylistName}
                onChange={(event) =>
                  updateDraft((draft) => ({
                    ...draft,
                    targetPlaylistName: event.target.value
                  }))
                }
              />
            </div>
            <div className="card-actions">
              <button className="button button--secondary" onClick={() => void openPicker("target")}>
                Browse Spotify playlists
              </button>
              <button
                className="button button--ghost"
                onClick={() => void createTargetPlaylist()}
                disabled={editorState.isCreatingTargetPlaylist || editorState.draft.targetPlaylistName.trim() === ""}
              >
                {editorState.isCreatingTargetPlaylist ? "Creating…" : "Create target playlist in Spotify"}
              </button>
            </div>
          </div>
          {editorState.draft.targetPlaylistID ? (
            <p className="inline-note">Selected target: {editorState.draft.targetPlaylistName}</p>
          ) : (
            <p className="inline-note">
              Pick a Spotify playlist you own or collaborate on, or create a new private one.
            </p>
          )}
        </section>

        <section className="subpanel">
          <div className="panel__header">
            <h3>Source playlists</h3>
            <button className="button button--secondary" onClick={() => void openPicker("sources")}>
              Add source playlist
            </button>
          </div>
          {editorState.draft.sourcePlaylists.length === 0 ? (
            <div className="panel__empty">No source playlists selected.</div>
          ) : (
            <div className="source-list">
              {editorState.draft.sourcePlaylists.map((sourcePlaylist) => (
                <div className="source-row" key={sourcePlaylist.id}>
                  <div className="field field--grow">
                    <label>Source playlist name</label>
                    <input value={sourcePlaylist.playlistName} readOnly />
                  </div>
                  {editorState.draft.selectionMode === "percent" ? (
                    <div className="field">
                      <label>Contribution %</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={sourcePlaylist.percentage ?? 0}
                        onChange={(event) =>
                          updateDraft((draft) => ({
                            ...draft,
                            sourcePlaylists: draft.sourcePlaylists.map((item) =>
                              item.id === sourcePlaylist.id
                                ? {
                                    ...item,
                                    percentage: clamp(Number(event.target.value) || 0, 0, 100)
                                  }
                                : item
                            )
                          }))
                        }
                      />
                    </div>
                  ) : null}
                  <button
                    className="button button--ghost"
                    onClick={() =>
                      updateDraft((draft) => ({
                        ...draft,
                        sourcePlaylists: draft.sourcePlaylists.filter((item) => item.id !== sourcePlaylist.id)
                      }))
                    }
                  >
                    Remove
                  </button>
                  {followedPlaylistIDs.has(sourcePlaylist.playlistID) ? (
                    <p className="inline-note inline-note--warning source-row__note">
                      You only follow this playlist. Spotify may not return its tracks, and then rebuilds fail. Use a
                      playlist you own or collaborate on, for example a copy of this one.
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </section>

        {editorState.validationIssues.length > 0 ? (
          <section className="notice notice--error">
            <div>
              <strong>Fix before saving</strong>
              <ul className="issue-list">
                {editorState.validationIssues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            </div>
          </section>
        ) : null}
        {editorState.saveError ? <div className="notice notice--error">{editorState.saveError}</div> : null}

        <div className="modal__footer">
          <button className="button button--ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="button button--primary" onClick={saveDraft}>
            Save
          </button>
        </div>

        {editorState.pickerMode ? (
          <div className="picker">
            <div className="panel__header">
              <h3>{editorState.pickerMode === "target" ? "Target playlist" : "Source playlists"}</h3>
              <button
                className="button button--ghost"
                onClick={() => setEditorState({ ...editorState, pickerMode: null })}
              >
                Done
              </button>
            </div>
            <div className="picker-list">
              {playlistCache.map((playlist) => {
                // Only owners and collaborators can change a playlist, so a followed one cannot be a target.
                const targetDisabled =
                  editorState.pickerMode === "target" &&
                  (!playlist.isOwnOrCollaborative ||
                    editorState.draft.sourcePlaylists.some((sourcePlaylist) => sourcePlaylist.playlistID === playlist.id));
                const sourceDisabled =
                  editorState.pickerMode === "sources" &&
                  editorState.draft.targetPlaylistID === playlist.id;
                const isDisabled = targetDisabled || sourceDisabled;
                const showsFollowedWarning = editorState.pickerMode === "sources" && !playlist.isOwnOrCollaborative;

                return (
                  <button
                    className={showsFollowedWarning ? "picker-row picker-row--warning" : "picker-row"}
                    key={playlist.id}
                    disabled={isDisabled}
                    onClick={() => {
                      if (editorState.pickerMode === "target") {
                        setEditorState({
                          ...editorState,
                          pickerMode: null,
                          draft: {
                            ...editorState.draft,
                            targetPlaylistID: playlist.id,
                            targetPlaylistName: playlist.name
                          }
                        });
                        return;
                      }

                      if (
                        editorState.draft.sourcePlaylists.some(
                          (sourcePlaylist) => sourcePlaylist.playlistID === playlist.id
                        )
                      ) {
                        return;
                      }

                      setEditorState({
                        ...editorState,
                        draft: {
                          ...editorState.draft,
                          sourcePlaylists: [
                            ...editorState.draft.sourcePlaylists,
                            {
                              id: playlist.id,
                              playlistID: playlist.id,
                              playlistName: playlist.name,
                              percentage: editorState.draft.selectionMode === "percent" ? 0 : undefined
                            }
                          ]
                        }
                      });
                    }}
                  >
                    <span>{playlist.name}</span>
                    <span className="picker-row__meta">
                      {playlist.ownerDisplayName}
                      {playlist.trackCount === null ? "" : ` • ${playlist.trackCount} tracks`}
                      {playlist.isOwnOrCollaborative ? "" : " • followed"}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}
