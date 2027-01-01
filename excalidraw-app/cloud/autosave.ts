import {
  BoardConflictError,
  isSessionExpiredError,
  type SaveStatus,
} from "./types";

export const AUTOSAVE_DEBOUNCE_MS = 3000;
export const MAX_AUTOSAVE_RETRIES = 3;
export const AUTOSAVE_RETRY_BASE_MS = 2000;

export interface AutosaveControllerOptions {
  debounceMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  isOnline?: () => boolean;
  onSave: () => Promise<void>;
  onStatusChange: (status: SaveStatus) => void;
  onConflict: (error: BoardConflictError) => void;
  onSessionExpired?: (error: Error) => void;
  onError?: (error: Error) => void;
}

/**
 * Debounced cloud autosave controller.
 * - Saves 3 seconds after the last change when dirty.
 * - Flushes immediately on visibilitychange (hidden) and pagehide.
 * - Never calls onSave when nothing changed.
 * - Reports Saved / Saving / Offline / Conflict / Error / SessionExpired cleanly.
 * - Retries transient errors with exponential backoff (up to maxRetries).
 */
export class CloudAutosaveController {
  private readonly debounceMs: number;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly isOnline: () => boolean;
  private readonly onSave: () => Promise<void>;
  private readonly onStatusChange: (status: SaveStatus) => void;
  private readonly onConflict: (error: BoardConflictError) => void;
  private readonly onSessionExpired?: (error: Error) => void;
  private readonly onError?: (error: Error) => void;

  private timer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private lastSavedSignature: string | null = null;
  private pendingSignature: string | null = null;
  private retryCount = 0;
  private isSaving = false;
  private hasConflict = false;
  private sessionExpired = false;
  private disposed = false;

  constructor(options: AutosaveControllerOptions) {
    this.debounceMs = options.debounceMs ?? AUTOSAVE_DEBOUNCE_MS;
    this.maxRetries = options.maxRetries ?? MAX_AUTOSAVE_RETRIES;
    this.retryBaseDelayMs = options.retryBaseDelayMs ?? AUTOSAVE_RETRY_BASE_MS;
    this.isOnline =
      options.isOnline ??
      (() => (typeof navigator !== "undefined" ? navigator.onLine : true));
    this.onSave = options.onSave;
    this.onStatusChange = options.onStatusChange;
    this.onConflict = options.onConflict;
    this.onSessionExpired = options.onSessionExpired;
    this.onError = options.onError;
  }

  /**
   * Marks the current signature as already persisted (e.g. right after load/save).
   */
  public reset(signature: string): void {
    this.clearTimers();
    this.lastSavedSignature = signature;
    this.pendingSignature = null;
    this.retryCount = 0;
    this.hasConflict = false;
    this.sessionExpired = false;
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

    if (this.sessionExpired) {
      return;
    }

    if (!this.isOnline()) {
      this.onStatusChange("offline");
      return;
    }

    this.clearTimers();
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, this.debounceMs);
  }

  /**
   * Manually retries a failed save immediately, resetting retry count.
   */
  public retry(): void {
    if (this.disposed || this.hasConflict || this.sessionExpired) {
      return;
    }
    this.retryCount = 0;
    void this.flush();
  }

  /**
   * Immediately executes a pending save if dirty.
   */
  public async flush(): Promise<void> {
    if (this.disposed || this.hasConflict || this.sessionExpired) {
      return;
    }
    this.clearTimers();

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

    let shouldScheduleFollowUp = false;

    try {
      await this.onSave();
      this.retryCount = 0;
      this.lastSavedSignature = savingSignature;
      if (this.pendingSignature === savingSignature) {
        this.pendingSignature = null;
      }
      if (!this.disposed) {
        this.onStatusChange("saved");
      }
      shouldScheduleFollowUp = true;
    } catch (error: unknown) {
      if (error instanceof BoardConflictError) {
        this.hasConflict = true;
        if (!this.disposed) {
          this.onStatusChange("conflict");
          this.onConflict(error);
        }
      } else if (isSessionExpiredError(error)) {
        this.sessionExpired = true;
        const err =
          error instanceof Error
            ? error
            : new Error("Session expired, sign in again");
        if (!this.disposed) {
          this.onStatusChange("session-expired");
          this.onSessionExpired?.(err);
        }
      } else if (!this.isOnline()) {
        if (!this.disposed) {
          this.onStatusChange("offline");
        }
      } else {
        this.retryCount += 1;
        const err =
          error instanceof Error ? error : new Error("Could not save board.");
        if (!this.disposed) {
          this.onStatusChange("error");
          this.onError?.(err);
          if (this.retryCount < this.maxRetries) {
            const delay =
              this.retryBaseDelayMs * Math.pow(2, this.retryCount - 1);
            this.retryTimer = setTimeout(() => {
              this.retryTimer = null;
              void this.flush();
            }, delay);
          }
        }
      }
    } finally {
      this.isSaving = false;
      // If another edit happened while saving succeeded, schedule a follow-up save
      if (
        shouldScheduleFollowUp &&
        !this.disposed &&
        !this.hasConflict &&
        !this.sessionExpired &&
        this.pendingSignature !== null &&
        this.pendingSignature !== this.lastSavedSignature
      ) {
        this.schedule(this.pendingSignature);
      }
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.clearTimers();
  }

  private clearTimers(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }
}
