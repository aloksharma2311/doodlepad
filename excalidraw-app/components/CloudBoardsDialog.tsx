import React, { useState } from "react";
import { Dialog } from "@excalidraw/excalidraw/components/Dialog";
import { t } from "@excalidraw/excalidraw/i18n";
import type { BoardSummary } from "../cloud/types";
import "./CloudDialogs.scss";

interface CloudBoardsDialogProps {
  boards: BoardSummary[];
  activeBoardId: string | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onRefresh: () => void;
  onCreateBoard: () => Promise<void>;
  onOpenBoard: (boardId: string) => Promise<void>;
  onRenameBoard: (boardId: string, title: string) => Promise<void>;
  onDeleteBoard: (boardId: string) => Promise<void>;
}

const formatUpdatedAt = (iso: string): string => {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
};

export const CloudBoardsDialog: React.FC<CloudBoardsDialogProps> = ({
  boards,
  activeBoardId,
  loading,
  error,
  onClose,
  onRefresh,
  onCreateBoard,
  onOpenBoard,
  onRenameBoard,
  onDeleteBoard,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const displayError = actionError || error;

  const startRename = (board: BoardSummary) => {
    setConfirmDeleteId(null);
    setEditingId(board.id);
    setEditingTitle(board.title);
    setActionError(null);
  };

  const commitRename = async (boardId: string) => {
    const trimmed = editingTitle.trim();
    if (!trimmed) {
      setActionError(t("cloud.boards.emptyTitleError"));
      return;
    }
    setBusyId(boardId);
    setActionError(null);
    try {
      await onRenameBoard(boardId, trimmed);
      setEditingId(null);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : t("cloud.boards.actionError"),
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (boardId: string) => {
    setBusyId(boardId);
    setActionError(null);
    try {
      await onDeleteBoard(boardId);
      setConfirmDeleteId(null);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : t("cloud.boards.actionError"),
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleCreate = async () => {
    setBusyId("__new__");
    setActionError(null);
    try {
      await onCreateBoard();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : t("cloud.boards.actionError"),
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleOpen = async (boardId: string) => {
    setBusyId(boardId);
    setActionError(null);
    try {
      await onOpenBoard(boardId);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : t("cloud.boards.actionError"),
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Dialog
      size="small"
      title={t("cloud.boards.title")}
      onCloseRequest={onClose}
      className="cloud-boards-dialog"
    >
      <div className="cloud-dialog__body">
        <div className="cloud-dialog__toolbar">
          <span
            style={{ fontSize: "0.8125rem", color: "var(--color-gray-60)" }}
          >
            {t("cloud.boards.workspaceLabel")}
          </span>
          <button
            type="button"
            className="cloud-btn cloud-btn--primary"
            disabled={busyId !== null}
            onClick={handleCreate}
            data-testid="cloud-new-board-button"
          >
            {t("cloud.boards.newBoard")}
          </button>
        </div>

        {displayError && (
          <div className="cloud-dialog__error" role="alert">
            <span>{displayError}</span>{" "}
            {error && !actionError && (
              <button
                type="button"
                className="cloud-btn cloud-btn--sm"
                onClick={onRefresh}
              >
                {t("cloud.boards.retry")}
              </button>
            )}
          </div>
        )}

        {loading ? (
          <div className="cloud-dialog__loading" role="status">
            {t("cloud.boards.loading")}
          </div>
        ) : boards.length === 0 ? (
          <div className="cloud-dialog__empty">{t("cloud.boards.empty")}</div>
        ) : (
          <ul
            className="cloud-boards-list"
            aria-label={t("cloud.boards.title")}
          >
            {boards.map((board) => {
              const isActive = board.id === activeBoardId;
              const isEditing = editingId === board.id;
              const isConfirmingDelete = confirmDeleteId === board.id;
              const isBusy = busyId === board.id;

              return (
                <li
                  key={board.id}
                  className={`cloud-board-row${
                    isActive ? " cloud-board-row--active" : ""
                  }`}
                >
                  <div className="cloud-board-row__main">
                    {isEditing ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void commitRename(board.id);
                        }}
                      >
                        <input
                          type="text"
                          className="cloud-board-row__input"
                          value={editingTitle}
                          maxLength={120}
                          autoFocus
                          aria-label={t("cloud.boards.renameInputLabel")}
                          onChange={(e) => setEditingTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              e.stopPropagation();
                              setEditingId(null);
                            }
                          }}
                        />
                      </form>
                    ) : (
                      <button
                        type="button"
                        className="cloud-board-row__title-btn"
                        onClick={() => handleOpen(board.id)}
                        disabled={isBusy}
                      >
                        {board.title}
                      </button>
                    )}
                    <span className="cloud-board-row__meta">
                      {t("cloud.boards.updatedAt", {
                        date: formatUpdatedAt(board.updated_at),
                      })}
                    </span>
                  </div>

                  <div className="cloud-board-row__actions">
                    {isEditing ? (
                      <>
                        <button
                          type="button"
                          className="cloud-btn cloud-btn--primary cloud-btn--sm"
                          disabled={isBusy}
                          onClick={() => void commitRename(board.id)}
                        >
                          {t("cloud.boards.save")}
                        </button>
                        <button
                          type="button"
                          className="cloud-btn cloud-btn--sm"
                          disabled={isBusy}
                          onClick={() => setEditingId(null)}
                        >
                          {t("cloud.boards.cancel")}
                        </button>
                      </>
                    ) : isConfirmingDelete ? (
                      <>
                        <button
                          type="button"
                          className="cloud-btn cloud-btn--danger cloud-btn--sm"
                          disabled={isBusy}
                          onClick={() => void handleDelete(board.id)}
                        >
                          {t("cloud.boards.confirmDelete")}
                        </button>
                        <button
                          type="button"
                          className="cloud-btn cloud-btn--sm"
                          disabled={isBusy}
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          {t("cloud.boards.cancel")}
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="cloud-btn cloud-btn--sm"
                          disabled={isBusy}
                          onClick={() => startRename(board)}
                        >
                          {t("cloud.boards.rename")}
                        </button>
                        <button
                          type="button"
                          className="cloud-btn cloud-btn--danger cloud-btn--sm"
                          disabled={isBusy}
                          onClick={() => {
                            setEditingId(null);
                            setConfirmDeleteId(board.id);
                          }}
                        >
                          {t("cloud.boards.delete")}
                        </button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Dialog>
  );
};
