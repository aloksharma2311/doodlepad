import { BoardConflictError, type SaveStatus } from "./types";

export const AUTOSAVE_DEBOUNCE_MS = 3000;

export interface AutosaveControllerOptions {
  debounceMs?: number;
  isOnline?: () => boolean;
  onSave: () => Promise<void>;
  onStatusChange: (status: SaveStatus) => void;
  onConflict: (error: BoardConflictError) => void;
  onError?: (error: Error) => void;
}

/**
 * Debounced cloud autosave controller.
 * - Saves 3 seconds after the last change when dirty.
 * - Flushes immediately on visibilitychange (hidden) and pagehide.
 * - Never calls onSave when nothing changed.
 * - Reports Saved / Saving / Offline / Conflict states cleanly.
 */
export class CloudAutosaveController {
  private readonly debounceMs: number;
  private readonly isOnline: () => boolean;
  private readonly onSave: () => Promise<void>;
  private readonly onStatusChange: (status: SaveStatus) => void;
  private readonly onConflict: (error: BoardConflictError) => void;
  private readonly onError?: (error: Error) => void;

  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastSavedSignature: string | null = null;
  private pendingSignature: string | null = null;
  private isSaving = false;
  private hasConflict = false;
  private disposed = false;

  constructor(options: AutosaveControllerOptions) {
    this.debounceMs = options.debounceMs ?? AUTOSAVE_DEBOUNCE_MS;
    this.isOnline =
      options.isOnline ??
      (() => (typeof navigator !== "undefined" ? navigator.onLine : true));
    this.onSave = options.onSave;
    this.onStatusChange = options.onStatusChange;
    this.onConflict = options.onConflict;
    this.onError = options.onError;
  }

  /**
   * Marks the current signature as already persisted (e.g. right after load/save).
   */
  public reset(signature: string): void {
    this.clearTimer();
    this.lastSavedSignature = signature;
    this.pendingSignature = null;
    this.hasConflict = false;
    if (!this.disposed) {
      this.onStatusChange("saved");
    }
  }

  /**
   * Schedules an autosave if the scene signature changed since the last save.
   */
  public schedule(signature: string): void {
    if (this.disposed || this.hasConflict) {
      return;
    }
    if (signature === this.lastSavedSignature) {
      return;
    }
    this.pendingSignature = signature;

    if (!this.isOnline()) {
      this.onStatusChange("offline");
      return;
    }

    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, this.debounceMs);
  }

  /**
   * Immediately executes a pending save if dirty.
   */
  public async flush(): Promise<void> {
    if (this.disposed || this.hasConflict) {
      return;
    }
    this.clearTimer();

    if (
      this.pendingSignature === null ||
      this.pendingSignature === this.lastSavedSignature
    ) {
      return;
    }

    if (!this.isOnline()) {
      this.onStatusChange("offline");
      return;
    }

    if (this.isSaving) {
      return;
    }

    const savingSignature = this.pendingSignature;
    this.isSaving = true;
    this.onStatusChange("saving");

    try {
      await this.onSave();
      this.lastSavedSignature = savingSignature;
      if (this.pendingSignature === savingSignature) {
        this.pendingSignature = null;
      }
      if (!this.disposed) {
        this.onStatusChange("saved");
      }
    } catch (error: unknown) {
      if (error instanceof BoardConflictError) {
        this.hasConflict = true;
        if (!this.disposed) {
          this.onStatusChange("conflict");
          this.onConflict(error);
        }
      } else if (!this.isOnline()) {
        if (!this.disposed) {
          this.onStatusChange("offline");
        }
      } else if (!this.disposed) {
        this.onError?.(
          error instanceof Error ? error : new Error("Could not save board."),
        );
      }
    } finally {
      this.isSaving = false;
      // If another edit happened while saving, schedule a follow-up save
      if (
        !this.disposed &&
        !this.hasConflict &&
        this.pendingSignature !== null &&
        this.pendingSignature !== this.lastSavedSignature
      ) {
        this.schedule(this.pendingSignature);
      }
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.clearTimer();
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
