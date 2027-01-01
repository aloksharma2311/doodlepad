import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  PENDING_BOARD_STORAGE_KEY,
  consumePendingBoardId,
  savePendingBoardId,
} from "./auth";
import { CLOUD_BOARD_LOCAL_FLAG_KEY, LocalData } from "../data/LocalData";
import { STORAGE_KEYS } from "../app_constants";
import {
  BoardConflictError,
  classifyCloudKey,
  CloudAutosaveController,
  CLOUD_LIMITS,
  CloudLimitError,
  getCloudConfig,
  getCloudDiagnostics,
  isCloudEnabled,
  isSessionExpiredError,
  parseBoardIdFromHash,
  saveBoard,
  serializeSceneForCloud,
  SessionExpiredError,
  shouldInitializeCloudClient,
  validateBoardCount,
  validateBoardFiles,
  validateBoardTitle,
  validateSceneSize,
} from "./index";

describe("cloud config lazy initialization", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.history.replaceState({}, "", "/");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns false when env vars are empty", () => {
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
    expect(shouldInitializeCloudClient()).toBe(false);
  });

  it("returns false when env vars are set but user is signed out (no stored token or PKCE code)", () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "fake-anon-key");
    expect(shouldInitializeCloudClient()).toBe(false);
  });

  it("returns true when a stored supabase auth token exists", () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "fake-anon-key");
    window.localStorage.setItem("sb-example-auth-token", "{}");
    expect(shouldInitializeCloudClient()).toBe(true);
  });

  it("returns true when returning from PKCE OAuth callback with ?code=", () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "fake-anon-key");
    window.history.replaceState({}, "", "/?code=pkce-test-code");
    expect(shouldInitializeCloudClient()).toBe(true);
  });

  it("accepts sb_publishable_ and legacy JWT keys and trims/strips trailing slashes", () => {
    vi.stubEnv(
      "VITE_SUPABASE_URL",
      "  https://abcdefghijklmnop.supabase.co///\n",
    );
    vi.stubEnv(
      "VITE_SUPABASE_ANON_KEY",
      "  sb_publishable_FAKEFAKEFAKEFAKEFAKEFAKE\n",
    );
    expect(getCloudConfig()).toEqual({
      url: "https://abcdefghijklmnop.supabase.co",
      anonKey: "sb_publishable_FAKEFAKEFAKEFAKEFAKEFAKE",
    });
    expect(isCloudEnabled()).toBe(true);
    expect(getCloudDiagnostics()).toEqual({
      enabled: true,
      urlPresent: true,
      keyPresent: true,
      keyKind: "publishable",
      urlLooksValid: true,
      reason: null,
    });

    const legacyJwt =
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiJ9.FAKE";
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", legacyJwt);
    expect(isCloudEnabled()).toBe(true);
    expect(classifyCloudKey(legacyJwt)).toBe("legacy-jwt");
    expect(getCloudDiagnostics().keyKind).toBe("legacy-jwt");
  });

  it("reports clear safe reasons when disabled or URL is invalid", () => {
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
    expect(getCloudDiagnostics()).toMatchObject({
      enabled: false,
      urlPresent: false,
      keyPresent: false,
      keyKind: "missing",
      urlLooksValid: false,
      reason: "missing VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY",
    });

    vi.stubEnv("VITE_SUPABASE_URL", "not-a-url");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "sb_publishable_FAKE");
    expect(getCloudDiagnostics()).toMatchObject({
      enabled: false,
      urlPresent: true,
      keyPresent: true,
      keyKind: "publishable",
      urlLooksValid: false,
      reason: "invalid VITE_SUPABASE_URL",
    });
  });
});

describe("cloud limits validation", () => {
  it("validates board title length", () => {
    expect(validateBoardTitle("  My Board  ")).toBe("My Board");
    expect(() => validateBoardTitle("   ")).toThrow(CloudLimitError);
    expect(() => validateBoardTitle("a".repeat(121))).toThrow(CloudLimitError);
  });

  it("validates scene byte size limit", () => {
    expect(validateSceneSize('{"elements":[]}')).toBeGreaterThan(0);
    const oversized = "x".repeat(CLOUD_LIMITS.MAX_SCENE_BYTES + 1);
    expect(() => validateSceneSize(oversized)).toThrow(CloudLimitError);
  });

  it("validates max boards per workspace", () => {
    expect(() =>
      validateBoardCount(CLOUD_LIMITS.MAX_BOARDS_PER_WORKSPACE - 1),
    ).not.toThrow();
    expect(() =>
      validateBoardCount(CLOUD_LIMITS.MAX_BOARDS_PER_WORKSPACE),
    ).toThrow(CloudLimitError);
  });

  it("validates board image files (count, mime type, size, workspace quota)", () => {
    expect(() =>
      validateBoardFiles([
        { fileId: "f1", mimeType: "image/png", sizeBytes: 1024 },
      ]),
    ).not.toThrow();

    // Reject SVG
    expect(() =>
      validateBoardFiles([
        { fileId: "f1", mimeType: "image/svg+xml", sizeBytes: 100 },
      ]),
    ).toThrow(CloudLimitError);

    // Reject > 1 MiB file
    expect(() =>
      validateBoardFiles([
        {
          fileId: "f1",
          mimeType: "image/png",
          sizeBytes: CLOUD_LIMITS.MAX_FILE_BYTES + 1,
        },
      ]),
    ).toThrow(CloudLimitError);

    // Reject > 20 files per board
    const tooMany = Array.from(
      { length: CLOUD_LIMITS.MAX_FILES_PER_BOARD + 1 },
      (_, i) => ({
        fileId: `f${i}`,
        mimeType: "image/png",
        sizeBytes: 100,
      }),
    );
    expect(() => validateBoardFiles(tooMany)).toThrow(CloudLimitError);

    // Reject exceeding workspace total storage limit
    expect(() =>
      validateBoardFiles(
        [{ fileId: "f1", mimeType: "image/png", sizeBytes: 100 }],
        CLOUD_LIMITS.MAX_WORKSPACE_FILE_BYTES,
      ),
    ).toThrow(CloudLimitError);
  });
});

describe("cloud serialization and URL hash parsing", () => {
  it("serializes in database mode preserving deleted elements and stripping files", () => {
    const elements: any[] = [
      {
        id: "rect-1",
        type: "rectangle",
        x: 0,
        y: 0,
        width: 100,
        height: 50,
        angle: 0,
        strokeColor: "#000000",
        backgroundColor: "transparent",
        fillStyle: "solid",
        strokeWidth: 2,
        strokeStyle: "solid",
        roughness: 1,
        opacity: 100,
        groupIds: [],
        frameId: null,
        index: "a0",
        roundness: null,
        seed: 1,
        version: 1,
        versionNonce: 1,
        isDeleted: true,
        boundElements: null,
        updated: 1,
        link: null,
        locked: false,
      },
    ];
    const files: any = {
      "img-1": {
        id: "img-1",
        mimeType: "image/png",
        dataURL: "data:image/png;base64,AAAA",
        created: 1,
      },
    };

    const result = serializeSceneForCloud(
      elements,
      { viewBackgroundColor: "#ffffff" },
      files,
    );
    expect(result.scene.elements).toHaveLength(1);
    expect(result.scene.elements[0].isDeleted).toBe(true);
    expect((result.scene as any).files).toBeUndefined();
  });

  it("parses valid #board=<uuid> hashes only", () => {
    const validUuid = "123e4567-e89b-12d3-a456-426614174000";
    expect(parseBoardIdFromHash(`#board=${validUuid}`)).toBe(validUuid);
    expect(parseBoardIdFromHash("#board=not-a-uuid")).toBeNull();
    expect(parseBoardIdFromHash("#room=abc,def")).toBeNull();
  });
});

describe("saveBoard optimistic concurrency conflict", () => {
  const makeMockClient = (returnedRows: unknown[]) => {
    const select = vi
      .fn()
      .mockResolvedValue({ data: returnedRows, error: null });
    const eqVersion = vi.fn().mockReturnValue({ select });
    const eqId = vi.fn().mockReturnValue({ eq: eqVersion });
    const update = vi.fn().mockReturnValue({ eq: eqId });
    const from = vi.fn().mockReturnValue({ update });
    return { from, update, eqId, eqVersion, select };
  };

  it("returns the bumped version when conditional update succeeds", async () => {
    const mock = makeMockClient([
      { id: "b1", version: 4, updated_at: "2026-12-28T00:00:00Z" },
    ]);
    const res = await saveBoard(mock as any, {
      boardId: "b1",
      expectedVersion: 3,
      scene: { type: "excalidraw", version: 2, elements: [], appState: {} },
    });
    expect(res.version).toBe(4);
    expect(mock.eqId).toHaveBeenCalledWith("id", "b1");
    expect(mock.eqVersion).toHaveBeenCalledWith("version", 3);
  });

  it("throws BoardConflictError when zero rows are updated", async () => {
    const mock = makeMockClient([]);
    await expect(
      saveBoard(mock as any, {
        boardId: "b1",
        expectedVersion: 3,
        scene: { type: "excalidraw", version: 2, elements: [], appState: {} },
      }),
    ).rejects.toBeInstanceOf(BoardConflictError);
  });
});

describe("CloudAutosaveController", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("debounces saves by 3 seconds and skips save when unchanged", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const onStatusChange = vi.fn();
    const onConflict = vi.fn();

    const controller = new CloudAutosaveController({
      debounceMs: 3000,
      isOnline: () => true,
      onSave,
      onStatusChange,
      onConflict,
    });

    controller.reset("sig-1");
    controller.schedule("sig-1"); // unchanged
    await vi.advanceTimersByTimeAsync(5000);
    expect(onSave).not.toHaveBeenCalled();

    controller.schedule("sig-2");
    await vi.advanceTimersByTimeAsync(2000);
    expect(onSave).not.toHaveBeenCalled();

    // Edit again resets the 3s timer
    controller.schedule("sig-3");
    await vi.advanceTimersByTimeAsync(2999);
    expect(onSave).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onStatusChange).toHaveBeenCalledWith("saving");
    expect(onStatusChange).toHaveBeenLastCalledWith("saved");
  });

  it("reports offline without calling onSave when navigator is offline", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const onStatusChange = vi.fn();

    const controller = new CloudAutosaveController({
      isOnline: () => false,
      onSave,
      onStatusChange,
      onConflict: vi.fn(),
    });

    controller.reset("sig-1");
    controller.schedule("sig-2");
    await controller.flush();
    expect(onSave).not.toHaveBeenCalled();
    expect(onStatusChange).toHaveBeenLastCalledWith("offline");
  });

  it("reports conflict and halts further saves on BoardConflictError", async () => {
    const onSave = vi
      .fn()
      .mockRejectedValue(new BoardConflictError("board-1", 2));
    const onStatusChange = vi.fn();
    const onConflict = vi.fn();

    const controller = new CloudAutosaveController({
      debounceMs: 3000,
      isOnline: () => true,
      onSave,
      onStatusChange,
      onConflict,
    });

    controller.reset("sig-1");
    controller.schedule("sig-2");
    await controller.flush();

    expect(onConflict).toHaveBeenCalledTimes(1);
    expect(onStatusChange).toHaveBeenLastCalledWith("conflict");

    // Subsequent edits do not trigger saves until conflict is resolved
    controller.schedule("sig-3");
    await vi.advanceTimersByTimeAsync(5000);
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("shows error status and retries with exponential backoff up to 3 attempts", async () => {
    const onSave = vi
      .fn()
      .mockRejectedValue(new Error("Internal Server Error"));
    const onStatusChange = vi.fn();
    const onError = vi.fn();

    const controller = new CloudAutosaveController({
      debounceMs: 3000,
      maxRetries: 3,
      retryBaseDelayMs: 1000,
      isOnline: () => true,
      onSave,
      onStatusChange,
      onConflict: vi.fn(),
      onError,
    });

    controller.reset("sig-1");
    controller.schedule("sig-2");

    // Initial flush (attempt 1)
    await controller.flush();
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onStatusChange).toHaveBeenLastCalledWith("error");
    expect(onError).toHaveBeenCalledTimes(1);

    // First retry after 1s backoff (attempt 2)
    await vi.advanceTimersByTimeAsync(1000);
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(onStatusChange).toHaveBeenLastCalledWith("error");

    // Second retry after 2s backoff (attempt 3 - max)
    await vi.advanceTimersByTimeAsync(2000);
    expect(onSave).toHaveBeenCalledTimes(3);
    expect(onStatusChange).toHaveBeenLastCalledWith("error");

    // No further automatic retries
    await vi.advanceTimersByTimeAsync(10000);
    expect(onSave).toHaveBeenCalledTimes(3);

    // Manual retry resets counter and tries again
    onSave.mockResolvedValueOnce(undefined);
    controller.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(onSave).toHaveBeenCalledTimes(4);
    expect(onStatusChange).toHaveBeenLastCalledWith("saved");
  });

  it("halts retries and reports session-expired on 401 or JWT expired", async () => {
    const onSave = vi
      .fn()
      .mockRejectedValue(
        Object.assign(new Error("JWT expired"), { status: 401 }),
      );
    const onStatusChange = vi.fn();
    const onSessionExpired = vi.fn();

    const controller = new CloudAutosaveController({
      debounceMs: 3000,
      maxRetries: 3,
      retryBaseDelayMs: 1000,
      isOnline: () => true,
      onSave,
      onStatusChange,
      onConflict: vi.fn(),
      onSessionExpired,
    });

    expect(isSessionExpiredError(new SessionExpiredError())).toBe(true);
    expect(isSessionExpiredError({ status: 401 })).toBe(true);
    expect(isSessionExpiredError({ code: "PGRST301" })).toBe(true);
    expect(isSessionExpiredError(new Error("network timeout"))).toBe(false);

    controller.reset("sig-1");
    controller.schedule("sig-2");
    await controller.flush();

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSessionExpired).toHaveBeenCalledTimes(1);
    expect(onStatusChange).toHaveBeenLastCalledWith("session-expired");

    // Must not auto-retry while session is expired
    await vi.advanceTimersByTimeAsync(10000);
    expect(onSave).toHaveBeenCalledTimes(1);
  });
});

describe("OAuth pending board ID persistence", () => {
  const validUuid = "123e4567-e89b-12d3-a456-426614174000";

  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it("stores, restores, and clears a valid pending board UUID", () => {
    savePendingBoardId(validUuid);
    expect(window.sessionStorage.getItem(PENDING_BOARD_STORAGE_KEY)).toBe(
      validUuid,
    );

    const restored = consumePendingBoardId();
    expect(restored).toBe(validUuid);
    expect(window.sessionStorage.getItem(PENDING_BOARD_STORAGE_KEY)).toBeNull();
  });

  it("ignores and clears invalid pending board values", () => {
    savePendingBoardId("not-a-uuid");
    expect(window.sessionStorage.getItem(PENDING_BOARD_STORAGE_KEY)).toBeNull();

    window.sessionStorage.setItem(
      PENDING_BOARD_STORAGE_KEY,
      "invalid-board-id",
    );
    expect(consumePendingBoardId()).toBeNull();
    expect(window.sessionStorage.getItem(PENDING_BOARD_STORAGE_KEY)).toBeNull();
  });
});

describe("LocalData cloud board privacy", () => {
  beforeEach(() => {
    window.localStorage.clear();
    LocalData.resumeSave("cloud");
  });

  afterEach(() => {
    LocalData.resumeSave("cloud");
  });

  it("pauses local persistence while a cloud board is active", () => {
    LocalData.pauseSave("cloud");
    expect(LocalData.isSavePaused()).toBe(true);
    LocalData.resumeSave("cloud");
    expect(LocalData.isSavePaused()).toBe(false);
  });

  it("clearCloudBoardData clears scene localStorage keys and cloud flag", async () => {
    window.localStorage.setItem(STORAGE_KEYS.LOCAL_STORAGE_ELEMENTS, "[{}]");
    window.localStorage.setItem(STORAGE_KEYS.LOCAL_STORAGE_APP_STATE, "{}");
    window.localStorage.setItem(STORAGE_KEYS.VERSION_DATA_STATE, "1");
    window.localStorage.setItem(STORAGE_KEYS.VERSION_FILES, "1");
    LocalData.setCloudBoardLocalFlag(true);
    expect(LocalData.hasCloudBoardLocalFlag()).toBe(true);

    await LocalData.clearCloudBoardData();

    expect(
      window.localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_ELEMENTS),
    ).toBeNull();
    expect(
      window.localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_APP_STATE),
    ).toBeNull();
    expect(
      window.localStorage.getItem(STORAGE_KEYS.VERSION_DATA_STATE),
    ).toBeNull();
    expect(window.localStorage.getItem(STORAGE_KEYS.VERSION_FILES)).toBeNull();
    expect(window.localStorage.getItem(CLOUD_BOARD_LOCAL_FLAG_KEY)).toBeNull();
    expect(LocalData.hasCloudBoardLocalFlag()).toBe(false);
  });

  it("keeps purely local drawings untouched when no cloud board flag is set", () => {
    window.localStorage.setItem(STORAGE_KEYS.LOCAL_STORAGE_ELEMENTS, "[{}]");
    expect(LocalData.hasCloudBoardLocalFlag()).toBe(false);
    expect(
      window.localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_ELEMENTS),
    ).toBe("[{}]");
  });
});
