import React, { useEffect, useRef, useState } from "react";
import { t } from "@excalidraw/excalidraw/i18n";
import type { CloudProfile, SaveStatus } from "../cloud/types";
import "./CloudDialogs.scss";

interface CloudHeaderControlsProps {
  isSignedIn: boolean;
  profile: CloudProfile | null;
  activeBoardId: string | null;
  saveStatus: SaveStatus;
  onOpenSignIn: () => void;
  onOpenBoards: () => void;
  onSignOut: () => void;
  onOpenConflict: () => void;
  onRetrySave?: () => void;
}

const getStatusLabel = (status: SaveStatus): string => {
  switch (status) {
    case "saving":
      return t("cloud.status.saving");
    case "offline":
      return t("cloud.status.offline");
    case "conflict":
      return t("cloud.status.conflict");
    case "error":
      return t("cloud.status.error");
    case "session-expired":
      return t("cloud.status.sessionExpired");
    case "saved":
    default:
      return t("cloud.status.saved");
  }
};

export const CloudHeaderControls: React.FC<CloudHeaderControlsProps> = ({
  isSignedIn,
  profile,
  activeBoardId,
  saveStatus,
  onOpenSignIn,
  onOpenBoards,
  onSignOut,
  onOpenConflict,
  onRetrySave,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }
    const onPointerDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  if (!isSignedIn) {
    return (
      <div className="cloud-header-controls">
        <button
          type="button"
          className="cloud-signin-button"
          onClick={onOpenSignIn}
          data-testid="cloud-signin-button"
        >
          {t("cloud.signIn")}
        </button>
      </div>
    );
  }

  const displayName = profile?.display_name?.trim() || t("cloud.account");
  const initial = displayName.charAt(0).toUpperCase();

  return (
    <div className="cloud-header-controls" ref={containerRef}>
      {activeBoardId &&
        saveStatus !== "idle" &&
        (saveStatus === "conflict" ? (
          <button
            type="button"
            className="cloud-save-status cloud-save-status--conflict"
            onClick={onOpenConflict}
            data-testid="cloud-save-status"
          >
            {getStatusLabel(saveStatus)}
          </button>
        ) : saveStatus === "error" ? (
          <button
            type="button"
            className="cloud-save-status cloud-save-status--error"
            onClick={onRetrySave}
            data-testid="cloud-save-status"
          >
            {getStatusLabel(saveStatus)}
          </button>
        ) : saveStatus === "session-expired" ? (
          <button
            type="button"
            className="cloud-save-status cloud-save-status--error"
            onClick={onOpenSignIn}
            data-testid="cloud-save-status"
          >
            {getStatusLabel(saveStatus)}
          </button>
        ) : (
          <span
            className={`cloud-save-status cloud-save-status--${saveStatus}`}
            role="status"
            aria-live="polite"
            data-testid="cloud-save-status"
          >
            {getStatusLabel(saveStatus)}
          </span>
        ))}

      <button
        type="button"
        className="cloud-avatar-trigger"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-label={t("cloud.accountMenu")}
        onClick={() => setMenuOpen((prev) => !prev)}
        data-testid="cloud-avatar-button"
      >
        {profile?.avatar_url ? (
          <img src={profile.avatar_url} alt={displayName} />
        ) : (
          <span aria-hidden="true">{initial}</span>
        )}
      </button>

      {menuOpen && (
        <div
          className="cloud-avatar-menu"
          role="menu"
          aria-label={t("cloud.accountMenu")}
        >
          <div className="cloud-avatar-menu__name">{displayName}</div>
          <button
            type="button"
            role="menuitem"
            className="cloud-avatar-menu__item"
            onClick={() => {
              setMenuOpen(false);
              onOpenBoards();
            }}
            data-testid="cloud-my-boards-menuitem"
          >
            {t("cloud.myBoards")}
          </button>
          <button
            type="button"
            role="menuitem"
            className="cloud-avatar-menu__item"
            onClick={() => {
              setMenuOpen(false);
              onSignOut();
            }}
            data-testid="cloud-signout-menuitem"
          >
            {t("cloud.signOut")}
          </button>
        </div>
      )}
    </div>
  );
};
