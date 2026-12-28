import React from "react";
import { Dialog } from "@excalidraw/excalidraw/components/Dialog";
import { t } from "@excalidraw/excalidraw/i18n";
import "./CloudDialogs.scss";

interface CloudSaveLocalPromptDialogProps {
  busy?: boolean;
  onSkip: () => void;
  onSaveLocal: () => void;
}

export const CloudSaveLocalPromptDialog: React.FC<
  CloudSaveLocalPromptDialogProps
> = ({ busy, onSkip, onSaveLocal }) => {
  return (
    <Dialog
      size="small"
      title={t("cloud.saveLocal.title")}
      onCloseRequest={onSkip}
      className="cloud-save-local-dialog"
    >
      <div className="cloud-dialog__body">
        <p style={{ margin: 0, fontSize: "0.875rem", lineHeight: 1.5 }}>
          {t("cloud.saveLocal.description")}
        </p>
        <div className="cloud-dialog__actions">
          <button
            type="button"
            className="cloud-btn"
            disabled={busy}
            onClick={onSkip}
            data-testid="cloud-save-local-skip"
          >
            {t("cloud.saveLocal.skip")}
          </button>
          <button
            type="button"
            className="cloud-btn cloud-btn--primary"
            disabled={busy}
            onClick={onSaveLocal}
            data-testid="cloud-save-local-confirm"
          >
            {t("cloud.saveLocal.confirm")}
          </button>
        </div>
      </div>
    </Dialog>
  );
};
