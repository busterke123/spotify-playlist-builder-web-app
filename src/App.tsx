import { useEffect, useMemo, useState } from "react";
import type { ChangeEvent, ReactElement } from "react";
import { AccountModal } from "./components/AccountModal";
import { ArchivedPanel } from "./components/ArchivedPanel";
import { AutomationTokenModal } from "./components/AutomationTokenModal";
import { ConfigurationEditor } from "./components/ConfigurationEditor";
import { ConfigurationsPanel } from "./components/ConfigurationsPanel";
import { SettingsIcon } from "./components/icons";
import { RebuildHistoryModal } from "./components/RebuildHistoryModal";
import { RebuildPreviewModal } from "./components/RebuildPreviewModal";
import { useRebuild } from "./hooks/useRebuild";
import { useSpotifySession } from "./hooks/useSpotifySession";
import { createPlaylist, fetchCurrentUserPlaylists } from "./lib/spotifyApi";
import { beginSpotifyLogin, getRedirectURI, getSpotifyClientID, hasSpotifyClientID } from "./lib/spotifyAuth";
import {
  createSnapshotBackup,
  deleteConfiguration,
  loadSnapshot,
  parseSnapshotBackup,
  persistSnapshot,
  saveConfiguration,
  setArchiveState
} from "./lib/storage";
import type {
  ConfigurationStoreSnapshot,
  PlaylistConfigurationDraft,
  PlaylistSummary
} from "./lib/types";
import { useGitHubSync } from "./useGitHubSync";

/** Which configuration the editor is open for: "new", an existing one, or closed. */
type EditorTarget = { kind: "new" } | { kind: "edit"; configuration: PlaylistConfigurationDraft } | null;

function byArchiveState(
  configurations: PlaylistConfigurationDraft[],
  isArchived: boolean
): PlaylistConfigurationDraft[] {
  return configurations.filter((configuration) => configuration.isArchived === isArchived);
}

const unreadableSnapshotMessage =
  "Saved configurations on this device could not be read, so the app started empty. A copy of the unreadable data is kept in this browser. Import a backup or load from GitHub to restore.";

export function App(): ReactElement {
  const [initialLoad] = useState(() => loadSnapshot());
  const [snapshot, setSnapshot] = useState<ConfigurationStoreSnapshot>(initialLoad.snapshot);
  const [errorMessage, setErrorMessage] = useState<string | null>(() =>
    initialLoad.wasUnreadable ? unreadableSnapshotMessage : null
  );
  const [isWorking, setIsWorking] = useState(false);
  const [playlistCache, setPlaylistCache] = useState<PlaylistSummary[]>([]);
  const [editorTarget, setEditorTarget] = useState<EditorTarget>(null);
  const [historyConfigurationID, setHistoryConfigurationID] = useState<string | null>(null);
  const [showsAccountPanel, setShowsAccountPanel] = useState(false);

  const { session, isResolvingSession, updateSession, signOut, automationToken, clearAutomationToken } =
    useSpotifySession(setErrorMessage);
  const gitHubSync = useGitHubSync(snapshot, setSnapshot);
  const rebuild = useRebuild({ session, updateSession, setSnapshot, onError: setErrorMessage });

  useEffect(() => {
    persistSnapshot(snapshot);
  }, [snapshot]);

  const activeConfigurations = useMemo(
    () => byArchiveState(snapshot.configurations, false),
    [snapshot.configurations]
  );
  const archivedConfigurations = useMemo(
    () => byArchiveState(snapshot.configurations, true),
    [snapshot.configurations]
  );

  const loadPlaylists = async (): Promise<PlaylistSummary[]> => {
    if (!session) {
      throw new Error("Connect Spotify first.");
    }

    const response = await fetchCurrentUserPlaylists(session);
    updateSession(response.session);
    setPlaylistCache(response.playlists);
    return response.playlists;
  };

  const createTargetPlaylist = async (name: string): Promise<PlaylistSummary> => {
    if (!session) {
      throw new Error("Connect Spotify first.");
    }

    const response = await createPlaylist(session, name);
    updateSession(response.session);
    setPlaylistCache((currentPlaylists) => {
      const nextPlaylists = [response.playlist, ...currentPlaylists.filter((playlist) => playlist.id !== response.playlist.id)];
      return nextPlaylists.sort((lhs, rhs) => lhs.name.localeCompare(rhs.name));
    });
    return response.playlist;
  };

  const handleConnectSpotify = async () => {
    setErrorMessage(null);
    setIsWorking(true);
    try {
      getSpotifyClientID();
      await beginSpotifyLogin();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Could not start Spotify login.");
      setIsWorking(false);
    }
  };

  const handleSignOut = () => {
    signOut();
    setPlaylistCache([]);
    setShowsAccountPanel(false);
  };

  const handleCreateAutomationToken = async () => {
    setErrorMessage(null);
    try {
      await beginSpotifyLogin("automation");
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Could not start Spotify login.");
    }
  };

  const handleExportBackup = () => {
    try {
      const backup = createSnapshotBackup(snapshot);
      const blob = new Blob([backup], { type: "application/json" });
      const objectURL = window.URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      const datePart = new Date().toISOString().slice(0, 10);

      anchor.href = objectURL;
      anchor.download = `spotify-playlist-builder-backup-${datePart}.json`;
      anchor.click();
      window.URL.revokeObjectURL(objectURL);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Could not export backup.");
    }
  };

  const handleImportBackup = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";

    if (!file) {
      return;
    }

    try {
      const importedSnapshot = parseSnapshotBackup(await file.text());
      const nextConfigurationCount = importedSnapshot.configurations.length;
      const shouldReplace = window.confirm(
        `Replace this device's saved data with ${nextConfigurationCount} imported configuration${nextConfigurationCount === 1 ? "" : "s"}?`
      );

      if (!shouldReplace) {
        return;
      }

      gitHubSync.replaceOnNextSave();
      setSnapshot(importedSnapshot);
      setEditorTarget(null);
      setHistoryConfigurationID(null);
      rebuild.reset();
      setShowsAccountPanel(false);
      setErrorMessage(null);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Could not import backup.");
    }
  };

  const saveDraft = (draft: PlaylistConfigurationDraft) => {
    setSnapshot((currentSnapshot) => saveConfiguration(currentSnapshot, draft));
    setEditorTarget(null);
  };

  const archiveConfiguration = (configurationID: string) => {
    setSnapshot((currentSnapshot) => setArchiveState(currentSnapshot, configurationID, true));
    setEditorTarget(null);
  };

  const handleDeleteConfiguration = (configuration: PlaylistConfigurationDraft) => {
    if (!window.confirm(`Delete "${configuration.name}" and its rebuild history? This cannot be undone.`)) {
      return;
    }
    setSnapshot((currentSnapshot) => deleteConfiguration(currentSnapshot, configuration.id));
  };

  const historyConfiguration = historyConfigurationID
    ? snapshot.configurations.find((configuration) => configuration.id === historyConfigurationID)
    : undefined;

  return (
    <div className="app-shell">
      <header className="hero">
        <div className="hero__title-row">
          <div>
            <div className="hero-kicker">Spotify</div>
            <h1>Playlist Builder</h1>
          </div>
          {session ? (
            <button
              className="button button--ghost icon-button hero__icon-button"
              onClick={() => setShowsAccountPanel(true)}
              aria-label="Open settings"
              title="Settings"
            >
              <SettingsIcon />
            </button>
          ) : null}
        </div>
        {session ? (
          <p className="status-line" aria-label="Status">
            <span>Spotify connected</span>
            <span>{activeConfigurations.length} active</span>
            <span>{archivedConfigurations.length} archived</span>
          </p>
        ) : (
          <>
            <p className="hero__text">
              Refill Spotify playlists from your other playlists, at random or by percentage, whenever you like.
            </p>
            {!isResolvingSession ? (
              <div className="hero-auth">
                <button
                  className="button button--primary"
                  onClick={() => void handleConnectSpotify()}
                  disabled={isWorking}
                >
                  Connect Spotify
                </button>
              </div>
            ) : null}
          </>
        )}
      </header>

      {isResolvingSession ? (
        <section className="empty-state">
          <h2>Restoring Spotify session…</h2>
        </section>
      ) : !session ? (
        <section className="empty-state">
          <h2>Connect Spotify to start</h2>
          {hasSpotifyClientID() ? (
            <p>
              The app reads your playlists and replaces the ones you choose as targets. Your configurations stay in
              this browser.
            </p>
          ) : (
            <p>
              Setup needed: set <code>VITE_SPOTIFY_CLIENT_ID</code>, register <code>{getRedirectURI()}</code> in the
              Spotify app dashboard, then connect.
            </p>
          )}
        </section>
      ) : (
        <main className="workspace">
          <ConfigurationsPanel
            configurations={activeConfigurations}
            historyByConfigurationID={snapshot.rebuildHistoryByConfigurationID}
            rebuildStatesByConfigurationID={rebuild.statesByConfigurationID}
            activeConfigurationID={rebuild.activeConfigurationID}
            onNew={() => setEditorTarget({ kind: "new" })}
            onRebuild={(configuration) => void rebuild.preparePreview(configuration)}
            onEdit={(configuration) => setEditorTarget({ kind: "edit", configuration })}
            onShowHistory={setHistoryConfigurationID}
          />

          <ArchivedPanel
            configurations={archivedConfigurations}
            onRestore={(configurationID) =>
              setSnapshot((currentSnapshot) => setArchiveState(currentSnapshot, configurationID, false))
            }
            onDelete={handleDeleteConfiguration}
          />
        </main>
      )}

      {automationToken ? (
        <AutomationTokenModal token={automationToken} onClose={clearAutomationToken} onError={setErrorMessage} />
      ) : null}

      {showsAccountPanel && session ? (
        <AccountModal
          session={session}
          gitHubSync={gitHubSync}
          localConfigurationCount={snapshot.configurations.length}
          onClose={() => setShowsAccountPanel(false)}
          onReconnectSpotify={() => void handleConnectSpotify()}
          onSignOut={handleSignOut}
          onExportBackup={handleExportBackup}
          onImportBackup={handleImportBackup}
          onCreateAutomationToken={() => void handleCreateAutomationToken()}
          onError={setErrorMessage}
        />
      ) : null}

      {editorTarget ? (
        <ConfigurationEditor
          key={editorTarget.kind === "edit" ? editorTarget.configuration.id : "new"}
          configuration={editorTarget.kind === "edit" ? editorTarget.configuration : undefined}
          isExisting={
            editorTarget.kind === "edit" &&
            snapshot.configurations.some((configuration) => configuration.id === editorTarget.configuration.id)
          }
          playlistCache={playlistCache}
          onLoadPlaylists={loadPlaylists}
          onCreatePlaylist={createTargetPlaylist}
          onSave={saveDraft}
          onArchive={archiveConfiguration}
          onClose={() => setEditorTarget(null)}
          onError={setErrorMessage}
        />
      ) : null}

      {rebuild.previewState ? (
        <RebuildPreviewModal
          previewState={rebuild.previewState}
          onClose={rebuild.closePreview}
          onConfirm={() => void rebuild.confirmPreview()}
        />
      ) : null}

      {historyConfigurationID ? (
        <RebuildHistoryModal
          configurationName={historyConfiguration?.name ?? ""}
          entries={snapshot.rebuildHistoryByConfigurationID[historyConfigurationID] ?? []}
          onClose={() => setHistoryConfigurationID(null)}
        />
      ) : null}

      {errorMessage ? (
        <div className="toast" role="alert">
          <span>{errorMessage}</span>
          <button className="toast__dismiss" onClick={() => setErrorMessage(null)}>
            Dismiss
          </button>
        </div>
      ) : null}
    </div>
  );
}
