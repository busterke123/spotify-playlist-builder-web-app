import { useState } from "react";
import type { ReactElement } from "react";
import { localDateString, refreshTokenExpiry, refreshTokenLifetimeMonths } from "../lib/spotifyAuth";
import { Modal } from "./Modal";

interface AutomationTokenModalProps {
  token: string;
  onClose: () => void;
  onError: (message: string) => void;
}

/** Shows a freshly created automation refresh token once, for copying into the config repo. */
export function AutomationTokenModal({ token, onClose, onError }: AutomationTokenModalProps): ReactElement {
  const [copied, setCopied] = useState(false);
  const [createdOn] = useState(() => localDateString());
  const expiresOn = refreshTokenExpiry(createdOn)?.expiresOn;

  const copy = async () => {
    try {
      await window.navigator.clipboard.writeText(token);
      setCopied(true);
    } catch {
      onError("Could not copy. Select the token and copy it manually.");
    }
  };

  // No backdrop or Escape dismissal: the token is shown only once.
  return (
    <Modal
      title="Automation token"
      className="account-modal"
      footer={
        <>
          <button className="button button--secondary" onClick={() => void copy()}>
            {copied ? "Copied" : "Copy token"}
          </button>
          <button className="button button--primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <p className="inline-note">
        Copy this Spotify refresh token into the <code>SPOTIFY_REFRESH_TOKEN</code> secret of your private
        config repo (Settings → Secrets and variables → Actions). It is shown only now and is not saved in
        this browser. Treat it like a password.
      </p>
      <textarea
        className="token-output"
        readOnly
        rows={4}
        aria-label="Automation refresh token"
        value={token}
        onFocus={(event) => event.target.select()}
      />
      <p className="inline-note">
        Spotify stops accepting this token {refreshTokenLifetimeMonths} months after it was created
        {expiresOn ? `, around ${expiresOn}` : ""}. Also set the Actions variable{" "}
        <code>AUTOMATION_TOKEN_CREATED</code> to <code>{createdOn}</code>, so the scheduled rebuild warns you two
        weeks before.
      </p>
    </Modal>
  );
}
