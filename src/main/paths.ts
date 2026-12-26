// Local app directory layout: %LOCALAPPDATA%/KrofnLauncher on Windows.
// Deliberately NOT roaming %APPDATA% and NOT the shared .minecraft.

import path from "node:path";
import { PACK_ID_PATTERN, isValidPackId } from "@shared/types";

export interface LauncherPaths {
  root: string;
  instancesDir: string;
  minecraftDir: string;
  javaDir: string;
  cacheDir: string;
  logsDir: string;
  settingsPath: string;
  catalogCachePath: string;
}

const APP_DIR_NAME = "KrofnLauncher";

/**
 * Resolve the launcher data root: %LOCALAPPDATA%/KrofnLauncher on Windows.
 * The optional override is used by tests and by --data-dir.
 */
export function getLauncherPaths(userDataDir?: string): LauncherPaths {
  const root = userDataDir ?? path.join(resolveLocalAppData(), APP_DIR_NAME);
  return {
    root,
    instancesDir: path.join(root, "instances"),
    minecraftDir: path.join(root, "minecraft"),
    javaDir: path.join(root, "java"),
    cacheDir: path.join(root, "cache"),
    logsDir: path.join(root, "logs"),
    settingsPath: path.join(root, "settings.json"),
    catalogCachePath: path.join(root, "catalog-cache.json"),
  };
}

function resolveLocalAppData(): string {
  const localAppData = process.env["LOCALAPPDATA"];
  if (process.platform === "win32" && localAppData) {
    return localAppData;
  }
  // Non-Windows dev fallback.
  return path.join(process.env["HOME"] ?? process.cwd(), ".local", "share");
}

export class InvalidPackIdError extends Error {
  constructor(public readonly packId: unknown) {
    super(`Некорректный идентификатор сборки: ${String(packId)}.`);
    this.name = "InvalidPackIdError";
  }
}

/** Throws unless `packId` matches the strict pattern and cannot escape instancesDir. */
export function assertValidPackId(packId: unknown): asserts packId is string {
  if (!isValidPackId(packId) || !PACK_ID_PATTERN.test(packId)) {
    throw new InvalidPackIdError(packId);
  }
}

export function instanceDirs(paths: LauncherPaths, packId: string): { instanceDir: string; gameDir: string } {
  assertValidPackId(packId);
  const instanceDir = path.resolve(paths.instancesDir, packId);
  const relative = path.relative(path.resolve(paths.instancesDir), instanceDir);
  if (relative.length === 0 || relative.startsWith("..") || path.isAbsolute(relative) || relative.includes(path.sep)) {
    throw new InvalidPackIdError(packId);
  }
  const gameDir = path.join(instanceDir, "game");
  return { instanceDir, gameDir };
}
