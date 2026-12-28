import type { SupabaseClient } from "@supabase/supabase-js";
import type { FileId } from "@excalidraw/excalidraw/element/types";
import type {
  BinaryFileData,
  BinaryFiles,
  DataURL,
} from "@excalidraw/excalidraw/types";
import {
  validateBoardCount,
  validateBoardFiles,
  validateBoardTitle,
} from "./limits";
import {
  blobToDataUrl,
  collectReferencedFileIds,
  dataUrlToBlob,
  estimateBinaryFileSize,
} from "./serialization";
import {
  BoardConflictError,
  type BoardFileRecord,
  type BoardSummary,
  type CloudBoard,
  type CloudScene,
} from "./types";

export const BOARD_FILES_BUCKET = "board-files";

export const getBoardFilePath = (
  workspaceId: string,
  boardId: string,
  fileId: string,
): string => `${workspaceId}/${boardId}/${fileId}`;

export const parseBoardIdFromHash = (hash: string): string | null => {
  const match = hash.match(
    /^#board=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i,
  );
  return match ? match[1] : null;
};

export const setBoardIdInHash = (boardId: string | null): void => {
  if (typeof window === "undefined") {
    return;
  }
  const nextHash = boardId ? `#board=${boardId}` : "";
  if (window.location.hash !== nextHash) {
    window.history.replaceState(
      {},
      document.title,
      window.location.pathname + window.location.search + nextHash,
    );
  }
};

export const listBoards = async (
  client: SupabaseClient,
  workspaceId: string,
): Promise<BoardSummary[]> => {
  const { data, error } = await client
    .from("boards")
    .select("id, title, updated_at, version")
    .eq("workspace_id", workspaceId)
    .order("updated_at", { ascending: false });

  if (error) {
    throw error;
  }
  return (data ?? []) as BoardSummary[];
};

export const createBoard = async (
  client: SupabaseClient,
  params: {
    workspaceId: string;
    userId: string;
    title: string;
    scene?: CloudScene;
  },
): Promise<CloudBoard> => {
  const title = validateBoardTitle(params.title);

  const countRes = await client
    .from("boards")
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", params.workspaceId);
  if (countRes.error) {
    throw countRes.error;
  }
  validateBoardCount(countRes.count ?? 0);

  const initialScene: CloudScene = params.scene ?? {
    type: "excalidraw",
    version: 2,
    elements: [],
    appState: {},
  };

  const { data, error } = await client
    .from("boards")
    .insert({
      workspace_id: params.workspaceId,
      created_by: params.userId,
      title,
      scene: initialScene,
    })
    .select(
      "id, workspace_id, created_by, title, scene, version, created_at, updated_at",
    )
    .single();

  if (error || !data) {
    throw error ?? new Error("Could not create board.");
  }
  return data as CloudBoard;
};

export const loadBoard = async (
  client: SupabaseClient,
  boardId: string,
): Promise<CloudBoard> => {
  const { data, error } = await client
    .from("boards")
    .select(
      "id, workspace_id, created_by, title, scene, version, created_at, updated_at",
    )
    .eq("id", boardId)
    .single();

  if (error || !data) {
    throw error ?? new Error("Could not load board.");
  }
  return data as CloudBoard;
};

/**
 * Conditional update guarded by expectedVersion (optimistic concurrency).
 * Raises BoardConflictError if zero rows were updated. Never overwrites silently.
 */
export const saveBoard = async (
  client: SupabaseClient,
  params: {
    boardId: string;
    expectedVersion: number;
    scene: CloudScene;
    title?: string;
  },
): Promise<{ id: string; version: number; updated_at: string }> => {
  const payload: Record<string, unknown> = {
    scene: params.scene,
  };
  if (typeof params.title === "string") {
    payload.title = validateBoardTitle(params.title);
  }

  const { data, error } = await client
    .from("boards")
    .update(payload)
    .eq("id", params.boardId)
    .eq("version", params.expectedVersion)
    .select("id, version, updated_at");

  if (error) {
    throw error;
  }

  if (!data || data.length === 0) {
    throw new BoardConflictError(params.boardId, params.expectedVersion);
  }

  return data[0] as { id: string; version: number; updated_at: string };
};

export const renameBoard = async (
  client: SupabaseClient,
  params: {
    boardId: string;
    title: string;
  },
): Promise<{
  id: string;
  title: string;
  version: number;
  updated_at: string;
}> => {
  const title = validateBoardTitle(params.title);

  const { data, error } = await client
    .from("boards")
    .update({ title })
    .eq("id", params.boardId)
    .select("id, title, version, updated_at")
    .single();

  if (error || !data) {
    throw error ?? new Error("Could not rename board.");
  }
  return data as {
    id: string;
    title: string;
    version: number;
    updated_at: string;
  };
};

export const deleteBoard = async (
  client: SupabaseClient,
  params: { workspaceId: string; boardId: string },
): Promise<void> => {
  // Best-effort remove stored files first so storage stays clean
  const filesRes = await client
    .from("board_files")
    .select("storage_path")
    .eq("board_id", params.boardId);

  if (!filesRes.error && filesRes.data && filesRes.data.length > 0) {
    const paths = filesRes.data.map(
      (r: { storage_path: string }) => r.storage_path,
    );
    await client.storage.from(BOARD_FILES_BUCKET).remove(paths);
  }

  const { error } = await client
    .from("boards")
    .delete()
    .eq("id", params.boardId);

  if (error) {
    throw error;
  }
};

export const syncBoardFiles = async (
  client: SupabaseClient,
  params: {
    workspaceId: string;
    boardId: string;
    elements: readonly any[];
    files: BinaryFiles;
  },
): Promise<void> => {
  const referencedIds = collectReferencedFileIds(params.elements);
  if (referencedIds.length === 0) {
    return;
  }

  const existingRes = await client
    .from("board_files")
    .select("file_id")
    .eq("board_id", params.boardId);
  if (existingRes.error) {
    throw existingRes.error;
  }
  const existingIds = new Set<string>(
    (existingRes.data ?? []).map((r: { file_id: string }) => r.file_id),
  );

  const fileMetaList = referencedIds
    .map((fileId) => {
      const file = params.files[fileId];
      if (!file) {
        return null;
      }
      return {
        fileId,
        file,
        mimeType: file.mimeType,
        sizeBytes: estimateBinaryFileSize(file),
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  // Enforce client-side count, type, and size limits before uploading
  validateBoardFiles(
    fileMetaList.map((f) => ({
      fileId: f.fileId,
      mimeType: f.mimeType,
      sizeBytes: f.sizeBytes,
    })),
  );

  for (const item of fileMetaList) {
    if (existingIds.has(item.fileId)) {
      continue;
    }
    const blob = dataUrlToBlob(item.file.dataURL);
    const storagePath = getBoardFilePath(
      params.workspaceId,
      params.boardId,
      item.fileId,
    );

    const uploadRes = await client.storage
      .from(BOARD_FILES_BUCKET)
      .upload(storagePath, blob, {
        contentType: item.mimeType,
        upsert: true,
      });

    if (uploadRes.error) {
      throw uploadRes.error;
    }

    const recordRes = await client.from("board_files").upsert({
      board_id: params.boardId,
      file_id: item.fileId,
      storage_path: storagePath,
      mime_type: item.mimeType,
      size_bytes: blob.size,
    });

    if (recordRes.error) {
      throw recordRes.error;
    }
  }
};

export const downloadBoardFiles = async (
  client: SupabaseClient,
  boardId: string,
): Promise<BinaryFileData[]> => {
  const res = await client
    .from("board_files")
    .select("board_id, file_id, storage_path, mime_type, size_bytes")
    .eq("board_id", boardId);

  if (res.error) {
    throw res.error;
  }

  const records = (res.data ?? []) as BoardFileRecord[];
  const loaded: BinaryFileData[] = [];

  for (const record of records) {
    const dl = await client.storage
      .from(BOARD_FILES_BUCKET)
      .download(record.storage_path);
    if (dl.error || !dl.data) {
      continue;
    }
    const dataURL: DataURL = await blobToDataUrl(dl.data);
    loaded.push({
      id: record.file_id as FileId,
      mimeType: record.mime_type as BinaryFileData["mimeType"],
      dataURL,
      created: Date.now(),
      lastRetrieved: Date.now(),
    });
  }

  return loaded;
};
