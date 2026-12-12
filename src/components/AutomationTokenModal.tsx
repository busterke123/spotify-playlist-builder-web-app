import { useState } from "react";
import type { ReactElement } from "react";

interface AutomationTokenModalProps {
  token: string;
  onClose: () => void;
  onError: (message: string) => void;
}

/** Shows a freshly created automation refresh token once, for copying into the config repo. */
export function AutomationTokenModal({ token, onClose, onError }: AutomationTokenModalProps): ReactElement {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await window.navigator.clipboard.writeText(token);
      setCopied(true);
    } catch {
      onError("Could not copy. Select the token and copy it manually.");
    }
  };

  return (
    <div className="modal-backdrop">
      <section className="modal account-modal" onClick={(event) => event.stopPropagation()}>
        <div className="panel__header">
          <h2>Automation token</h2>
          <button className="button button--ghost" onClick={onClose}>
            Done
          </button>
        </div>
        <p className="inline-note">
          Copy this Spotify refresh token into the <code>SPOTIFY_REFRESH_TOKEN</code> secret of your private
          config repo (Settings → Secrets and variables → Actions). It is shown only now and is not saved in
          this browser. Treat it like a password.
        </p>
        <textarea
          className="token-output"
          readOnly
          rows={4}
          value={token}
          onFocus={(event) => event.target.select()}
        />
        <div className="card-actions">
          <button className="button button--secondary" onClick={() => void copy()}>
            {copied ? "Copied" : "Copy token"}
          </button>
        </div>
      </section>
    </div>
  );
}
