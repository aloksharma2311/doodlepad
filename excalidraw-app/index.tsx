import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import ExcalidrawApp from "./App";
import { registerSW } from "virtual:pwa-register";
import { getCloudDiagnostics } from "./cloud/config";

const cloudDiagnostics = getCloudDiagnostics();
(window as any).__DOODLEPAD_CLOUD_STATUS__ = cloudDiagnostics.enabled
  ? "on"
  : `off (${cloudDiagnostics.reason})`;

window.__EXCALIDRAW_SHA__ = import.meta.env.VITE_APP_GIT_SHA;
const rootElement = document.getElementById("root")!;
const root = createRoot(rootElement);
registerSW();
root.render(
  <StrictMode>
    <ExcalidrawApp />
  </StrictMode>,
);
