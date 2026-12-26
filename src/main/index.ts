// KROFN Launcher — Electron main entry.

import { app, BrowserWindow, ipcMain } from "electron";
import path from "node:path";
import {
  DEFAULT_CATALOG_URL,
  MAX_RAM_MB,
  MIN_RAM_MB,
  isValidPackId,
  type Catalog,
  type CatalogFetchInfo,
  type CrashEvent,
  type GameState,
  type ProgressEvent,
  type Settings,
  type UpdateEvent,
} from "@shared/types";
import { LauncherOrchestrator } from "./orchestrator";
import { UpdateManager } from "./updater";

// Force %LOCALAPPDATA%/KrofnLauncher as userData (never roaming %APPDATA%).
app.setPath("userData", resolveUserDataDir());

let mainWindow: BrowserWindow | null = null;
let orchestrator: LauncherOrchestrator | null = null;
let updateManager: UpdateManager | null = null;

function resolveUserDataDir(): string {
  const localAppData = process.env["LOCALAPPDATA"];
  const base = process.platform === "win32" && localAppData ? localAppData : app.getPath("userData");
  return path.join(base, "KrofnLauncher");
}

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1100,
    height: 740,
    minWidth: 960,
    minHeight: 640,
    // Frameless shell: the renderer draws its own chrome (drag region,
    // minimize/close) — the warm-glass design needs the full-bleed canvas.
    frame: false,
    title: "KraskovskeMine",
    autoHideMenuBar: true,
    backgroundColor: "#0d1015",
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

  if (process.env["KROFN_DEV_RENDERER_URL"]) {
    void window.loadURL(process.env["KROFN_DEV_RENDERER_URL"]);
  } else {
    void window.loadFile(path.join(__dirname, "../renderer/index.html"));
  }

  window.on("closed", () => {
    mainWindow = null;
  });

  // Without this assignment the module-level mainWindow stays null forever and
  // every broadcast (progress/game events) is silently dropped — the renderer
  // would never see progress or errors. Regression guard below on whenReady.
  mainWindow = window;

  return window;
}

function requirePackId(value: unknown): string {
  if (!isValidPackId(value)) throw new Error("Некорректный идентификатор сборки.");
  return value;
}

function registerIpc(orchestrator: LauncherOrchestrator, updater: UpdateManager): void {
  ipcMain.handle("krofn:getCatalog", async (): Promise<{ catalog: Catalog | null; info: CatalogFetchInfo }> => {
    return orchestrator.getCatalog();
  });

  ipcMain.handle("krofn:getSettings", async (): Promise<Settings> => orchestrator.getSettings());

  ipcMain.handle(
    "krofn:saveSettings",
    async (_event, patch: unknown): Promise<Settings> => {
      const merged = await orchestrator.updateSettings(patch as Partial<Settings>);
      return merged;
    },
  );

  ipcMain.handle("krofn:getPackStatus", async (_event, packId: unknown) => {
    return orchestrator.getPackStatus(requirePackId(packId));
  });

  ipcMain.handle("krofn:play", async (_event, packId: unknown, options: unknown) => {
    const validPackId = requirePackId(packId);
    const repair = typeof options === "object" && options !== null && (options as { repair?: boolean }).repair === true;
    return orchestrator.play(validPackId, { repair });
  });

  ipcMain.handle("krofn:cancel", async () => orchestrator.cancelPlay());

  ipcMain.handle("krofn:openLogs", async () => orchestrator.openLogs());
  ipcMain.handle("krofn:openDataFolder", async () => orchestrator.openDataFolder());
  ipcMain.handle("krofn:getDiagnostics", async () => orchestrator.getDiagnostics());
  ipcMain.handle("krofn:openInstance", async (_event, packId: unknown) => {
    await orchestrator.openInstanceFolder(requirePackId(packId));
  });
  ipcMain.handle("krofn:collectLogs", async (_event, packId: unknown) => {
    if (packId === undefined || packId === null) return orchestrator.collectLogs();
    return orchestrator.collectLogs(requirePackId(packId));
  });
  ipcMain.handle("krofn:startUpdate", async () => updater.startUpdate());

  // Frameless window chrome. Intentionally narrow: only what the custom
  // topbar buttons need — no generic "execute any window command" surface.
  ipcMain.handle("krofn:winMinimize", () => {
    mainWindow?.minimize();
  });
  ipcMain.handle("krofn:winClose", () => {
    mainWindow?.close();
  });
}

function broadcast(
  event:
    | { channel: "progress"; data: ProgressEvent }
    | { channel: "game"; data: GameState }
    | { channel: "crash"; data: CrashEvent }
    | { channel: "update"; data: UpdateEvent },
): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(`krofn:${event.channel}`, event.data);
}

app.whenReady().then(() => {
  orchestrator = new LauncherOrchestrator(broadcast);
  updateManager = new UpdateManager(
    (event) => broadcast({ channel: "update", data: event }),
    (line) => void orchestrator?.log(line),
  );
  registerIpc(orchestrator, updateManager);
  updateManager.init();
  void orchestrator.writeDebugInfo();
  const win = createWindow();
  if (mainWindow !== win) {
    // createWindow must publish the window to the broadcast module state.
    void orchestrator.log("[main] ERROR: createWindow did not set mainWindow");
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("before-quit", () => {
  updateManager?.dispose();
});

app.on("window-all-closed", () => {
  app.quit();
});

process.on("unhandledRejection", (reason) => {
  void orchestrator?.log(`[unhandledRejection] ${reason instanceof Error ? reason.stack ?? reason.message : String(reason)}`);
});

process.on("uncaughtException", (error) => {
  void orchestrator?.log(`[uncaughtException] ${error.stack ?? error.message}`);
});

// Re-exported constants keep the catalog URL override discoverable in dev tools.
export const __devConstants = { DEFAULT_CATALOG_URL, MIN_RAM_MB, MAX_RAM_MB };
