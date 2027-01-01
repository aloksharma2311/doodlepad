import { useCallback, useEffect, useRef, useState } from "react";
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import { t } from "@excalidraw/excalidraw/i18n";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type {
  AppState,
  BinaryFiles,
  ExcalidrawImperativeAPI,
} from "@excalidraw/excalidraw/types";
import { LocalData } from "../data/LocalData";
import {
  consumePendingBoardId,
  fetchProfileAndPersonalWorkspace,
  getStoredSession,
  signInWithOAuth,
  signOutFromCloud,
} from "./auth";
import { CloudAutosaveController } from "./autosave";
import {
  createBoard,
  deleteBoard,
  downloadBoardFiles,
  listBoards,
  loadBoard,
  parseBoardIdFromHash,
  renameBoard,
  saveBoard,
  setBoardIdInHash,
  syncBoardFiles,
} from "./boards";
import { getSupabaseClient } from "./client";
import { isCloudEnabled, shouldInitializeCloudClient } from "./config";
import { restoreSceneFromCloud, serializeSceneForCloud } from "./serialization";
import type {
  BoardSummary,
  CloudBoard,
  CloudProfile,
  CloudWorkspace,
  OAuthProvider,
  SaveStatus,
} from "./types";

const LOCAL_PROMPT_DISMISSED_KEY = "doodlepad-cloud-local-prompt-dismissed";

export interface UseCloudBoardsOptions {
  excalidrawAPI: ExcalidrawImperativeAPI | null;
  onError: (message: string) => void;
}

export const useCloudBoards = ({
  excalidrawAPI,
  onError,
}: UseCloudBoardsOptions) => {
  const cloudEnabled = isCloudEnabled();

  const [userId, setUserId] = useState<string | null>(null);
  const [profile, setProfile] = useState<CloudProfile | null>(null);
  const [workspace, setWorkspace] = useState<CloudWorkspace | null>(null);

  const [boards, setBoards] = useState<BoardSummary[]>([]);
  const [boardsLoading, setBoardsLoading] = useState(false);
  const [boardsError, setBoardsError] = useState<string | null>(null);

  const [activeBoard, setActiveBoard] = useState<CloudBoard | null>(null);
  const activeBoardRef = useRef<CloudBoard | null>(null);
  activeBoardRef.current = activeBoard;

  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");

  const [signInOpen, setSignInOpen] = useState(false);
  const [signInMessage, setSignInMessage] = useState<string | undefined>();
  const [boardsDialogOpen, setBoardsDialogOpen] = useState(false);
  const [conflictOpen, setConflictOpen] = useState(false);
  const [conflictBusy, setConflictBusy] = useState(false);
  const [saveLocalPromptOpen, setSaveLocalPromptOpen] = useState(false);
  const [saveLocalBusy, setSaveLocalBusy] = useState(false);

  const userIdRef = useRef<string | null>(null);
  userIdRef.current = userId;
  const workspaceRef = useRef<CloudWorkspace | null>(null);
  workspaceRef.current = workspace;
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  apiRef.current = excalidrawAPI;

  const autosaveRef = useRef<CloudAutosaveController | null>(null);
  const authSubscriptionRef = useRef<{ unsubscribe: () => void } | null>(null);
  const handledInitialHashRef = useRef(false);

  // Clean up autosave + auth listener on unmount
  useEffect(() => {
    return () => {
      autosaveRef.current?.dispose();
      authSubscriptionRef.current?.unsubscribe();
    };
  }, []);

  const refreshBoardsList = useCallback(async (wsId?: string) => {
    const targetWs = wsId ?? workspaceRef.current?.id;
    if (!targetWs) {
      return;
    }
    setBoardsLoading(true);
    setBoardsError(null);
    try {
      const client = await getSupabaseClient();
      const items = await listBoards(client, targetWs);
      setBoards(items);
    } catch (err) {
      setBoardsError(
        err instanceof Error ? err.message : "Could not load boards.",
      );
    } finally {
      setBoardsLoading(false);
    }
  }, []);

  const clearCloudSessionState = useCallback(
    async (opts?: { notify?: boolean }) => {
      const hadCloudBoard =
        Boolean(activeBoardRef.current) || LocalData.hasCloudBoardLocalFlag();

      LocalData.resumeSave("cloud");
      setUserId(null);
      setProfile(null);
      setWorkspace(null);
      setBoards([]);
      setActiveBoard(null);
      setSaveStatus("idle");
      setBoardsDialogOpen(false);
      setConflictOpen(false);

      if (hadCloudBoard) {
        await LocalData.clearCloudBoardData();
        const api = apiRef.current;
        if (api) {
          api.updateScene({
            elements: [],
            appState: {},
            captureUpdate: CaptureUpdateAction.IMMEDIATELY,
          });
        }
        setBoardIdInHash(null);
        if (opts?.notify) {
          onError(t("cloud.signedOutCleared"));
        }
      }
    },
    [onError],
  );

  const applyBoardToEditor = useCallback(
    async (board: CloudBoard) => {
      const api = apiRef.current;
      if (!api) {
        return;
      }
      // Pause local persistence so cloud board scenes/files stay in memory only
      LocalData.cancelPendingSave();
      LocalData.pauseSave("cloud");
      LocalData.setCloudBoardLocalFlag(true);

      const client = await getSupabaseClient();
      const restored = restoreSceneFromCloud(board.scene);
      api.updateScene({
        elements: restored.elements,
        appState: restored.appState,
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });

      try {
        const loadedFiles = await downloadBoardFiles(client, board.id);
        if (loadedFiles.length > 0) {
          api.addFiles(loadedFiles);
        }
      } catch (err) {
        onError(
          err instanceof Error ? err.message : "Could not load board images.",
        );
      }

      setActiveBoard(board);
      setBoardIdInHash(board.id);

      const { json } = serializeSceneForCloud(
        api.getSceneElementsIncludingDeleted(),
        api.getAppState(),
        api.getFiles(),
      );
      autosaveRef.current?.reset(json);
    },
    [onError],
  );

  // Initialize autosave controller once
  useEffect(() => {
    if (!cloudEnabled) {
      return;
    }
    const controller = new CloudAutosaveController({
      onSave: async () => {
        const board = activeBoardRef.current;
        const api = apiRef.current;
        const ws = workspaceRef.current;
        if (!board || !api || !ws) {
          return;
        }
        const client = await getSupabaseClient();
        const elements = api.getSceneElementsIncludingDeleted();
        const appState = api.getAppState();
        const files = api.getFiles();

        const { scene } = serializeSceneForCloud(elements, appState, files);
        await syncBoardFiles(client, {
          workspaceId: ws.id,
          boardId: board.id,
          elements,
          files,
        });

        const updated = await saveBoard(client, {
          boardId: board.id,
          expectedVersion: board.version,
          scene,
        });

        setActiveBoard((prev) =>
          prev && prev.id === board.id
            ? {
                ...prev,
                version: updated.version,
                updated_at: updated.updated_at,
                scene,
              }
            : prev,
        );
        setBoards((prev) =>
          prev
            .map((b) =>
              b.id === board.id
                ? {
                    ...b,
                    version: updated.version,
                    updated_at: updated.updated_at,
                  }
                : b,
            )
            .sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1)),
        );
      },
      onStatusChange: (status) => setSaveStatus(status),
      onConflict: () => {
        setConflictOpen(true);
      },
      onSessionExpired: () => {
        onError(t("cloud.status.sessionExpired"));
      },
      onError: (err) => onError(err.message),
    });

    autosaveRef.current = controller;

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        void controller.flush();
      }
    };
    const handlePageHide = () => {
      void controller.flush();
    };
    const handleOnline = () => {
      void controller.flush();
    };
    const handleOffline = () => {
      if (activeBoardRef.current) {
        setSaveStatus("offline");
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pagehide", handlePageHide);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      controller.dispose();
      autosaveRef.current = null;
    };
  }, [cloudEnabled, onError]);

  const hydrateSignedInUser = useCallback(
    async (uid: string) => {
      const client = await getSupabaseClient();
      const { profile: p, personalWorkspace } =
        await fetchProfileAndPersonalWorkspace(client, uid);
      setUserId(uid);
      setProfile(p);
      setWorkspace(personalWorkspace);

      // Clean PKCE callback params from the URL bar without touching #board=...
      if (window.location.search.includes("code=")) {
        const cleanUrl = window.location.pathname + window.location.hash;
        window.history.replaceState({}, document.title, cleanUrl);
      }

      const items = await listBoards(client, personalWorkspace.id);
      setBoards(items);

      // If URL already points to a #board=<uuid> (or restored from OAuth), open it
      const hashBoardId = parseBoardIdFromHash(window.location.hash);
      const pendingBoardId = consumePendingBoardId();
      const targetBoardId = hashBoardId || pendingBoardId;
      if (targetBoardId) {
        try {
          const board = await loadBoard(client, targetBoardId);
          await applyBoardToEditor(board);
        } catch (err) {
          onError(
            err instanceof Error
              ? err.message
              : "Could not open the requested cloud board.",
          );
        }
        return;
      }

      // First sign-in with non-empty local drawing: ask before uploading
      const api = apiRef.current;
      const hasLocalDrawing = Boolean(
        api && api.getSceneElements().some((el) => !el.isDeleted),
      );
      let dismissed = false;
      try {
        dismissed =
          window.localStorage.getItem(LOCAL_PROMPT_DISMISSED_KEY) === "1";
      } catch {
        // ignore storage errors
      }
      if (hasLocalDrawing && !dismissed && !activeBoardRef.current) {
        setSaveLocalPromptOpen(true);
      }
    },
    [applyBoardToEditor, onError],
  );

  // Lazy startup: only initialize Supabase if a stored session or PKCE callback exists
  useEffect(() => {
    if (!cloudEnabled || !excalidrawAPI || handledInitialHashRef.current) {
      return;
    }
    handledInitialHashRef.current = true;

    const hashBoardId = parseBoardIdFromHash(window.location.hash);

    if (!shouldInitializeCloudClient()) {
      if (LocalData.hasCloudBoardLocalFlag()) {
        void clearCloudSessionState({ notify: false });
      }
      if (hashBoardId) {
        setSignInMessage(t("cloud.signInToOpenBoard"));
        setSignInOpen(true);
      }
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const client = await getSupabaseClient();
        const session = await getStoredSession();
        if (cancelled) {
          return;
        }
        if (session?.user?.id) {
          await hydrateSignedInUser(session.user.id);
        } else {
          if (LocalData.hasCloudBoardLocalFlag()) {
            await clearCloudSessionState({ notify: false });
          }
          if (hashBoardId) {
            setSignInMessage(t("cloud.signInToOpenBoard"));
            setSignInOpen(true);
          }
        }

        const { data } = client.auth.onAuthStateChange((event, nextSession) => {
          if (event === "SIGNED_OUT" || !nextSession?.user?.id) {
            void clearCloudSessionState({ notify: true });
          } else if (event === "SIGNED_IN") {
            void hydrateSignedInUser(nextSession.user.id);
          }
        });
        authSubscriptionRef.current = data.subscription;
      } catch (err) {
        if (!cancelled) {
          if (LocalData.hasCloudBoardLocalFlag()) {
            void clearCloudSessionState({ notify: true });
          }
          onError(
            err instanceof Error
              ? err.message
              : "Could not initialize cloud boards.",
          );
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    cloudEnabled,
    excalidrawAPI,
    hydrateSignedInUser,
    clearCloudSessionState,
    onError,
  ]);

  const handleOpenSignIn = useCallback((message?: string) => {
    setSignInMessage(message);
    setSignInOpen(true);
  }, []);

  const handleSignIn = useCallback(async (provider: OAuthProvider) => {
    await signInWithOAuth(provider);
  }, []);

  const handleSignOut = useCallback(async () => {
    try {
      await autosaveRef.current?.flush();
      await signOutFromCloud();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not sign out.");
    } finally {
      await clearCloudSessionState({ notify: true });
    }
  }, [clearCloudSessionState, onError]);

  const handleRetrySave = useCallback(() => {
    autosaveRef.current?.retry();
  }, []);

  const handleOpenBoardsDialog = useCallback(() => {
    setBoardsDialogOpen(true);
    void refreshBoardsList();
  }, [refreshBoardsList]);

  const handleCreateBoard = useCallback(async () => {
    const ws = workspaceRef.current;
    const uid = userIdRef.current;
    if (!ws || !uid) {
      return;
    }
    const client = await getSupabaseClient();
    const board = await createBoard(client, {
      workspaceId: ws.id,
      userId: uid,
      title: "Untitled",
    });
    setBoards((prev) => [
      {
        id: board.id,
        title: board.title,
        updated_at: board.updated_at,
        version: board.version,
      },
      ...prev,
    ]);
    await applyBoardToEditor(board);
    setBoardsDialogOpen(false);
  }, [applyBoardToEditor]);

  const handleOpenBoard = useCallback(
    async (boardId: string) => {
      await autosaveRef.current?.flush();
      const client = await getSupabaseClient();
      const board = await loadBoard(client, boardId);
      await applyBoardToEditor(board);
      setBoardsDialogOpen(false);
    },
    [applyBoardToEditor],
  );

  const handleRenameBoard = useCallback(
    async (boardId: string, title: string) => {
      const client = await getSupabaseClient();
      const updated = await renameBoard(client, { boardId, title });
      setBoards((prev) =>
        prev.map((b) =>
          b.id === boardId
            ? {
                ...b,
                title: updated.title,
                version: updated.version,
                updated_at: updated.updated_at,
              }
            : b,
        ),
      );
      setActiveBoard((prev) =>
        prev && prev.id === boardId
          ? {
              ...prev,
              title: updated.title,
              version: updated.version,
              updated_at: updated.updated_at,
            }
          : prev,
      );
    },
    [],
  );

  const handleDeleteBoard = useCallback(async (boardId: string) => {
    const ws = workspaceRef.current;
    if (!ws) {
      return;
    }
    const client = await getSupabaseClient();
    await deleteBoard(client, { workspaceId: ws.id, boardId });
    setBoards((prev) => prev.filter((b) => b.id !== boardId));
    if (activeBoardRef.current?.id === boardId) {
      await LocalData.clearCloudBoardData();
      LocalData.resumeSave("cloud");
      setActiveBoard(null);
      setSaveStatus("idle");
      setBoardIdInHash(null);
    }
  }, []);

  const handleConflictLoadLatest = useCallback(async () => {
    const board = activeBoardRef.current;
    if (!board) {
      return;
    }
    setConflictBusy(true);
    try {
      const client = await getSupabaseClient();
      const latest = await loadBoard(client, board.id);
      await applyBoardToEditor(latest);
      setConflictOpen(false);
    } catch (err) {
      onError(
        err instanceof Error ? err.message : "Could not load latest version.",
      );
    } finally {
      setConflictBusy(false);
    }
  }, [applyBoardToEditor, onError]);

  const handleConflictSaveAsCopy = useCallback(async () => {
    const board = activeBoardRef.current;
    const ws = workspaceRef.current;
    const uid = userIdRef.current;
    const api = apiRef.current;
    if (!board || !ws || !uid || !api) {
      return;
    }
    setConflictBusy(true);
    try {
      const client = await getSupabaseClient();
      const elements = api.getSceneElementsIncludingDeleted();
      const appState = api.getAppState();
      const files = api.getFiles();
      const { scene, json } = serializeSceneForCloud(elements, appState, files);
      const copyTitle = `${board.title} (copy)`.slice(0, 120);
      const copy = await createBoard(client, {
        workspaceId: ws.id,
        userId: uid,
        title: copyTitle,
        scene,
      });
      await syncBoardFiles(client, {
        workspaceId: ws.id,
        boardId: copy.id,
        elements,
        files,
      });
      setActiveBoard(copy);
      setBoardIdInHash(copy.id);
      autosaveRef.current?.reset(json);
      setBoards((prev) => [
        {
          id: copy.id,
          title: copy.title,
          updated_at: copy.updated_at,
          version: copy.version,
        },
        ...prev,
      ]);
      setConflictOpen(false);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not save copy.");
    } finally {
      setConflictBusy(false);
    }
  }, [onError]);

  const handleSaveLocalConfirm = useCallback(async () => {
    const ws = workspaceRef.current;
    const uid = userIdRef.current;
    const api = apiRef.current;
    if (!ws || !uid || !api) {
      return;
    }
    setSaveLocalBusy(true);
    try {
      const client = await getSupabaseClient();
      const elements = api.getSceneElementsIncludingDeleted();
      const appState = api.getAppState();
      const files = api.getFiles();
      const { scene, json } = serializeSceneForCloud(elements, appState, files);
      const title =
        (appState.name || "Untitled").trim().slice(0, 120) || "Untitled";
      const created = await createBoard(client, {
        workspaceId: ws.id,
        userId: uid,
        title,
        scene,
      });
      await syncBoardFiles(client, {
        workspaceId: ws.id,
        boardId: created.id,
        elements,
        files,
      });
      setActiveBoard(created);
      setBoardIdInHash(created.id);
      autosaveRef.current?.reset(json);
      setBoards((prev) => [
        {
          id: created.id,
          title: created.title,
          updated_at: created.updated_at,
          version: created.version,
        },
        ...prev,
      ]);
      setSaveLocalPromptOpen(false);
    } catch (err) {
      onError(
        err instanceof Error ? err.message : "Could not save drawing to cloud.",
      );
    } finally {
      setSaveLocalBusy(false);
    }
  }, [onError]);

  const handleSaveLocalSkip = useCallback(() => {
    try {
      window.localStorage.setItem(LOCAL_PROMPT_DISMISSED_KEY, "1");
    } catch {
      // ignore storage errors
    }
    setSaveLocalPromptOpen(false);
  }, []);

  const notifySceneChange = useCallback(
    (
      elements: readonly ExcalidrawElement[],
      appState: AppState,
      files: BinaryFiles,
    ) => {
      if (!activeBoardRef.current || !autosaveRef.current) {
        return;
      }
      try {
        const { json } = serializeSceneForCloud(elements, appState, files);
        autosaveRef.current.schedule(json);
      } catch (err) {
        onError(
          err instanceof Error
            ? err.message
            : "This board exceeds the cloud save size limit.",
        );
      }
    },
    [onError],
  );

  return {
    cloudEnabled,
    isSignedIn: Boolean(userId),
    profile,
    workspace,
    boards,
    boardsLoading,
    boardsError,
    activeBoard,
    saveStatus,
    signInOpen,
    signInMessage,
    boardsDialogOpen,
    conflictOpen,
    conflictBusy,
    saveLocalPromptOpen,
    saveLocalBusy,
    setSignInOpen,
    setBoardsDialogOpen,
    setConflictOpen,
    handleOpenSignIn,
    handleSignIn,
    handleSignOut,
    handleRetrySave,
    handleOpenBoardsDialog,
    refreshBoardsList,
    handleCreateBoard,
    handleOpenBoard,
    handleRenameBoard,
    handleDeleteBoard,
    handleConflictLoadLatest,
    handleConflictSaveAsCopy,
    handleSaveLocalConfirm,
    handleSaveLocalSkip,
    notifySceneChange,
  };
};
