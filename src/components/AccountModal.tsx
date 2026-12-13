import { useRef, useState } from "react";
import type { ChangeEvent, ReactElement, ReactNode } from "react";
import type { SpotifySession } from "../lib/types";
import type { GitHubSync } from "../useGitHubSync";
import { GitHubSyncPanel, shortSyncStatus } from "./GitHubSyncPanel";
import { Modal } from "./Modal";

/** Plain-language summary of the granted Spotify scopes. */
function describeAccess(scopeString: string): string {
  const scopes = new Set(scopeString.split(/\s+/).filter(Boolean));
  const canRead = scopes.has("playlist-read-private");
  const canEdit = scopes.has("playlist-modify-private") || scopes.has("playlist-modify-public");
  if (canRead && canEdit) {
    return "Read and edit your playlists";
  }
  if (canEdit) {
    return "Edit your playlists";
  }
  if (canRead) {
    return "Read your playlists";
  }
  return "Playlist access";
}

interface SettingsSectionProps {
  title: string;
  state?: string;
  isInitiallyOpen?: boolean;
  isAlert?: boolean;
  children: ReactNode;
}

function SettingsSection({ title, state, isInitiallyOpen = false, isAlert = false, children }: SettingsSectionProps): ReactElement {
  return (
    <details className="settings-section" open={isInitiallyOpen}>
      <summary>
        <span className="settings-section__title">{title}</span>
        {state ? (
          <span className={isAlert ? "settings-section__state settings-section__state--alert" : "settings-section__state"}>
            {state}
          </span>
        ) : null}
      </summary>
      <div className="settings-section__body">{children}</div>
    </details>
  );
}

interface AccountModalProps {
  session: SpotifySession;
  gitHubSync: GitHubSync;
  localConfigurationCount: number;
  onClose: () => void;
  onReconnectSpotify: () => void;
  onSignOut: () => void;
  onExportBackup: () => void;
  onImportBackup: (event: ChangeEvent<HTMLInputElement>) => Promise<void>;
  onCreateAutomationToken: () => void;
  onError: (message: string | null) => void;
}

/** Settings: Spotify account, backup, GitHub sync and scheduled automation. */
export function AccountModal({
  session,
  gitHubSync,
  localConfigurationCount,
  onClose,
  onReconnectSpotify,
  onSignOut,
  onExportBackup,
  onImportBackup,
  onCreateAutomationToken,
  onError
}: AccountModalProps): ReactElement {
  const backupImportInputRef = useRef<HTMLInputElement | null>(null);
  const syncNeedsAttention = gitHubSync.status.type === "error" || gitHubSync.status.type === "unsaved";
  const [isSyncChoicePending, setIsSyncChoicePending] = useState(false);

  /** Closing mid-connect would drop the connection, which is only saved once a copy is chosen. */
  const requestClose = () => {
    if (
      !isSyncChoicePending ||
      window.confirm("GitHub sync is not connected yet: choose which copy to keep first. Close anyway?")
    ) {
      onClose();
    }
  };

  return (
    <Modal
      title="Settings"
      className="account-modal"
      onDismiss={requestClose}
      headerAction={
        <button className="button button--ghost" onClick={requestClose}>
          Close
        </button>
      }
    >
      <SettingsSection title="Spotify" state="Connected" isInitiallyOpen>
        <p className="inline-note">
          Access: {describeAccess(session.scopeString)}. The connection renews itself while you use the app.
        </p>
        <div className="card-actions">
          <button className="button button--secondary" onClick={onReconnectSpotify}>
            Reconnect Spotify
          </button>
          <button className="button button--ghost" onClick={onSignOut}>
            Sign out
          </button>
        </div>
      </SettingsSection>

      <SettingsSection title="Backup">
        <p className="inline-note">
          Save a JSON backup to Files and import it later if Safari clears this browser&apos;s data.
        </p>
        <div className="card-actions">
          <button className="button button--secondary" onClick={onExportBackup}>
            Export backup
          </button>
          <button className="button button--ghost" onClick={() => backupImportInputRef.current?.click()}>
            Import backup
          </button>
        </div>
        <input
          ref={backupImportInputRef}
          type="file"
          accept="application/json,.json"
          className="visually-hidden"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event) => void onImportBackup(event)}
        />
      </SettingsSection>

      <SettingsSection
        title="GitHub sync"
        state={shortSyncStatus(gitHubSync.status)}
        isInitiallyOpen={syncNeedsAttention}
        isAlert={syncNeedsAttention}
      >
        <GitHubSyncPanel
          sync={gitHubSync}
          localConfigurationCount={localConfigurationCount}
          onError={onError}
          onPendingChoiceChange={setIsSyncChoicePending}
        />
      </SettingsSection>

      <SettingsSection title="Scheduled automation">
        <p className="inline-note">
          Create a separate Spotify token for the scheduled rebuild in your config repo. It is shown once and never
          stored in this browser, so it does not interfere with this session. Spotify stops accepting it 6 months
          after you create it, so create a new one before then.
        </p>
        <div className="card-actions">
          <button className="button button--secondary" onClick={onCreateAutomationToken}>
            Create automation token
          </button>
        </div>
      </SettingsSection>
    </Modal>
  );
}
