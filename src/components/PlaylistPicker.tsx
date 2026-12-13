import { useId, useState } from "react";
import type { ReactElement } from "react";
import type { PlaylistSummary } from "../lib/types";
import { CheckIcon } from "./icons";
import { Modal } from "./Modal";

export type PickerMode = "target" | "sources";

interface PlaylistPickerProps {
  mode: PickerMode;
  playlists: PlaylistSummary[];
  isLoading: boolean;
  targetPlaylistID: string;
  sourcePlaylistIDs: string[];
  onPickTarget: (playlist: PlaylistSummary) => void;
  onToggleSource: (playlist: PlaylistSummary) => void;
  /** Creates a new private playlist and picks it as the target. */
  onCreateTarget: (name: string) => Promise<void>;
  onClose: () => void;
}

/** Full-screen Spotify playlist picker with search, layered over the configuration editor. */
export function PlaylistPicker({
  mode,
  playlists,
  isLoading,
  targetPlaylistID,
  sourcePlaylistIDs,
  onPickTarget,
  onToggleSource,
  onCreateTarget,
  onClose
}: PlaylistPickerProps): ReactElement {
  const [query, setQuery] = useState("");
  const [newPlaylistName, setNewPlaylistName] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const searchID = useId();
  const newPlaylistID = useId();

  const normalizedQuery = query.trim().toLowerCase();
  const visiblePlaylists = normalizedQuery
    ? playlists.filter(
        (playlist) =>
          playlist.name.toLowerCase().includes(normalizedQuery) ||
          playlist.ownerDisplayName.toLowerCase().includes(normalizedQuery)
      )
    : playlists;
  const sourceIDs = new Set(sourcePlaylistIDs);
  const selectedSourceCount = sourcePlaylistIDs.length;

  const createTarget = async () => {
    setIsCreating(true);
    try {
      await onCreateTarget(newPlaylistName);
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <Modal
      title={mode === "target" ? "Choose target playlist" : "Choose source playlists"}
      layer="top"
      className="picker-modal"
      onDismiss={onClose}
      footer={
        <button className="button button--primary button--block" onClick={onClose}>
          {mode === "sources" ? `Done · ${selectedSourceCount} selected` : "Done"}
        </button>
      }
    >
      {mode === "target" ? (
        <form
          className="picker-create"
          onSubmit={(event) => {
            event.preventDefault();
            void createTarget();
          }}
        >
          <label htmlFor={newPlaylistID}>New private playlist</label>
          <div className="picker-create__row">
            <input
              id={newPlaylistID}
              value={newPlaylistName}
              placeholder="Playlist name"
              autoComplete="off"
              onChange={(event) => setNewPlaylistName(event.target.value)}
            />
            <button
              type="submit"
              className="button button--secondary"
              disabled={isCreating || newPlaylistName.trim() === ""}
            >
              {isCreating ? "Creating…" : "Create"}
            </button>
          </div>
        </form>
      ) : (
        <p className="inline-note">Tap playlists to add or remove them.</p>
      )}

      <div className="picker-search">
        <label htmlFor={searchID} className="visually-hidden">
          Search playlists
        </label>
        <input
          id={searchID}
          type="search"
          value={query}
          placeholder="Search your playlists"
          autoComplete="off"
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>

      {isLoading && playlists.length === 0 ? (
        <p className="panel__empty" role="status">
          Loading playlists…
        </p>
      ) : visiblePlaylists.length === 0 ? (
        <p className="panel__empty">{normalizedQuery ? "No playlists match your search." : "No playlists found."}</p>
      ) : (
        <ul className="picker-list">
          {visiblePlaylists.map((playlist) => {
            const isSource = sourceIDs.has(playlist.id);
            const isTarget = playlist.id === targetPlaylistID;
            const isSelected = mode === "target" ? isTarget : isSource;
            // Only owners and collaborators can change a playlist, so a followed one cannot be the target.
            const blockedReason =
              mode === "target" && isSource
                ? "Already a source playlist"
                : mode === "target" && !playlist.isOwnOrCollaborative
                  ? "You only follow this playlist, so it cannot be the target"
                  : mode === "sources" && isTarget
                    ? "This is the target playlist"
                    : null;
            const details = [
              playlist.ownerDisplayName,
              playlist.trackCount === null ? null : `${playlist.trackCount} tracks`,
              playlist.isOwnOrCollaborative ? null : "followed"
            ]
              .filter((detail) => detail !== null)
              .join(" · ");
            const rowClasses = ["picker-row"];
            if (isSelected) {
              rowClasses.push("picker-row--selected");
            }
            if (mode === "sources" && !playlist.isOwnOrCollaborative) {
              rowClasses.push("picker-row--warning");
            }

            return (
              <li key={playlist.id}>
                <button
                  className={rowClasses.join(" ")}
                  disabled={blockedReason !== null}
                  aria-pressed={mode === "sources" ? isSelected : undefined}
                  onClick={() => (mode === "target" ? onPickTarget(playlist) : onToggleSource(playlist))}
                >
                  <span className="picker-row__text">
                    <span className="picker-row__name">{playlist.name}</span>
                    <span className="picker-row__meta">
                      {blockedReason ?? details}
                    </span>
                  </span>
                  {isSelected ? (
                    <span className="picker-row__check">
                      <CheckIcon />
                      <span className="visually-hidden">Selected</span>
                    </span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Modal>
  );
}
