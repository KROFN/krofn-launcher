// Typed, sandboxed preload bridge. The renderer gets no Node APIs —
// only the explicit channels below.

import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { Catalog, CatalogFetchInfo, GameState, ProgressEvent, Settings } from "@shared/types";

export interface KrofnPreloadBridge {
  getCatalog(): Promise<{ catalog: Catalog | null; info: CatalogFetchInfo }>;
  getSettings(): Promise<Settings>;
  saveSettings(patch: Partial<Settings>): Promise<Settings>;
  getPackStatus(packId: string): Promise<{ installedVersion: string | null; installedAt: string | null; running: boolean }>;
  play(packId: string, options?: { repair?: boolean }): Promise<{ packId: string; versionId: string; pid?: number }>;
  cancelPlay(): Promise<boolean>;
  openLogs(): Promise<void>;
  openInstanceFolder(packId: string): Promise<void>;
  onProgress(handler: (event: ProgressEvent) => void): () => void;
  onGameEvent(handler: (event: GameState) => void): () => void;
}

function subscribe<T>(channel: string, handler: (payload: T) => void): () => void {
  const listener = (_event: IpcRendererEvent, payload: T) => handler(payload);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const bridge: KrofnPreloadBridge = {
  getCatalog: () => ipcRenderer.invoke("krofn:getCatalog"),
  getSettings: () => ipcRenderer.invoke("krofn:getSettings"),
  saveSettings: (patch) => ipcRenderer.invoke("krofn:saveSettings", patch),
  getPackStatus: (packId) => ipcRenderer.invoke("krofn:getPackStatus", packId),
  play: (packId, options) => ipcRenderer.invoke("krofn:play", packId, options ?? {}),
  cancelPlay: () => ipcRenderer.invoke("krofn:cancel"),
  openLogs: () => ipcRenderer.invoke("krofn:openLogs"),
  openInstanceFolder: (packId) => ipcRenderer.invoke("krofn:openInstance", packId),
  onProgress: (handler) => subscribe<ProgressEvent>("krofn:progress", handler),
  onGameEvent: (handler) => subscribe<GameState>("krofn:game", handler),
};

contextBridge.exposeInMainWorld("krofn", bridge);
