// LauncherOrchestrator: the Play pipeline + progress/game-state broadcasting.
//
// Play flow (ARCHITECTURE.md §6):
//   validate settings -> load pack (catalog w/ cache fallback) -> fetch+validate
//   manifest v2 -> ensure Java -> ensure Minecraft/loader -> sync pack files
//   (plan -> verified download -> transactional apply -> verify) -> launch.

import { mkdir, writeFile, appendFile } from "node:fs/promises";
import path from "node:path";
import { shell } from "electron";
import {
  isValidNickname,
  type Catalog,
  type CatalogFetchInfo,
  type GameState,
  type PlayResult,
  type ProgressEvent,
  type Settings,
} from "@shared/types";
import { fetchCatalog, describeCatalogFailure } from "./catalog";
import { getLauncherPaths, instanceDirs, type LauncherPaths } from "./paths";
import { buildOfflineProfile, loadSettings, saveSettings } from "./settings";
import { parsePackManifest, type PackManifestV2 } from "./sync/manifest";
import { syncInstance, readInstanceState } from "./sync/syncEngine";
import { ensureGameReady } from "./minecraft/gameInstaller";
import { ensureJava } from "./minecraft/javaManager";
import { launchGame, type LaunchedGame } from "./minecraft/gameLauncher";

const MANIFEST_MAX_BYTES = 8 * 1024 * 1024;

export type Broadcast = (event: { channel: "progress"; data: ProgressEvent } | { channel: "game"; data: GameState }) => void;

export class OrchestratorError extends Error {
  constructor(message: string, public readonly kind: "settings" | "catalog" | "manifest" | "running" | "cancelled" | "internal") {
    super(message);
    this.name = "OrchestratorError";
  }
}

interface RunningGame {
  proc: LaunchedGame["process"];
  watcher: LaunchedGame["watcher"];
  packId: string;
}

export class LauncherOrchestrator {
  private readonly paths: LauncherPaths;
  private readonly broadcast: Broadcast;
  private readonly running = new Map<string, RunningGame>();
  private playAbort: AbortController | null = null;
  private playBusy = false;

  constructor(broadcast: Broadcast, paths?: LauncherPaths) {
    this.broadcast = broadcast;
    this.paths = paths ?? getLauncherPaths();
  }

  // ---------------------------------------------------------------- events

  private progress(event: ProgressEvent): void {
    this.broadcast({ channel: "progress", data: event });
    void this.log(`[progress] ${event.phase} ${event.message}${event.percent !== undefined ? ` (${event.percent}%)` : ""}${event.bytes ? ` ${event.bytes}` : ""}`);
  }

  private game(state: GameState): void {
    this.broadcast({ channel: "game", data: state });
    void this.log(`[game] ${JSON.stringify(state)}`);
  }

  // ---------------------------------------------------------------- logging

  private logFilePath(): string {
    const now = new Date();
    const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
    return path.join(this.paths.logsDir, `launcher-${stamp}.log`);
  }

  async log(line: string): Promise<void> {
    try {
      const file = this.logFilePath();
      await mkdir(this.paths.logsDir, { recursive: true });
      await appendFile(file, `${new Date().toISOString()} ${line}\n`, "utf8");
    } catch {
      // Logging must never crash the launcher.
    }
  }

  // ---------------------------------------------------------------- settings

  async getSettings(): Promise<Settings> {
    return loadSettings(this.paths.settingsPath);
  }

  async updateSettings(patch: Partial<Settings>): Promise<Settings> {
    const saved = await saveSettings(this.paths.settingsPath, patch);
    return saved;
  }

  // ---------------------------------------------------------------- catalog

  async getCatalog(): Promise<{ catalog: Catalog | null; info: CatalogFetchInfo }> {
    const settings = await loadSettings(this.paths.settingsPath);
    try {
      const result = await fetchCatalog({
        url: settings.catalogUrl,
        cachePath: this.paths.catalogCachePath,
      });
      if (result.info.source === "cache" && result.info.failure) {
        void this.log(
          `[catalog] refresh failed (${result.info.failure.kind}); serving cached copy from ${result.info.fetchedAt ?? "unknown"}`,
        );
      }
      return result;
    } catch (error) {
      const failure = describeCatalogFailure(error);
      void this.log(`[catalog] failed: ${failure.kind}: ${failure.message}`);
      return { catalog: null, info: { source: "none", url: settings.catalogUrl, failure } };
    }
  }

  async getPackStatus(packId: string): Promise<{
    installedVersion: string | null;
    installedAt: string | null;
    running: boolean;
  }> {
    const { gameDir } = instanceDirs(this.paths, packId);
    const state = await readInstanceState(gameDir);
    return {
      installedVersion: state?.packVersion ?? null,
      installedAt: state?.appliedAt ?? null,
      running: this.running.has(packId),
    };
  }

  // ---------------------------------------------------------------- play

  async play(packId: string, options: { repair?: boolean } = {}): Promise<PlayResult> {
    if (this.playBusy) {
      throw new OrchestratorError("Уже выполняется другая операция. Дождитесь завершения.", "running");
    }
    this.playBusy = true;
    this.playAbort = new AbortController();
    const signal = this.playAbort.signal;

    try {
      const settings = await loadSettings(this.paths.settingsPath);
      if (!isValidNickname(settings.nickname)) {
        throw new OrchestratorError("Введите корректный ник (3–16 символов: латиница, цифры, _).", "settings");
      }
      if (this.running.has(packId)) {
        throw new OrchestratorError("Игра уже запущена в этой сборке.", "running");
      }

      // 1) Catalog.
      this.game({ state: "checking" });
      this.progress({ phase: "catalog", message: "Загрузка каталога сборок" });
      const { catalog, info } = await this.getCatalog();
      if (!catalog) {
        // The failure payload already explains *what* failed (404 / network /
        // bad JSON / validation) with the URL — do not flatten it to "check
        // your internet".
        throw new OrchestratorError(
          info.failure?.message ?? `Каталог сборок недоступен: ${info.url}.`,
          "catalog",
        );
      }
      void info;
      const pack = catalog.packs.find((entry) => entry.id === packId);
      if (!pack) {
        throw new OrchestratorError(`Сборка "${packId}" не найдена в каталоге.`, "catalog");
      }

      // 2) Manifest v2 (fetched once; validated; raw text hashed by the sync engine).
      this.progress({ phase: "prepare", message: `Проверка манифеста сборки ${pack.name}`, packId });
      const manifestRaw = await this.fetchText(pack.manifestUrl, signal);
      const manifest = this.validateManifest(manifestRaw, pack.id);

      // 3) Java.
      this.game({ state: "installing", packId });
      const java = await ensureJava({
        javaDir: this.paths.javaDir,
        requiredMajor: manifest.pack.javaMajor,
        signal,
        onProgress: (message, percent) => this.progress({ phase: "java", message, percent, packId }),
      });
      this.progress({ phase: "java", message: `Java готова: ${java.version}`, packId });

      // 4) Minecraft + loader.
      const { versionId } = await ensureGameReady({
        minecraftDir: this.paths.minecraftDir,
        minecraftVersion: manifest.pack.minecraftVersion,
        loaderType: manifest.pack.loader.type,
        loaderVersion: manifest.pack.loader.version,
        javaPath: java.javaPath,
        onProgress: (message, percent) => this.progress({ phase: "minecraft", message, percent, packId }),
      });

      // 5) Pack files sync (safe transactional apply).
      const { gameDir } = instanceDirs(this.paths, packId);
      await syncInstance({
        gameDir,
        manifestRaw,
        manifest,
        cacheRoot: this.paths.cacheDir,
        versionId,
        signal,
        onDownloadProgress: (progress) => {
          const total = this.formatBytes(progress.bytesTotal);
          const fetched = this.formatBytes(progress.bytesFetched);
          this.progress({
            phase: "sync",
            message: `${path.basename(progress.path)}: ${fetched} / ${total}`,
            bytes: `${fetched} / ${total}`,
            percent: progress.bytesTotal > 0 ? Math.min(100, Math.round((progress.bytesFetched / progress.bytesTotal) * 100)) : undefined,
            packId,
          });
        },
        onStage: (stage, message) => {
          this.progress({ phase: "sync", message, packId });
        },
      });

      // 6) Launch.
      this.game({ state: "launching", packId });
      this.progress({ phase: "launch", message: "Запуск Minecraft", packId });
      const profile = buildOfflineProfile(settings.nickname);
      const launched = await launchGame({
        minecraftDir: this.paths.minecraftDir,
        gameDir,
        versionId,
        javaPath: java.javaPath,
        profile,
        maxMemoryMb: settings.ramMb,
      });
      this.running.set(packId, { proc: launched.process, watcher: launched.watcher, packId });
      this.game({ state: "running", packId, pid: launched.pid });
      this.progress({ phase: "done", message: "Minecraft запущен", packId });

      launched.watcher.on("minecraft-exit", (event) => {
        this.running.delete(packId);
        const crashed = event.code !== 0;
        this.game({ state: "stopped", packId, code: event.code, crashed });
      });
      launched.watcher.on("error", (error) => {
        this.running.delete(packId);
        void this.log(`[launch] process error: ${error instanceof Error ? error.message : String(error)}`);
        this.game({ state: "stopped", packId, code: null, crashed: true });
      });

      return { packId, versionId, pid: launched.pid };
    } catch (error) {
      if ((error as Error)?.name === "AbortError" || (error as Error)?.message?.includes("cancelled")) {
        this.game({ state: "idle" });
        throw new OrchestratorError("Операция отменена.", "cancelled");
      }
      const message = error instanceof Error ? error.message : String(error);
      void this.log(`[play] failed: ${message}`);
      this.game({ state: "error", message, packId });
      throw error;
    } finally {
      this.playBusy = false;
      this.playAbort = null;
    }
  }

  async cancelPlay(): Promise<boolean> {
    if (this.playAbort) {
      this.playAbort.abort();
      return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- helpers

  private validateManifest(raw: string, expectedPackId: string): PackManifestV2 {
    const result = parsePackManifest(raw, { expectedPackId });
    if (!result.ok || !result.manifest) {
      const first = result.issues[0];
      throw new OrchestratorError(
        `Манифест сборки не прошёл проверку: ${first ? `${first.message}` : "неизвестная ошибка"}`,
        "manifest",
      );
    }
    return result.manifest;
  }

  private async fetchText(url: string, signal: AbortSignal): Promise<string> {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new OrchestratorError(`Некорректный URL: ${url}`, "manifest");
    }
    if (parsed.protocol !== "https:") {
      throw new OrchestratorError("Манифест должен загружаться по https://", "manifest");
    }
    const response = await fetch(parsed, { signal, redirect: "follow" });
    if (response.url && new URL(response.url).protocol !== "https:") {
      throw new OrchestratorError("Манифест был перенаправлен на не-https адрес.", "manifest");
    }
    if (!response.ok) {
      throw new OrchestratorError(`Не удалось скачать манифест: HTTP ${response.status}`, "manifest");
    }
    const text = await response.text();
    if (text.length > MANIFEST_MAX_BYTES) {
      throw new OrchestratorError("Манифест слишком большой.", "manifest");
    }
    return text;
  }

  private formatBytes(bytes: number): string {
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${bytes} B`;
  }

  async openLogs(): Promise<void> {
    await mkdir(this.paths.logsDir, { recursive: true });
    await shell.openPath(this.paths.logsDir);
  }

  async openDataFolder(): Promise<void> {
    await mkdir(this.paths.root, { recursive: true });
    await shell.openPath(this.paths.root);
  }

  async getDiagnostics(): Promise<{
    appVersion: string;
    electronVersion: string;
    dataDir: string;
    catalogUrl: string;
  }> {
    const settings = await loadSettings(this.paths.settingsPath);
    const { app } = await import("electron");
    return {
      appVersion: app.getVersion(),
      electronVersion: process.versions.electron ?? "",
      dataDir: this.paths.root,
      catalogUrl: settings.catalogUrl,
    };
  }

  async openInstanceFolder(packId: string): Promise<void> {
    const { instanceDir } = instanceDirs(this.paths, packId);
    await mkdir(instanceDir, { recursive: true });
    await shell.openPath(instanceDir);
  }

  isRunning(packId: string): boolean {
    return this.running.has(packId);
  }

  async writeDebugInfo(): Promise<void> {
    const file = path.join(this.paths.logsDir, "paths.txt");
    await mkdir(this.paths.logsDir, { recursive: true });
    await writeFile(file, JSON.stringify(this.paths, null, 2), "utf8");
  }
}
