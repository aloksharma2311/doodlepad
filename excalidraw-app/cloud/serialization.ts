import { serializeAsJSON } from "@excalidraw/excalidraw/data/json";
import { restore } from "@excalidraw/excalidraw/data/restore";
import { isInitializedImageElement } from "@excalidraw/excalidraw/element/typeChecks";
import type {
  ExcalidrawElement,
  FileId,
} from "@excalidraw/excalidraw/element/types";
import type {
  AppState,
  BinaryFileData,
  BinaryFiles,
  DataURL,
} from "@excalidraw/excalidraw/types";
import { validateSceneSize } from "./limits";
import type { CloudScene } from "./types";

/**
 * Serializes the editor state using the editor's built-in "database" format
 * (strips volatile app state and embedded files, preserves deleted elements).
 */
export const serializeSceneForCloud = (
  elements: readonly ExcalidrawElement[],
  appState: Partial<AppState>,
  files: BinaryFiles,
): { scene: CloudScene; json: string; byteLength: number } => {
  // Use the editor's built-in "database" serialization to strip volatile
  // appState and embedded files, then preserve all elements including deleted
  // elements as required for cloud boards.
  const baseJson = serializeAsJSON(elements, appState, files, "database");
  const parsed = JSON.parse(baseJson) as CloudScene;
  const scene: CloudScene = {
    type: parsed.type,
    version: parsed.version,
    elements: elements.map((el) => ({ ...el })),
    appState: parsed.appState ?? {},
  };
  const json = JSON.stringify(scene);
  const byteLength = validateSceneSize(json);

  return {
    scene,
    json,
    byteLength,
  };
};

/**
 * Restores a cloud scene JSON object into editor elements and appState.
 */
export const restoreSceneFromCloud = (scene: CloudScene | null | undefined) => {
  if (!scene) {
    return restore({ elements: [], appState: {} }, null, null, {
      repairBindings: true,
    });
  }
  return restore(
    {
      elements: (scene.elements ?? []) as any,
      appState: (scene.appState ?? {}) as Partial<AppState>,
    },
    null,
    null,
    { repairBindings: true },
  );
};

/**
 * Collects unique image file IDs referenced by non-deleted elements in the scene.
 */
export const collectReferencedFileIds = (
  elements: readonly ExcalidrawElement[],
): FileId[] => {
  const ids = new Set<FileId>();
  for (const element of elements) {
    if (!element.isDeleted && isInitializedImageElement(element)) {
      ids.add(element.fileId);
    }
  }
  return Array.from(ids);
};

export const dataUrlToBlob = (dataUrl: string): Blob => {
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx === -1) {
    throw new Error("Invalid image data URL.");
  }
  const meta = dataUrl.slice(0, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  const mimeMatch = meta.match(/^data:([^;,]+)/);
  const mimeType = mimeMatch ? mimeMatch[1] : "application/octet-stream";
  const isBase64 = meta.includes(";base64");

  if (isBase64) {
    const binary = atob(body);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mimeType });
  }
  return new Blob([decodeURIComponent(body)], { type: mimeType });
};

export const blobToDataUrl = (blob: Blob): Promise<DataURL> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result as DataURL);
      } else {
        reject(new Error("Could not read image data."));
      }
    };
    reader.onerror = () => reject(new Error("Could not read image data."));
    reader.readAsDataURL(blob);
  });
};

export const estimateBinaryFileSize = (file: BinaryFileData): number => {
  const dataUrl = file.dataURL;
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx === -1) {
    return 0;
  }
  const base64 = dataUrl.slice(commaIdx + 1);
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
};
