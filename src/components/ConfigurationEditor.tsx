import { useEffect, useId, useRef, useState } from "react";
import type { ReactElement } from "react";
import { createEmptyConfiguration, validateConfiguration } from "../lib/configuration";
import type { PlaylistConfigurationDraft, PlaylistSummary, SelectionMode } from "../lib/types";
import { clamp } from "../lib/utils";
import { CloseIcon } from "./icons";
import { Modal } from "./Modal";
import { PlaylistPicker } from "./PlaylistPicker";
import type { PickerMode } from "./PlaylistPicker";

const selectionModeHints: Record<SelectionMode, string> = {
  random: "Picks tracks at random from all source playlists together.",
  percent: "Each source playlist contributes a set share of the tracks."
};

/** Reads a whole number typed into a number field; an empty field reads as 0. */
function wholeNumber(value: string, max: number): number {
  return value === "" ? 0 : clamp(Math.trunc(Number(value)) || 0, 0, max);
}

/** Splits 100% over `count` sources, giving the remainder to the first ones. */
function evenPercentages(count: number): number[] {
  const base = Math.floor(100 / count);
  return Array.from({ length: count }, (_, index) => base + (index < 100 - base * count ? 1 : 0));
}

function percentageTotal(draft: PlaylistConfigurationDraft): number {
  return draft.sourcePlaylists.reduce((total, sourcePlaylist) => total + (sourcePlaylist.percentage ?? 0), 0);
}

interface ConfigurationEditorProps {
  /** The configuration to edit, or undefined for a new one. */
  configuration?: PlaylistConfigurationDraft;
  isExisting: boolean;
  playlistCache: PlaylistSummary[];
  onLoadPlaylists: () => Promise<unknown>;
  onCreatePlaylist: (name: string) => Promise<PlaylistSummary>;
  onSave: (draft: PlaylistConfigurationDraft) => void;
  onArchive: (configurationID: string) => void;
  onClose: () => void;
  onError: (message: string) => void;
}

/** Editor for one configuration, with the Spotify playlist picker. */
export function ConfigurationEditor({
  configuration,
  isExisting,
  playlistCache,
  onLoadPlaylists,
  onCreatePlaylist,
  onSave,
  onArchive,
  onClose,
  onError
}: ConfigurationEditorProps): ReactElement {
  const [initialDraft] = useState<PlaylistConfigurationDraft>(() =>
    configuration ? structuredClone(configuration) : createEmptyConfiguration()
  );
  const [draft, setDraft] = useState<PlaylistConfigurationDraft>(initialDraft);
  const [validationIssues, setValidationIssues] = useState<string[]>([]);
  // Known once the playlists have been loaded for the picker.
  const followedPlaylistIDs = new Set(
    playlistCache.filter((playlist) => !playlist.isOwnOrCollaborative).map((playlist) => playlist.id)
  );
  const [pickerMode, setPickerMode] = useState<PickerMode | null>(null);
  const [isLoadingPlaylists, setIsLoadingPlaylists] = useState(false);
  const issuesRef = useRef<HTMLDivElement | null>(null);
  const fieldID = useId();

  const isDirty = JSON.stringify(draft) !== JSON.stringify(initialDraft);
  const isPercentMode = draft.selectionMode === "percent";
  const total = percentageTotal(draft);

  useEffect(() => {
    if (validationIssues.length > 0) {
      issuesRef.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    }
  }, [validationIssues]);

  const updateDraft = (updater: (current: PlaylistConfigurationDraft) => PlaylistConfigurationDraft) => {
    setDraft(updater);
    setValidationIssues([]);
  };

  /** Asks before throwing away edits on a stray backdrop tap or Escape. */
  const requestClose = () => {
    if (!isDirty || window.confirm("Discard your unsaved changes?")) {
      onClose();
    }
  };

  const saveDraft = () => {
    const issues = validateConfiguration(draft);
    if (issues.length > 0) {
      setValidationIssues(issues);
      return;
    }
    onSave(draft);
  };

  const archive = () => {
    if (!isDirty || window.confirm("Archive without saving your changes?")) {
      onArchive(draft.id);
    }
  };

  const openPicker = async (mode: PickerMode) => {
    setPickerMode(mode);
    setIsLoadingPlaylists(true);
    try {
      await onLoadPlaylists();
    } catch (error) {
      onError(error instanceof Error ? error.message : "Could not load playlists.");
      if (playlistCache.length === 0) {
        setPickerMode(null);
      }
    } finally {
      setIsLoadingPlaylists(false);
    }
  };

  const pickTarget = (playlist: PlaylistSummary) => {
    updateDraft((current) => ({ ...current, targetPlaylistID: playlist.id, targetPlaylistName: playlist.name }));
    setPickerMode(null);
  };

  const toggleSource = (playlist: PlaylistSummary) => {
    updateDraft((current) => {
      if (current.sourcePlaylists.some((sourcePlaylist) => sourcePlaylist.playlistID === playlist.id)) {
        return {
          ...current,
          sourcePlaylists: current.sourcePlaylists.filter((sourcePlaylist) => sourcePlaylist.playlistID !== playlist.id)
        };
      }
      return {
        ...current,
        sourcePlaylists: [
          ...current.sourcePlaylists,
          {
            id: playlist.id,
            playlistID: playlist.id,
            playlistName: playlist.name,
            // A new source takes whatever share is still unassigned.
            percentage: current.selectionMode === "percent" ? Math.max(0, 100 - percentageTotal(current)) : undefined
          }
        ]
      };
    });
  };

  const createTarget = async (name: string) => {
    try {
      pickTarget(await onCreatePlaylist(name));
    } catch (error) {
      onError(error instanceof Error ? error.message : "Could not create playlist.");
    }
  };

  const splitEvenly = () => {
    updateDraft((current) => {
      const percentages = evenPercentages(current.sourcePlaylists.length);
      return {
        ...current,
        sourcePlaylists: current.sourcePlaylists.map((sourcePlaylist, index) => ({
          ...sourcePlaylist,
          percentage: percentages[index]
        }))
      };
    });
  };

  return (
    <Modal
      title={isExisting ? "Edit configuration" : "New configuration"}
      className="modal--large editor-modal"
      onDismiss={requestClose}
      footer={
        <>
          {isExisting ? (
            <button className="button button--ghost modal__footer-start" onClick={archive}>
              Archive
            </button>
          ) : null}
          <button className="button button--ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="button button--primary" onClick={saveDraft}>
            Save
          </button>
        </>
      }
    >
      {validationIssues.length > 0 ? (
        <div className="notice notice--error" ref={issuesRef} role="alert">
          <div>
            <strong>Fix before saving</strong>
            <ul className="issue-list">
              {validationIssues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}

      <div className="editor-grid">
        <div className="field field--full">
          <label htmlFor={`${fieldID}-name`}>Configuration name</label>
          <input
            id={`${fieldID}-name`}
            value={draft.name}
            autoComplete="off"
            onChange={(event) => updateDraft((current) => ({ ...current, name: event.target.value }))}
          />
        </div>
        <div className="field">
          <label htmlFor={`${fieldID}-mode`}>Selection mode</label>
          <select
            id={`${fieldID}-mode`}
            value={draft.selectionMode}
            aria-describedby={`${fieldID}-mode-hint`}
            onChange={(event) => {
              const selectionMode = event.target.value as SelectionMode;
              updateDraft((current) => ({
                ...current,
                selectionMode,
                sourcePlaylists:
                  selectionMode === "percent"
                    ? current.sourcePlaylists.map((sourcePlaylist) => ({
                        ...sourcePlaylist,
                        percentage: sourcePlaylist.percentage ?? 0
                      }))
                    : current.sourcePlaylists
              }));
            }}
          >
            <option value="random">Random</option>
            <option value="percent">Percent</option>
          </select>
          <p className="field__hint" id={`${fieldID}-mode-hint`}>
            {selectionModeHints[draft.selectionMode]}
          </p>
        </div>
        <div className="field">
          <label htmlFor={`${fieldID}-count`}>Number of tracks</label>
          <input
            id={`${fieldID}-count`}
            type="number"
            inputMode="numeric"
            min={1}
            max={500}
            value={draft.targetTrackCount === 0 ? "" : draft.targetTrackCount}
            onChange={(event) =>
              updateDraft((current) => ({ ...current, targetTrackCount: wholeNumber(event.target.value, 500) }))
            }
          />
          <p className="field__hint">Between 1 and 500.</p>
        </div>
      </div>

      <section className="editor-section" aria-labelledby={`${fieldID}-target`}>
        <h3 id={`${fieldID}-target`}>Target playlist</h3>
        <p className="field__hint">A rebuild replaces everything in this playlist.</p>
        {draft.targetPlaylistID ? (
          <div className="selected-playlist">
            <span className="selected-playlist__name">{draft.targetPlaylistName}</span>
            <button className="button button--secondary" onClick={() => void openPicker("target")}>
              Change
            </button>
          </div>
        ) : (
          <button className="button button--secondary button--block" onClick={() => void openPicker("target")}>
            Choose target playlist
          </button>
        )}
      </section>

      <section className="editor-section" aria-labelledby={`${fieldID}-sources`}>
        <div className="editor-section__header">
          <h3 id={`${fieldID}-sources`}>Source playlists</h3>
          {isPercentMode && draft.sourcePlaylists.length > 0 ? (
            <span className={total === 100 ? "percent-total" : "percent-total percent-total--warn"} role="status">
              Total {total}%{total === 100 ? "" : " of 100%"}
            </span>
          ) : null}
        </div>
        {draft.sourcePlaylists.length === 0 ? (
          <p className="panel__empty">No source playlists yet.</p>
        ) : (
          <ul className="source-list">
            {draft.sourcePlaylists.map((sourcePlaylist) => (
              <li
                className={
                  followedPlaylistIDs.has(sourcePlaylist.playlistID) ? "source-row source-row--warning" : "source-row"
                }
                key={sourcePlaylist.id}
              >
                <span className="source-row__name">{sourcePlaylist.playlistName}</span>
                {isPercentMode ? (
                  <span className="percent-input">
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={100}
                      placeholder="0"
                      aria-label={`Share of ${sourcePlaylist.playlistName} in percent`}
                      value={sourcePlaylist.percentage ? sourcePlaylist.percentage : ""}
                      onChange={(event) =>
                        updateDraft((current) => ({
                          ...current,
                          sourcePlaylists: current.sourcePlaylists.map((item) =>
                            item.id === sourcePlaylist.id
                              ? { ...item, percentage: wholeNumber(event.target.value, 100) }
                              : item
                          )
                        }))
                      }
                    />
                    <span aria-hidden="true">%</span>
                  </span>
                ) : null}
                <button
                  className="button button--ghost icon-button"
                  aria-label={`Remove ${sourcePlaylist.playlistName}`}
                  onClick={() =>
                    updateDraft((current) => ({
                      ...current,
                      sourcePlaylists: current.sourcePlaylists.filter((item) => item.id !== sourcePlaylist.id)
                    }))
                  }
                >
                  <CloseIcon />
                </button>
                {followedPlaylistIDs.has(sourcePlaylist.playlistID) ? (
                  <p className="inline-note inline-note--warning source-row__note">
                    You only follow this playlist. Spotify may not return its tracks, and then rebuilds fail. Use a
                    playlist you own or collaborate on, for example a copy of this one.
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        <div className="card-actions">
          <button className="button button--secondary" onClick={() => void openPicker("sources")}>
            Add source playlists
          </button>
          {isPercentMode && draft.sourcePlaylists.length > 1 ? (
            <button className="button button--ghost" onClick={splitEvenly}>
              Split evenly
            </button>
          ) : null}
        </div>
      </section>

      {pickerMode ? (
        <PlaylistPicker
          mode={pickerMode}
          playlists={playlistCache}
          isLoading={isLoadingPlaylists}
          targetPlaylistID={draft.targetPlaylistID}
          sourcePlaylistIDs={draft.sourcePlaylists.map((sourcePlaylist) => sourcePlaylist.playlistID)}
          onPickTarget={pickTarget}
          onToggleSource={toggleSource}
          onCreateTarget={createTarget}
          onClose={() => setPickerMode(null)}
        />
      ) : null}
    </Modal>
  );
}
