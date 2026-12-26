// Shared IPC contract between main process and renderer.
// This module must stay free of node/electron imports so the renderer can use it.

export interface CatalogPackEntry {
  id: string;
  name: string;
  description: string;
  latestVersion: string;
  manifestUrl: string;
  /** Optional display metadata published alongside the manifest. */
  minecraftVersion?: string;
  loader?: {
    type: "fabric" | "forge";
    version: string;
  };
}

export interface Catalog {
  schemaVersion: 1;
  packs: CatalogPackEntry[];
}

/**
 * Why a catalog refresh failed. The UI must distinguish "the catalog file is
 * missing" (404) from "no internet" — telling the user to check their network
 * when the URL itself is wrong is a lie.
 */
export type CatalogFailureKind =
  | "http_not_found"
  | "http_forbidden"
  | "http_error"
  | "network"
  | "bad_json"
  | "invalid";

export interface CatalogFailure {
  kind: CatalogFailureKind;
  /** Full user-facing Russian message including the URL and the reason. */
  message: string;
  /** Validation issue list (kind === "invalid" only). */
  issues?: string[];
}

export interface CatalogFetchInfo {
  source: "network" | "cache" | "none";
  fetchedAt?: string;
  url: string;
  /** Present when the refresh failed; source may still be "cache" (fallback). */
  failure?: CatalogFailure;
}

export interface Settings {
  nickname: string;
  selectedPackId: string | null;
  ramMb: number;
  catalogUrl: string;
}

export type InstallPhase =
  | "prepare"
  | "catalog"
  | "java"
  | "minecraft"
  | "sync"
  | "launch"
  | "done";

export interface ProgressEvent {
  phase: InstallPhase;
  message: string;
  /** 0..100 if the phase supports percentage, otherwise omitted. */
  percent?: number;
  /** Human readable byte counters, e.g. "12.4 MB / 42 MB". */
  bytes?: string;
  packId?: string;
}

export type GameState =
  | { state: "idle" }
  | { state: "checking" }
  | { state: "installing"; packId: string }
  | { state: "ready"; packId: string }
  | { state: "launching"; packId: string }
  | { state: "running"; packId: string; pid?: number }
  | { state: "stopped"; packId: string; code: number | null; crashed: boolean }
  | { state: "error"; message: string; packId?: string };

export interface PackStatusInfo {
  packId: string;
  installedVersion: string | null;
  manifestVersion: string | null;
  /** installed === manifest version and files verified on last sync */
  upToDate: boolean;
  installedAt?: string;
}

export interface PlayResult {
  packId: string;
  versionId: string;
  pid?: number;
}

export interface CrashEvent {
  packId: string;
  code: number | null;
  /** "exit_code" — non-zero exit; "crash_report" — early exit with a fresh crash report; "process_error" — spawn/watcher error. */
  reason: "exit_code" | "crash_report" | "process_error";
}

export type UpdateEvent =
  | { state: "available"; version: string; portable: boolean }
  | { state: "downloading"; version?: string; percent?: number }
  | { state: "downloaded"; version?: string }
  | { state: "error"; message: string };

export type DiagnosticsResult =
  | { ok: true; url: string }
  | { ok: false; filePath: string; error: string };

/** Payload for the single-window renderer API exposed via contextBridge. */
export interface KrofnBridge {
  getCatalog(): Promise<{ catalog: Catalog | null; info: CatalogFetchInfo }>;
  getSettings(): Promise<Settings>;
  saveSettings(patch: Partial<Omit<Settings, "nickname">> & { nickname?: string }): Promise<Settings>;
  getPackStatus(packId: string): Promise<PackStatusInfo>;
  play(packId: string, options?: { repair?: boolean }): Promise<PlayResult>;
  cancelPlay(): Promise<boolean>;
  openLogs(): Promise<void>;
  openInstanceFolder(packId: string): Promise<void>;
  openDataFolder(): Promise<void>;
  getDiagnostics(): Promise<LauncherDiagnostics>;
  collectLogs(packId?: string): Promise<DiagnosticsResult>;
  startUpdate(): Promise<void>;
  /** Frameless-window chrome controls (renderer-drawn titlebar). */
  windowMinimize(): Promise<void>;
  windowClose(): Promise<void>;
  onProgress(handler: (event: ProgressEvent) => void): () => void;
  onGameEvent(handler: (event: GameState) => void): () => void;
  onCrash(handler: (event: CrashEvent) => void): () => void;
  onUpdateEvent(handler: (event: UpdateEvent) => void): () => void;
}

export interface LauncherDiagnostics {
  appVersion: string;
  electronVersion: string;
  dataDir: string;
  catalogUrl: string;
}

export const NICKNAME_PATTERN = /^[A-Za-z0-9_]{3,16}$/;

export function isValidNickname(nickname: string): boolean {
  return NICKNAME_PATTERN.test(nickname);
}

/** Strict pack id allowed across IPC and filesystem path building. */
export const PACK_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export function isValidPackId(value: unknown): value is string {
  return typeof value === "string" && PACK_ID_PATTERN.test(value);
}

export const DEFAULT_CATALOG_URL = "https://raw.githubusercontent.com/KROFN/krofn-packs/main/catalog.json";
export const DEFAULT_RAM_MB = 4096;
export const MIN_RAM_MB = 1024;
export const MAX_RAM_MB = 24576;
