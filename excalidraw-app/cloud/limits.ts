import { CloudLimitError } from "./types";

/**
 * Client-side mirror of public.cloud_limits() in
 * supabase/migrations/0001_cloud_boards.sql.
 * Keep these numbers in sync with the database migration.
 */
export const CLOUD_LIMITS = {
  MAX_BOARDS_PER_WORKSPACE: 30,
  MAX_SCENE_BYTES: 1_500_000,
  MIN_TITLE_LENGTH: 1,
  MAX_TITLE_LENGTH: 120,
  MAX_FILES_PER_BOARD: 20,
  MAX_FILE_BYTES: 1_048_576,
  MAX_WORKSPACE_FILE_BYTES: 20_971_520,
  ALLOWED_IMAGE_MIME_TYPES: [
    "image/png",
    "image/jpeg",
    "image/webp",
    "image/gif",
  ] as readonly string[],
} as const;

export const getUtf8ByteLength = (text: string): number => {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(text).length;
  }
  return unescape(encodeURIComponent(text)).length;
};

export const validateBoardTitle = (title: string): string => {
  const trimmed = title.trim();
  if (
    trimmed.length < CLOUD_LIMITS.MIN_TITLE_LENGTH ||
    trimmed.length > CLOUD_LIMITS.MAX_TITLE_LENGTH
  ) {
    throw new CloudLimitError(
      "TITLE_LENGTH",
      `Board title must be between ${CLOUD_LIMITS.MIN_TITLE_LENGTH} and ${CLOUD_LIMITS.MAX_TITLE_LENGTH} characters.`,
    );
  }
  return trimmed;
};

export const validateSceneSize = (serializedJson: string): number => {
  const bytes = getUtf8ByteLength(serializedJson);
  if (bytes > CLOUD_LIMITS.MAX_SCENE_BYTES) {
    const maxMb = (CLOUD_LIMITS.MAX_SCENE_BYTES / 1_000_000).toFixed(1);
    throw new CloudLimitError(
      "SCENE_TOO_LARGE",
      `This board is too large to save to the cloud (limit: ${maxMb} MB). Try removing some elements.`,
    );
  }
  return bytes;
};

export const validateBoardCount = (currentCount: number): void => {
  if (currentCount >= CLOUD_LIMITS.MAX_BOARDS_PER_WORKSPACE) {
    throw new CloudLimitError(
      "MAX_BOARDS",
      `You have reached the limit of ${CLOUD_LIMITS.MAX_BOARDS_PER_WORKSPACE} cloud boards. Delete an older board to create a new one.`,
    );
  }
};

export const validateBoardFiles = (
  files: ReadonlyArray<{ fileId: string; mimeType: string; sizeBytes: number }>,
  existingWorkspaceBytesOtherBoards = 0,
): void => {
  if (files.length > CLOUD_LIMITS.MAX_FILES_PER_BOARD) {
    throw new CloudLimitError(
      "MAX_FILES_PER_BOARD",
      `A cloud board can have at most ${CLOUD_LIMITS.MAX_FILES_PER_BOARD} image files.`,
    );
  }

  let totalBytes = existingWorkspaceBytesOtherBoards;
  for (const file of files) {
    if (!CLOUD_LIMITS.ALLOWED_IMAGE_MIME_TYPES.includes(file.mimeType)) {
      throw new CloudLimitError(
        "UNSUPPORTED_FILE_TYPE",
        `Image type "${file.mimeType}" is not supported for cloud boards. Use PNG, JPEG, WebP, or GIF.`,
      );
    }
    if (file.sizeBytes <= 0 || file.sizeBytes > CLOUD_LIMITS.MAX_FILE_BYTES) {
      throw new CloudLimitError(
        "FILE_TOO_LARGE",
        "Each image in a cloud board must be 1 MB or smaller.",
      );
    }
    totalBytes += file.sizeBytes;
  }

  if (totalBytes > CLOUD_LIMITS.MAX_WORKSPACE_FILE_BYTES) {
    throw new CloudLimitError(
      "WORKSPACE_STORAGE_FULL",
      "You have reached the 20 MB image storage limit for your cloud boards.",
    );
  }
};
