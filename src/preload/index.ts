// Typed, sandboxed preload bridge. The renderer gets no Node APIs —
// only the explicit channels below.

import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type {
  Catalog,
  CatalogFetchInfo,
  CrashEvent,
  DiagnosticsResult,
  GameState,
  ProgressEvent,
  Settings,
  UpdateEvent,
} from "@shared/types";

export interface KrofnPreloadBridge {
  getCatalog(): Promise<{ catalog: Catalog | null; info: CatalogFetchInfo }>;
  getSettings(): Promise<Settings>;
  saveSettings(patch: Partial<Settings>): Promise<Settings>;
  getPackStatus(packId: string): Promise<{ installedVersion: string | null; installedAt: string | null; running: boolean }>;
  play(packId: string, options?: { repair?: boolean }): Promise<{ packId: string; versionId: string; pid?: number }>;
  cancelPlay(): Promise<boolean>;
  openLogs(): Promise<void>;
  openInstanceFolder(packId: string): Promise<void>;
  openDataFolder(): Promise<void>;
  getDiagnostics(): Promise<{ appVersion: string; electronVersion: string; dataDir: string; catalogUrl: string }>;
  collectLogs(packId?: string): Promise<DiagnosticsResult>;
  startUpdate(): Promise<void>;
  windowMinimize(): Promise<void>;
  windowClose(): Promise<void>;
  onProgress(handler: (event: ProgressEvent) => void): () => void;
  onGameEvent(handler: (event: GameState) => void): () => void;
  onCrash(handler: (event: CrashEvent) => void): () => void;
  onUpdateEvent(handler: (event: UpdateEvent) => void): () => void;
}

function subscribe<T>(channel: string, handler: (payload: T) => void): () => void {
  const listener = (_event: IpcRendererEvent, payload: T) => handler(payload);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

// Electron prefixes IPC-rethrown errors with plumbing the user must not see.
const IPC_PREFIX = /^Error invoking remote method '[^']+': (Error: |[A-Za-z]+Error: )?/;

function cleanInvoke<T>(promise: Promise<T>): Promise<T> {
  return promise.catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(message.replace(IPC_PREFIX, ""));
  });
}

const bridge: KrofnPreloadBridge = {
  getCatalog: () => cleanInvoke(ipcRenderer.invoke("krofn:getCatalog")),
  getSettings: () => cleanInvoke(ipcRenderer.invoke("krofn:getSettings")),
  saveSettings: (patch) => cleanInvoke(ipcRenderer.invoke("krofn:saveSettings", patch)),
  getPackStatus: (packId) => cleanInvoke(ipcRenderer.invoke("krofn:getPackStatus", packId)),
  play: (packId, options) => cleanInvoke(ipcRenderer.invoke("krofn:play", packId, options ?? {})),
  cancelPlay: () => cleanInvoke(ipcRenderer.invoke("krofn:cancel")),
  openLogs: () => cleanInvoke(ipcRenderer.invoke("krofn:openLogs")),
  openInstanceFolder: (packId) => cleanInvoke(ipcRenderer.invoke("krofn:openInstance", packId)),
  openDataFolder: () => cleanInvoke(ipcRenderer.invoke("krofn:openDataFolder")),
  getDiagnostics: () => cleanInvoke(ipcRenderer.invoke("krofn:getDiagnostics")),
  collectLogs: (packId) => cleanInvoke(ipcRenderer.invoke("krofn:collectLogs", packId)),
  startUpdate: () => cleanInvoke(ipcRenderer.invoke("krofn:startUpdate")),
  windowMinimize: () => cleanInvoke(ipcRenderer.invoke("krofn:winMinimize")),
  windowClose: () => cleanInvoke(ipcRenderer.invoke("krofn:winClose")),
  onProgress: (handler) => subscribe<ProgressEvent>("krofn:progress", handler),
  onGameEvent: (handler) => subscribe<GameState>("krofn:game", handler),
  onCrash: (handler) => subscribe<CrashEvent>("krofn:crash", handler),
  onUpdateEvent: (handler) => subscribe<UpdateEvent>("krofn:update", handler),
};

contextBridge.exposeInMainWorld("krofn", bridge);
