import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { defaultConfigPath, parseRepoReference } from "../lib/configSync";
import { formatDateTime } from "../lib/utils";
import type { GitHubSync, GitHubSyncStatus } from "../useGitHubSync";

function renderSyncStatus(status: GitHubSyncStatus): string {
  switch (status.type) {
    case "off":
      return "Off";
    case "syncing":
      return "Syncing…";
    case "synced":
      return `Synced ${formatDateTime(status.at)}`;
    case "unsaved":
      return "Not saved: this device has changes that are not on GitHub. Save to GitHub to keep them, or Load from GitHub to discard them.";
    case "error":
      return status.message;
  }
}

/** A few words for the settings section header. */
export function shortSyncStatus(status: GitHubSyncStatus): string {
  switch (status.type) {
    case "off":
      return "Off";
    case "syncing":
      return "Syncing…";
    case "synced":
      return "Synced";
    case "unsaved":
      return "Not saved";
    case "error":
      return "Error";
  }
}

type ConnectTarget = Parameters<GitHubSync["connect"]>[0];

interface GitHubSyncPanelProps {
  sync: GitHubSync;
  localConfigurationCount: number;
  onError: (message: string | null) => void;
  /** Told when the "which copy to keep" choice opens or closes; the connection is not saved until it is made. */
  onPendingChoiceChange?: (isPending: boolean) => void;
}

/** Connection form, status and manual save/load for the GitHub config repo (settings section body). */
export function GitHubSyncPanel({
  sync,
  localConfigurationCount,
  onError,
  onPendingChoiceChange
}: GitHubSyncPanelProps): ReactElement {
  const [form, setForm] = useState({ repo: "", path: defaultConfigPath, token: "" });
  const [isConnecting, setIsConnecting] = useState(false);
  /** Set when GitHub already has configurations: the user picks which copy to keep. */
  const [pendingChoice, setPendingChoice] = useState<{ target: ConnectTarget; remoteCount: number } | null>(null);
  const isChoicePending = pendingChoice !== null;

  useEffect(() => {
    onPendingChoiceChange?.(isChoicePending);
  }, [isChoicePending, onPendingChoiceChange]);

  const finishConnect = async (target: ConnectTarget, keep: "github" | "this-device") => {
    setIsConnecting(true);
    try {
      await sync.connect(target, keep);
      setPendingChoice(null);
      setForm({ repo: "", path: defaultConfigPath, token: "" });
    } catch (error) {
      onError(error instanceof Error ? error.message : "Could not connect GitHub sync.");
    } finally {
      setIsConnecting(false);
    }
  };

  const connect = async () => {
    const repo = parseRepoReference(form.repo);
    if (!repo) {
      onError("Enter the config repo as owner/repo.");
      return;
    }
    if (!form.token.trim()) {
      onError("Paste a GitHub token with access to the config repo.");
      return;
    }

    const target: ConnectTarget = {
      ...repo,
      path: form.path.trim() || defaultConfigPath,
      token: form.token.trim(),
      autoSync: true
    };
    onError(null);
    setIsConnecting(true);
    let remoteCount: number | null;
    try {
      remoteCount = await sync.inspect(target);
    } catch (error) {
      onError(error instanceof Error ? error.message : "Could not connect GitHub sync.");
      setIsConnecting(false);
      return;
    }
    setIsConnecting(false);
    // An empty GitHub copy is never offered as a replacement for this device's data.
    if (remoteCount !== null && remoteCount > 0) {
      setPendingChoice({ target, remoteCount });
      return;
    }
    await finishConnect(target, "this-device");
  };

  const plural = (count: number) => (count === 1 ? "" : "s");

  if (pendingChoice) {
    return (
      <div className="sync-choice" role="group" aria-labelledby="sync-choice-title">
        <p id="sync-choice-title">
          <strong>
            GitHub already has {pendingChoice.remoteCount} configuration{plural(pendingChoice.remoteCount)}.
          </strong>{" "}
          This device has {localConfigurationCount}. Which copy do you want to keep?
        </p>
        <div className="sync-choice__actions">
          <button
            className="button button--secondary button--block"
            disabled={isConnecting}
            onClick={() => void finishConnect(pendingChoice.target, "github")}
          >
            Use GitHub&apos;s copy on this device
          </button>
          <button
            className="button button--ghost button--block"
            disabled={isConnecting}
            onClick={() => void finishConnect(pendingChoice.target, "this-device")}
          >
            Replace GitHub&apos;s copy with this device&apos;s
          </button>
          <button className="button button--ghost button--block" disabled={isConnecting} onClick={() => setPendingChoice(null)}>
            Cancel
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="sync-panel">
      {sync.settings ? (
        <>
          <dl className="account-grid">
            <div>
              <dt>Repo</dt>
              <dd>
                {sync.settings.owner}/{sync.settings.repo}
              </dd>
            </div>
            <div>
              <dt>File</dt>
              <dd>{sync.settings.path}</dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd className={sync.status.type === "error" ? "sync-status--error" : undefined}>
                {renderSyncStatus(sync.status)}
              </dd>
            </div>
          </dl>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={sync.settings.autoSync}
              onChange={(event) => sync.setAutoSync(event.target.checked)}
            />
            Save changes to GitHub automatically
          </label>
          <div className="card-actions">
            <button
              className="button button--secondary"
              disabled={sync.status.type === "syncing"}
              onClick={() => void sync.syncNow()}
            >
              Save to GitHub
            </button>
            <button
              className="button button--ghost"
              disabled={sync.status.type === "syncing"}
              onClick={() => void sync.reloadFromGitHub()}
            >
              Load from GitHub
            </button>
            <button className="button button--ghost" onClick={sync.disconnect}>
              Disconnect
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="inline-note">
            Keep configurations in a JSON file in a private GitHub repo. The scheduled rebuild reads them
            from there, and other devices can load them. Use a fine-grained token limited to that one
            repo with Contents read and write.
          </p>
          <div className="sync-form">
            <div className="field">
              <label htmlFor="sync-repo">Config repo</label>
              <input
                id="sync-repo"
                value={form.repo}
                placeholder="owner/playlist-builder-config"
                autoComplete="off"
                onChange={(event) => setForm({ ...form, repo: event.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="sync-path">File path</label>
              <input
                id="sync-path"
                value={form.path}
                autoComplete="off"
                onChange={(event) => setForm({ ...form, path: event.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="sync-token">GitHub token</label>
              <input
                id="sync-token"
                type="password"
                value={form.token}
                placeholder="github_pat_…"
                autoComplete="off"
                onChange={(event) => setForm({ ...form, token: event.target.value })}
              />
            </div>
          </div>
          <div className="card-actions">
            <button
              className="button button--secondary"
              disabled={isConnecting}
              onClick={() => void connect()}
            >
              {isConnecting ? "Connecting…" : "Connect GitHub sync"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
