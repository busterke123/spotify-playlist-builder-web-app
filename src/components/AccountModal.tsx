import { useRef } from "react";
import type { ChangeEvent, ReactElement } from "react";
import type { SpotifySession } from "../lib/types";
import { formatDateTime } from "../lib/utils";
import type { GitHubSync } from "../useGitHubSync";
import { GitHubSyncPanel } from "./GitHubSyncPanel";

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

/** Spotify account, backup, GitHub sync and automation settings. */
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

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <section className="modal account-modal" onClick={(event) => event.stopPropagation()}>
        <div className="panel__header">
          <h2>Spotify account</h2>
          <button className="button button--ghost" onClick={onClose}>
            Close
          </button>
        </div>
        <div className="account-modal__grid">
          <section className="subpanel">
            <div className="panel__header">
              <h3>Spotify</h3>
            </div>
            <dl className="account-grid">
              <div>
                <dt>Connected</dt>
                <dd>Yes</dd>
              </div>
              <div>
                <dt>Expires</dt>
                <dd>{formatDateTime(session.expiryDate)}</dd>
              </div>
              <div>
                <dt>Scopes</dt>
                <dd>{session.scopeString || "playlist-read/private + modify"}</dd>
              </div>
            </dl>
            <div className="card-actions">
              <button className="button button--secondary" onClick={onReconnectSpotify}>
                Reconnect Spotify
              </button>
              <button className="button button--ghost" onClick={onSignOut}>
                Sign out
              </button>
            </div>
          </section>
          <section className="subpanel backup-panel">
            <div className="panel__header">
              <h3>Backup</h3>
            </div>
            <p className="inline-note">
              Save a JSON backup to Files and import it later if Safari clears this browser&apos;s data.
            </p>
            <div className="card-actions">
              <button className="button button--secondary" onClick={onExportBackup}>
                Export backup
              </button>
              <button
                className="button button--ghost"
                onClick={() => backupImportInputRef.current?.click()}
              >
                Import backup
              </button>
            </div>
            <input
              ref={backupImportInputRef}
              type="file"
              accept="application/json,.json"
              className="visually-hidden"
              onChange={(event) => void onImportBackup(event)}
            />
          </section>
          <GitHubSyncPanel sync={gitHubSync} localConfigurationCount={localConfigurationCount} onError={onError} />
          <section className="subpanel automation-panel">
            <div className="panel__header">
              <h3>Scheduled automation</h3>
            </div>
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
          </section>
        </div>
      </section>
    </div>
  );
}
