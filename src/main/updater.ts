// Self-update manager.
//  * Installed NSIS build: electron-updater (GitHub Releases, unsigned) with
//    explicit user consent (autoDownload = false), progress, then quitAndInstall.
//  * Portable build: GitHub Releases latest tag check + open release page.
// Disabled completely in dev (!app.isPackaged).

import { app, shell } from "electron";
import { autoUpdater } from "electron-updater";
import type { UpdateEvent } from "@shared/types";

export const GITHUB_LATEST_RELEASE_URL = "https://api.github.com/repos/KROFN/krofn-launcher/releases/latest";
const UPDATE_CHECK_DELAY_MS = 5000;
const RELEASE_FETCH_TIMEOUT_MS = 15_000;

export function compareVersions(a: string, b: string): number {
  const parse = (value: string): number[] =>
    value
      .replace(/^v/i, "")
      .split(/[.-]/)
      .map((part) => Number.parseInt(part, 10))
      .map((part) => (Number.isFinite(part) ? part : 0));
  const left = parse(a);
  const right = parse(b);
  const length = Math.max(left.length, right.length, 3);
  for (let index = 0; index < length; index++) {
    const l = left[index] ?? 0;
    const r = right[index] ?? 0;
    if (l !== r) return l > r ? 1 : -1;
  }
  return 0;
}

export class UpdateManager {
  private readonly portable: boolean;
  private readonly isPackaged: boolean;
  private releaseUrl: string | null = null;
  private checkTimer: NodeJS.Timeout | null = null;
  private downloadRequested = false;
  private listenersRegistered = false;

  constructor(
    private readonly emit: (event: UpdateEvent) => void,
    private readonly log: (line: string) => void,
  ) {
    this.isPackaged = app.isPackaged;
    this.portable = Boolean(process.env["PORTABLE_EXECUTABLE_DIR"]);
  }

  init(): void {
    if (!this.isPackaged) {
      void this.log("[updater] disabled in dev (app.isPackaged=false)");
      return;
    }
    void this.log(`[updater] init mode=${this.portable ? "portable" : "nsis"}`);
    if (!this.portable) this.initAutoUpdater();
    this.checkTimer = setTimeout(() => {
      this.checkTimer = null;
      void this.check();
    }, UPDATE_CHECK_DELAY_MS);
  }

  dispose(): void {
    if (this.checkTimer) {
      clearTimeout(this.checkTimer);
      this.checkTimer = null;
    }
  }

  private initAutoUpdater(): void {
    if (this.listenersRegistered) return;
    this.listenersRegistered = true;
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;

    autoUpdater.on("update-available", (info) => {
      void this.log(`[updater] update available: ${info.version}`);
      this.emit({ state: "available", version: info.version, portable: false });
    });
    autoUpdater.on("update-not-available", () => {
      void this.log("[updater] up to date");
    });
    autoUpdater.on("download-progress", (progress) => {
      this.emit({ state: "downloading", percent: Math.round(progress.percent) });
    });
    autoUpdater.on("update-downloaded", (info) => {
      void this.log(`[updater] downloaded ${info.version}, installing`);
      this.emit({ state: "downloaded", version: info.version });
      setImmediate(() => {
        try {
          autoUpdater.quitAndInstall(false, true);
        } catch (error) {
          void this.log(`[updater] quitAndInstall failed: ${error instanceof Error ? error.message : String(error)}`);
        }
      });
    });
    autoUpdater.on("error", (error) => {
      void this.log(`[updater] error: ${error instanceof Error ? error.message : String(error)}`);
      if (this.downloadRequested) {
        this.downloadRequested = false;
        this.emit({ state: "error", message: "Не удалось скачать обновление. Попробуйте позже." });
      }
    });
  }

  async check(): Promise<void> {
    if (!this.isPackaged) return;
    try {
      if (this.portable) {
        await this.checkPortable();
      } else {
        await autoUpdater.checkForUpdates();
      }
    } catch (error) {
      void this.log(`[updater] check failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async checkPortable(): Promise<void> {
    const response = await fetch(GITHUB_LATEST_RELEASE_URL, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "KROFN-Launcher",
      },
      signal: AbortSignal.timeout(RELEASE_FETCH_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`GitHub API HTTP ${response.status}`);
    const data = (await response.json()) as {
      tag_name?: string;
      html_url?: string;
      draft?: boolean;
      prerelease?: boolean;
    };
    if (data.draft || data.prerelease) return;
    const version = String(data.tag_name ?? "").replace(/^v/i, "").trim();
    const htmlUrl = typeof data.html_url === "string" ? data.html_url : "";
    if (!/^\d+\.\d+\.\d+/.test(version)) return;
    if (!/^https:\/\/github\.com\/KROFN\/krofn-launcher\/releases\//i.test(htmlUrl)) return;
    if (compareVersions(version, app.getVersion()) > 0) {
      this.releaseUrl = htmlUrl;
      void this.log(`[updater] portable update available: ${version}`);
      this.emit({ state: "available", version, portable: true });
    }
  }

  async startUpdate(): Promise<void> {
    if (!this.isPackaged) return;
    if (this.portable) {
      if (this.releaseUrl) await shell.openExternal(this.releaseUrl);
      return;
    }
    this.downloadRequested = true;
    try {
      await autoUpdater.downloadUpdate();
    } catch (error) {
      this.downloadRequested = false;
      void this.log(`[updater] download failed: ${error instanceof Error ? error.message : String(error)}`);
      this.emit({ state: "error", message: "Не удалось скачать обновление. Попробуйте позже." });
    }
  }
}
