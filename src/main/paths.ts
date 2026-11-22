// Local app directory layout: %LOCALAPPDATA%/KrofnLauncher on Windows.
// Deliberately NOT roaming %APPDATA% and NOT the shared .minecraft.

import path from "node:path";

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

export function instanceDirs(paths: LauncherPaths, packId: string): { instanceDir: string; gameDir: string } {
  const instanceDir = path.join(paths.instancesDir, packId);
  const gameDir = path.join(instanceDir, "game");
  return { instanceDir, gameDir };
}
