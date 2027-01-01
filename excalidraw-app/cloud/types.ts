export type OAuthProvider = "google" | "github";

export type SaveStatus =
  | "idle"
  | "saved"
  | "saving"
  | "offline"
  | "conflict"
  | "error"
  | "session-expired";

export type WorkspaceRole = "owner" | "editor" | "viewer";

export interface CloudProfile {
  id: string;
  display_name: string | null;
  avatar_url: string | null;
}

export interface CloudWorkspace {
  id: string;
  name: string;
  owner_id: string;
  is_personal: boolean;
}

export interface BoardSummary {
  id: string;
  title: string;
  updated_at: string;
  version: number;
}

export interface CloudScene {
  type: string;
  version: number;
  source?: string;
  elements: readonly Record<string, any>[];
  appState: Record<string, any>;
}

export interface CloudBoard extends BoardSummary {
  workspace_id: string;
  created_by: string;
  scene: CloudScene;
  created_at: string;
}

export interface BoardFileRecord {
  board_id: string;
  file_id: string;
  storage_path: string;
  mime_type: string;
  size_bytes: number;
}

export class BoardConflictError extends Error {
  public readonly boardId: string;
  public readonly expectedVersion: number;

  constructor(boardId: string, expectedVersion: number) {
    super("This board changed somewhere else.");
    this.name = "BoardConflictError";
    this.boardId = boardId;
    this.expectedVersion = expectedVersion;
  }
}

export class SessionExpiredError extends Error {
  constructor(message = "Session expired, sign in again") {
    super(message);
    this.name = "SessionExpiredError";
  }
}

export const isSessionExpiredError = (error: unknown): boolean => {
  if (error instanceof SessionExpiredError) {
    return true;
  }
  if (!error || typeof error !== "object") {
    return false;
  }
  const e = error as { status?: number; code?: string; message?: string };
  if (e.status === 401 || e.code === "PGRST301") {
    return true;
  }
  const msg = typeof e.message === "string" ? e.message : "";
  return /jwt expired|invalid jwt|session expired|auth session missing/i.test(
    msg,
  );
};

export class CloudLimitError extends Error {
  public readonly code:
    | "TITLE_LENGTH"
    | "SCENE_TOO_LARGE"
    | "MAX_BOARDS"
    | "MAX_FILES_PER_BOARD"
    | "FILE_TOO_LARGE"
    | "UNSUPPORTED_FILE_TYPE"
    | "WORKSPACE_STORAGE_FULL";

  constructor(code: CloudLimitError["code"], message: string) {
    super(message);
    this.name = "CloudLimitError";
    this.code = code;
  }
}
