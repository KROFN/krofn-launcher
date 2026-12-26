// LauncherOrchestrator: the Play pipeline + progress/game-state broadcasting.
//
// Play flow (ARCHITECTURE.md §6):
//   validate settings -> load pack (catalog w/ cache fallback) -> fetch+validate
//   manifest v2 -> ensure Java -> ensure Minecraft/loader -> sync pack files
//   (plan -> verified download -> transactional apply -> verify) -> launch.

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { app, clipboard, shell } from "electron";
import {
  isValidNickname,
  isValidPackId,
  type Catalog,
  type CatalogFetchInfo,
  type CrashEvent,
  type DiagnosticsResult,
  type GameState,
  type PlayResult,
  type ProgressEvent,
  type Settings,
  type UpdateEvent,
} from "@shared/types";
import { fetchCatalog, describeCatalogFailure } from "./catalog";
import { getLauncherPaths, instanceDirs, assertValidPackId, type LauncherPaths } from "./paths";
import { buildOfflineProfile, loadSettings, saveSettings } from "./settings";
import { parsePackManifest, type PackManifestV2 } from "./sync/manifest";
import { syncInstance, readInstanceState } from "./sync/syncEngine";
import { ensureGameReady } from "./minecraft/gameInstaller";
import { ensureJava } from "./minecraft/javaManager";
import { launchGame, type LaunchedGame } from "./minecraft/gameLauncher";
import { inspectRunningLock, removeRunningLock, runningLockPath, writeRunningLock } from "./minecraft/runningLock";
import { appendLogWithRotation } from "./logFile";
import {
  DEFAULT_HTTP_ATTEMPTS,
  DEFAULT_HTTP_TIMEOUT_MS,
  createAttemptSignal,
  delay,
  errorMessage,
  isTransientHttpStatus,
  retryDelayMs,
} from "./http";
import { collectDiagnosticsReport, findNewestCrashReport, shareDiagnostics } from "./diagnostics";

const MANIFEST_MAX_BYTES = 8 * 1024 * 1024;
const EARLY_EXIT_WINDOW_MS = 20_000;

export type Broadcast = (
  event:
    | { channel: "progress"; data: ProgressEvent }
    | { channel: "game"; data: GameState }
    | { channel: "crash"; data: CrashEvent }
    | { channel: "update"; data: UpdateEvent },
) => void;

export class OrchestratorError extends Error {
  constructor(
    message: string,
    public readonly kind: "settings" | "catalog" | "manifest" | "running" | "cancelled" | "internal",
  ) {
    super(message);
    this.name = "OrchestratorError";
  }
}

interface RunningGame {
  proc: LaunchedGame["process"];
  watcher: LaunchedGame["watcher"];
  packId: string;
  startedAt: number;
}

interface LaunchInfo {
  javaPath: string;
  javaVersion: string;
  exitCode: number | null;
}

export class LauncherOrchestrator {
  private readonly paths: LauncherPaths;
  private readonly broadcast: Broadcast;
  private readonly running = new Map<string, RunningGame>();
  private readonly lastLaunchInfo = new Map<string, LaunchInfo>();
  private playAbort: AbortController | null = null;
  private playBusy = false;
  private logChain: Promise<void> = Promise.resolve();
  private lastCrashPackId: string | null = null;

  constructor(broadcast: Broadcast, paths?: LauncherPaths) {
    this.broadcast = broadcast;
    this.paths = paths ?? getLauncherPaths();
  }

  // ---------------------------------------------------------------- events

  private progress(event: ProgressEvent): void {
    this.broadcast({ channel: "progress", data: event });
    void this.log(
      `[progress] ${event.phase} ${event.message}${event.percent !== undefined ? ` (${event.percent}%)` : ""}${event.bytes ? ` ${event.bytes}` : ""}`,
    );
  }

  private game(state: GameState): void {
    this.broadcast({ channel: "game", data: state });
    void this.log(`[game] ${JSON.stringify(state)}`);
  }

  private crash(event: CrashEvent): void {
    this.broadcast({ channel: "crash", data: event });
    void this.log(`[crash] ${JSON.stringify(event)}`);
  }

  // ---------------------------------------------------------------- logging

  async log(line: string): Promise<void> {
    const entry = `${new Date().toISOString()} ${line}\n`;
    this.logChain = this.logChain
      .then(() => appendLogWithRotation(this.paths.logsDir, entry))
      .catch(() => undefined);
    await this.logChain;
  }

  // ---------------------------------------------------------------- settings

  private loadSettingsSafe(): Promise<Settings> {
    return loadSettings(this.paths.settingsPath, {
      onCorrupt: (message) => void this.log(`[settings] ВНИМАНИЕ: ${message}`),
    });
  }

  async getSettings(): Promise<Settings> {
    return this.loadSettingsSafe();
  }

  async updateSettings(patch: Partial<Settings>): Promise<Settings> {
    const saved = await saveSettings(this.paths.settingsPath, patch, {
      onCorrupt: (message) => void this.log(`[settings] ВНИМАНИЕ: ${message}`),
    });
    return saved;
  }

  // ---------------------------------------------------------------- catalog

  async getCatalog(): Promise<{ catalog: Catalog | null; info: CatalogFetchInfo }> {
    const settings = await this.loadSettingsSafe();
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
    assertValidPackId(packId);
    const { instanceDir, gameDir } = instanceDirs(this.paths, packId);
    const state = await readInstanceState(gameDir);
    const lock = await inspectRunningLock(runningLockPath(instanceDir));
    return {
      installedVersion: state?.packVersion ?? null,
      installedAt: state?.appliedAt ?? null,
      running: this.running.has(packId) || lock.running,
    };
  }

  // ---------------------------------------------------------------- play

  async play(packId: string, options: { repair?: boolean } = {}): Promise<PlayResult> {
    assertValidPackId(packId);
    const repair = options.repair === true;
    if (this.playBusy) {
      throw new OrchestratorError("Уже выполняется другая операция. Дождитесь завершения.", "running");
    }
    this.playBusy = true;
    this.playAbort = new AbortController();
    const signal = this.playAbort.signal;

    try {
      const settings = await this.loadSettingsSafe();
      if (!isValidNickname(settings.nickname)) {
        throw new OrchestratorError("Введите корректный ник (3–16 символов: латиница, цифры, _).", "settings");
      }

      const { instanceDir, gameDir } = instanceDirs(this.paths, packId);
      const lockPath = runningLockPath(instanceDir);
      if (this.running.has(packId) || (await inspectRunningLock(lockPath)).running) {
        throw new OrchestratorError("Игра уже запущена для этой сборки.", "running");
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
      this.progress({
        phase: "prepare",
        message: repair ? `Проверка и восстановление сборки ${pack.name}` : `Проверка манифеста сборки ${pack.name}`,
        packId,
      });
      const manifestRaw = await this.fetchText(pack.manifestUrl, signal);
      const manifest = this.validateManifest(manifestRaw, pack.id);

      // 3) Java.
      this.game({ state: "installing", packId });
      const java = await ensureJava({
        javaDir: this.paths.javaDir,
        requiredMajor: manifest.pack.javaMajor,
        signal,
        repair,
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
        repair,
        onProgress: (message, percent) => this.progress({ phase: "minecraft", message, percent, packId }),
      });

      // 5) Pack files sync (safe transactional apply).
      await syncInstance({
        gameDir,
        manifestRaw,
        manifest,
        cacheRoot: this.paths.cacheDir,
        versionId,
        signal,
        repair,
        onDownloadProgress: (progress) => {
          const total = this.formatBytes(progress.bytesTotal);
          const fetched = this.formatBytes(progress.bytesFetched);
          this.progress({
            phase: "sync",
            message: `${path.basename(progress.path)}: ${fetched} / ${total}`,
            bytes: `${fetched} / ${total}`,
            percent:
              progress.bytesTotal > 0 ? Math.min(100, Math.round((progress.bytesFetched / progress.bytesTotal) * 100)) : undefined,
            packId,
          });
        },
        onStage: (_stage, message) => {
          this.progress({ phase: "sync", message, packId });
        },
      });

      // 6) Launch.
      this.game({ state: "launching", packId });
      this.progress({ phase: "launch", message: "Запуск Minecraft", packId });
      const profile = buildOfflineProfile(settings.nickname);
      const launchedAt = Date.now();
      const launched = await launchGame({
        minecraftDir: this.paths.minecraftDir,
        gameDir,
        versionId,
        javaPath: java.javaPath,
        profile,
        maxMemoryMb: settings.ramMb,
      });
      try {
        await writeRunningLock(lockPath, { pid: launched.pid, startedAt: new Date(launchedAt).toISOString(), packId });
      } catch (lockError) {
        void this.log(`[lock] failed to write ${lockPath}: ${errorMessage(lockError)}`);
      }
      this.running.set(packId, { proc: launched.process, watcher: launched.watcher, packId, startedAt: launchedAt });
      this.lastLaunchInfo.set(packId, { javaPath: java.javaPath, javaVersion: java.version, exitCode: null });
      this.game({ state: "running", packId, pid: launched.pid });
      this.progress({ phase: "done", message: "Minecraft запущен", packId });

      launched.watcher.on("minecraft-exit", (event) => {
        void this.handleGameExit(packId, event.code ?? null, launchedAt, lockPath, gameDir);
      });
      launched.watcher.on("error", (error) => {
        void this.handleGameProcessError(packId, error, lockPath);
      });

      return { packId, versionId, pid: launched.pid };
    } catch (error) {
      const cancelled =
        (error as Error)?.name === "AbortError" ||
        (error instanceof OrchestratorError && error.kind === "cancelled") ||
        Boolean((error as Error)?.message?.includes("cancelled"));
      if (cancelled) {
        this.game({ state: "idle" });
        throw new OrchestratorError("Операция отменена.", "cancelled");
      }
      const message = errorMessage(error);
      void this.log(`[play] failed: ${message}`);
      this.game({ state: "error", message, packId });
      throw error;
    } finally {
      this.playBusy = false;
      this.playAbort = null;
    }
  }

  private async handleGameExit(
    packId: string,
    code: number | null,
    launchedAt: number,
    lockPath: string,
    gameDir: string,
  ): Promise<void> {
    this.running.delete(packId);
    await removeRunningLock(lockPath);
    const info = this.lastLaunchInfo.get(packId);
    if (info) info.exitCode = code;

    let crashed = code !== 0;
    let reason: CrashEvent["reason"] = "exit_code";
    if (!crashed && Date.now() - launchedAt <= EARLY_EXIT_WINDOW_MS) {
      const crashReport = await findNewestCrashReport(gameDir);
      if (crashReport && crashReport.mtimeMs >= launchedAt - 1000) {
        crashed = true;
        reason = "crash_report";
      }
    }

    this.game({ state: "stopped", packId, code, crashed });
    if (crashed) {
      this.lastCrashPackId = packId;
      this.crash({ packId, code, reason });
    }
  }

  private async handleGameProcessError(packId: string, error: unknown, lockPath: string): Promise<void> {
    this.running.delete(packId);
    await removeRunningLock(lockPath);
    const info = this.lastLaunchInfo.get(packId);
    if (info) info.exitCode = null;
    void this.log(`[launch] process error: ${errorMessage(error)}`);
    this.game({ state: "stopped", packId, code: null, crashed: true });
    this.lastCrashPackId = packId;
    this.crash({ packId, code: null, reason: "process_error" });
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

    const attempts = DEFAULT_HTTP_ATTEMPTS;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      if (signal.aborted) throw new OrchestratorError("Операция отменена.", "cancelled");
      let response: Response;
      try {
        response = await fetch(parsed, {
          signal: createAttemptSignal(signal, DEFAULT_HTTP_TIMEOUT_MS),
          redirect: "follow",
        });
      } catch (error) {
        if (signal.aborted) throw new OrchestratorError("Операция отменена.", "cancelled");
        if (attempt < attempts) {
          await delay(retryDelayMs(attempt));
          continue;
        }
        throw new OrchestratorError(`Не удалось скачать манифест: ${errorMessage(error)}`, "manifest");
      }
      if (response.url && new URL(response.url).protocol !== "https:") {
        throw new OrchestratorError("Манифест был перенаправлен на не-https адрес.", "manifest");
      }
      if (!response.ok) {
        const httpError = new OrchestratorError(`Не удалось скачать манифест: HTTP ${response.status}`, "manifest");
        if (isTransientHttpStatus(response.status) && attempt < attempts) {
          await delay(retryDelayMs(attempt));
          continue;
        }
        throw httpError;
      }
      let text: string;
      try {
        text = await response.text();
      } catch (error) {
        if (signal.aborted) throw new OrchestratorError("Операция отменена.", "cancelled");
        if (attempt < attempts) {
          await delay(retryDelayMs(attempt));
          continue;
        }
        throw new OrchestratorError(`Не удалось прочитать манифест: ${errorMessage(error)}`, "manifest");
      }
      if (text.length > MANIFEST_MAX_BYTES) {
        throw new OrchestratorError("Манифест слишком большой.", "manifest");
      }
      return text;
    }
    throw new OrchestratorError("Не удалось скачать манифест.", "manifest");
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
    const settings = await this.loadSettingsSafe();
    return {
      appVersion: app.getVersion(),
      electronVersion: process.versions.electron ?? "",
      dataDir: this.paths.root,
      catalogUrl: settings.catalogUrl,
    };
  }

  /** Collect a redacted diagnostic report and share it via mclo.gs (or a local file fallback). */
  async collectLogs(packIdArg?: string): Promise<DiagnosticsResult> {
    if (packIdArg !== undefined) assertValidPackId(packIdArg);
    const settings = await this.loadSettingsSafe();
    const candidatePackId = packIdArg ?? this.lastCrashPackId ?? settings.selectedPackId ?? "unknown";
    const packId = isValidPackId(candidatePackId) ? candidatePackId : "unknown";
    const gameDir =
      packId !== "unknown" ? instanceDirs(this.paths, packId).gameDir : path.join(this.paths.instancesDir, "_unknown");
    const launchInfo = this.lastLaunchInfo.get(packId);
    const content = await collectDiagnosticsReport({
      launcherVersion: app.getVersion(),
      packId,
      gameDir,
      logsDir: this.paths.logsDir,
      javaPath: launchInfo?.javaPath ?? null,
      javaVersion: launchInfo?.javaVersion ?? null,
      exitCode: launchInfo?.exitCode ?? null,
    });
    let desktopDir: string;
    try {
      desktopDir = app.getPath("desktop");
    } catch {
      desktopDir = this.paths.logsDir;
    }
    return shareDiagnostics({
      content,
      packId,
      launcherVersion: app.getVersion(),
      exitCode: launchInfo?.exitCode ?? null,
      desktopDir,
      logsDir: this.paths.logsDir,
      clipboardWrite: (text) => clipboard.writeText(text),
      revealFile: (filePath) => shell.showItemInFolder(filePath),
    });
  }

  async openInstanceFolder(packId: string): Promise<void> {
    assertValidPackId(packId);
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
