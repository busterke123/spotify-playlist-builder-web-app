import { useEffect, useMemo, useState } from "react";
import type { ChangeEvent, ReactElement } from "react";
import { AccountModal } from "./components/AccountModal";
import { ArchivedPanel } from "./components/ArchivedPanel";
import { AutomationTokenModal } from "./components/AutomationTokenModal";
import { ConfigurationEditor } from "./components/ConfigurationEditor";
import { ConfigurationsPanel } from "./components/ConfigurationsPanel";
import { RebuildHistoryModal } from "./components/RebuildHistoryModal";
import { RebuildPreviewModal } from "./components/RebuildPreviewModal";
import { useRebuild } from "./hooks/useRebuild";
import { useSpotifySession } from "./hooks/useSpotifySession";
import { createPlaylist, fetchCurrentUserPlaylists } from "./lib/spotifyApi";
import { beginSpotifyLogin, getRedirectURI, getSpotifyClientID } from "./lib/spotifyAuth";
import {
  createSnapshotBackup,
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

export function App(): ReactElement {
  const [snapshot, setSnapshot] = useState<ConfigurationStoreSnapshot>(() => loadSnapshot());
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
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

  return (
    <div className="app-shell">
      <header className="hero">
        <div className="hero-inner">
          <div className="hero-kicker">Browser playlist console</div>
          <div className="hero__title-row">
            <h1>Spotify Playlist Builder</h1>
            {session ? (
              <button
                className="button button--ghost icon-button hero__icon-button"
                onClick={() => setShowsAccountPanel(true)}
                aria-label="Open Spotify account"
                title="Spotify account"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M19.14 12.94c.04-.31.06-.62.06-.94s-.02-.63-.06-.94l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.6-.22l-2.39.96a7.27 7.27 0 0 0-1.63-.94l-.36-2.54A.5.5 0 0 0 13.89 2h-3.78a.5.5 0 0 0-.49.42l-.36 2.54c-.58.23-1.13.54-1.63.94l-2.39-.96a.5.5 0 0 0-.6.22L2.72 8.48a.5.5 0 0 0 .12.64l2.03 1.58c-.04.31-.06.62-.06.94s.02.63.06.94l-2.03 1.58a.5.5 0 0 0-.12.64l1.92 3.32a.5.5 0 0 0 .6.22l2.39-.96c.5.4 1.05.71 1.63.94l.36 2.54a.5.5 0 0 0 .49.42h3.78a.5.5 0 0 0 .49-.42l.36-2.54c.58-.23 1.13-.54 1.63-.94l2.39.96a.5.5 0 0 0 .6-.22l1.92-3.32a.5.5 0 0 0-.12-.64l-2.03-1.58ZM12 15.5A3.5 3.5 0 1 1 12 8.5a3.5 3.5 0 0 1 0 7Z" />
                </svg>
              </button>
            ) : null}
          </div>
          <p className="hero__text">Rebuild Spotify targets from saved browser configurations.</p>
        </div>
        <div className="status-console" aria-label="Runtime status">
          <div className="status-cell">
            <span>Spotify</span>
            <strong>{isResolvingSession ? "Checking" : session ? "Connected" : "Needs auth"}</strong>
          </div>
          <div className="status-cell">
            <span>Configs</span>
            <strong>{activeConfigurations.length} active</strong>
          </div>
          <div className="status-cell">
            <span>Archive</span>
            <strong>{archivedConfigurations.length} stored</strong>
          </div>
        </div>
        {!session ? (
          <div className="hero-auth">
            <button className="button button--primary" onClick={() => void handleConnectSpotify()} disabled={isWorking}>
              Connect Spotify
            </button>
          </div>
        ) : null}
      </header>

      {errorMessage ? (
        <div className="notice notice--error">
          <span>{errorMessage}</span>
          <button className="notice__dismiss" onClick={() => setErrorMessage(null)}>
            Dismiss
          </button>
        </div>
      ) : null}

      {isResolvingSession ? (
        <section className="empty-state">
          <h2>Restoring Spotify session…</h2>
        </section>
      ) : !session ? (
        <section className="empty-state">
          <h2>Spotify login required</h2>
          <p>
            Set <code>VITE_SPOTIFY_CLIENT_ID</code>, register <code>{getRedirectURI()}</code> in the
            Spotify app dashboard, then connect.
          </p>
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
          entries={snapshot.rebuildHistoryByConfigurationID[historyConfigurationID] ?? []}
          onClose={() => setHistoryConfigurationID(null)}
        />
      ) : null}
    </div>
  );
}
