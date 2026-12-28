import React, { useState } from "react";
import { Dialog } from "@excalidraw/excalidraw/components/Dialog";
import { t } from "@excalidraw/excalidraw/i18n";
import type { OAuthProvider } from "../cloud/types";
import "./CloudDialogs.scss";

interface CloudSignInDialogProps {
  message?: string;
  onClose: () => void;
  onSignIn: (provider: OAuthProvider) => Promise<void>;
}

export const CloudSignInDialog: React.FC<CloudSignInDialogProps> = ({
  message,
  onClose,
  onSignIn,
}) => {
  const [busyProvider, setBusyProvider] = useState<OAuthProvider | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSignIn = async (provider: OAuthProvider) => {
    setBusyProvider(provider);
    setError(null);
    try {
      await onSignIn(provider);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("cloud.signInError"));
      setBusyProvider(null);
    }
  };

  return (
    <Dialog
      size="small"
      title={t("cloud.signInTitle")}
      onCloseRequest={onClose}
      className="cloud-signin-dialog"
    >
      <div className="cloud-dialog__body">
        <p style={{ margin: 0, fontSize: "0.875rem", lineHeight: 1.5 }}>
          {message || t("cloud.signInDescription")}
        </p>
        {error && (
          <div className="cloud-dialog__error" role="alert">
            {error}
          </div>
        )}
        <div className="cloud-provider-list">
          <button
            type="button"
            className="cloud-btn cloud-btn--primary"
            disabled={busyProvider !== null}
            onClick={() => handleSignIn("google")}
            data-testid="cloud-signin-google"
          >
            {busyProvider === "google"
              ? t("cloud.redirecting")
              : t("cloud.continueWithGoogle")}
          </button>
          <button
            type="button"
            className="cloud-btn"
            disabled={busyProvider !== null}
            onClick={() => handleSignIn("github")}
            data-testid="cloud-signin-github"
          >
            {busyProvider === "github"
              ? t("cloud.redirecting")
              : t("cloud.continueWithGithub")}
          </button>
        </div>
      </div>
    </Dialog>
  );
};
