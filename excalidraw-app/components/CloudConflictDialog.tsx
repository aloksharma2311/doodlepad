import React from "react";
import { Dialog } from "@excalidraw/excalidraw/components/Dialog";
import { t } from "@excalidraw/excalidraw/i18n";
import "./CloudDialogs.scss";

interface CloudConflictDialogProps {
  busy?: boolean;
  onClose: () => void;
  onLoadLatest: () => void;
  onSaveAsCopy: () => void;
}

export const CloudConflictDialog: React.FC<CloudConflictDialogProps> = ({
  busy,
  onClose,
  onLoadLatest,
  onSaveAsCopy,
}) => {
  return (
    <Dialog
      size="small"
      title={t("cloud.conflict.title")}
      onCloseRequest={onClose}
      closeOnClickOutside={false}
      className="cloud-conflict-dialog"
    >
      <div className="cloud-dialog__body">
        <p style={{ margin: 0, fontSize: "0.875rem", lineHeight: 1.5 }}>
          {t("cloud.conflict.description")}
        </p>
        <div className="cloud-dialog__actions">
          <button
            type="button"
            className="cloud-btn"
            disabled={busy}
            onClick={onLoadLatest}
            data-testid="cloud-conflict-load-latest"
          >
            {t("cloud.conflict.loadLatest")}
          </button>
          <button
            type="button"
            className="cloud-btn cloud-btn--primary"
            disabled={busy}
            onClick={onSaveAsCopy}
            data-testid="cloud-conflict-save-copy"
          >
            {t("cloud.conflict.saveAsCopy")}
          </button>
        </div>
      </div>
    </Dialog>
  );
};
