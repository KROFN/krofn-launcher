// Vanilla Minecraft + pinned loader (Fabric/Forge) + dependencies installation,
// built on @xmcl/installer 5.4.0 classic API (verified against its dist/*.d.ts).

import {
  getFabricLoaderArtifact,
  getVersionList,
  installDependenciesTask,
  installFabric,
  installForge,
  installTask,
  type MinecraftVersion,
} from "@xmcl/installer";
import { Version, type ResolvedVersion } from "@xmcl/core";
import type { Task } from "@xmcl/task";

export class GameInstallError extends Error {
  constructor(message: string, public readonly kind: "vanilla" | "loader" | "dependencies") {
    super(message);
    this.name = "GameInstallError";
  }
}

export interface EnsureGameOptions {
  minecraftDir: string;
  minecraftVersion: string;
  loaderType: "fabric" | "forge";
  loaderVersion: string;
  javaPath?: string;
  signal?: AbortSignal;
  onProgress?: (message: string, percent?: number) => void;
}

export interface EnsureGameResult {
  versionId: string;
  resolvedVersion: ResolvedVersion;
}

function taskProgressHandler(onProgress?: (message: string, percent?: number) => void) {
  return {
    onUpdate: (task: Task<unknown>) => {
      if (task.total > 0) {
        onProgress?.(task.name || "Загрузка Minecraft", Math.round((task.progress / task.total) * 100));
      }
    },
    onFailed: (_task: Task<unknown>, error: unknown) => {
      onProgress?.(`Ошибка: ${error instanceof Error ? error.message : String(error)}`);
    },
  };
}

async function findVersionMeta(minecraftVersion: string): Promise<MinecraftVersion> {
  const list = await getVersionList();
  const meta = list.versions.find((version) => version.id === minecraftVersion);
  if (!meta) {
    throw new GameInstallError(`Версия Minecraft ${minecraftVersion} не найдена в официальном списке.`, "vanilla");
  }
  return meta;
}

/**
 * Ensure the vanilla Minecraft version exists (json + jar + libraries + assets).
 * installTask re-checks existing files and downloads only what is missing/corrupt,
 * so calling it on every Play doubles as a repair pass.
 */
async function ensureVanilla(options: EnsureGameOptions): Promise<void> {
  const meta = await findVersionMeta(options.minecraftVersion);
  try {
    const task = installTask(meta, options.minecraftDir, { side: "client" });
    await task.startAndWait(taskProgressHandler(options.onProgress));
  } catch (error) {
    throw new GameInstallError(
      `Установка Minecraft ${options.minecraftVersion} не удалась: ${error instanceof Error ? error.message : String(error)}`,
      "vanilla",
    );
  }
}

async function ensureFabric(options: EnsureGameOptions): Promise<string> {
  try {
    const loaderArtifact = await getFabricLoaderArtifact(options.minecraftVersion, options.loaderVersion);
    return await installFabric(loaderArtifact, options.minecraftDir, { side: "client" });
  } catch (error) {
    throw new GameInstallError(
      `Установка Fabric ${options.loaderVersion} для ${options.minecraftVersion} не удалась: ${error instanceof Error ? error.message : String(error)}`,
      "loader",
    );
  }
}

async function ensureForge(options: EnsureGameOptions): Promise<string> {
  if (!options.javaPath) {
    throw new GameInstallError("Для установки Forge требуется путь к Java.", "loader");
  }
  try {
    return await installForge(
      { version: options.loaderVersion, mcversion: options.minecraftVersion },
      options.minecraftDir,
      {
        java: options.javaPath,
        side: "client",
        // Prefer the https maven mirror first; DEFAULT_FORGE_MAVEN is plain http.
        mavenHost: ["https://maven.minecraftforge.net"],
      },
    );
  } catch (error) {
    throw new GameInstallError(
      `Установка Forge ${options.loaderVersion} для ${options.minecraftVersion} не удалась: ${error instanceof Error ? error.message : String(error)}`,
      "loader",
    );
  }
}

export async function ensureGameReady(options: EnsureGameOptions): Promise<EnsureGameResult> {
  options.onProgress?.(`Проверка Minecraft ${options.minecraftVersion}`);

  const versionMeta = await findVersionMeta(options.minecraftVersion);
  // If the vanilla version json already exists locally, skip re-downloading it:
  // Version.parse throws MissingVersionJsonError when absent.
  let installedVersionId: string;
  try {
    await Version.parse(options.minecraftDir, options.minecraftVersion);
    installedVersionId = options.minecraftVersion;
  } catch {
    await ensureVanilla(options);
    installedVersionId = options.minecraftVersion;
  }

  if (options.loaderType === "fabric") {
    const fabricId = `fabric-loader-${options.loaderVersion}-${options.minecraftVersion}`;
    try {
      await Version.parse(options.minecraftDir, fabricId);
    } catch {
      options.onProgress?.(`Установка Fabric ${options.loaderVersion}`);
      installedVersionId = await ensureFabric(options);
    }
  } else {
    const forgeId = `${options.minecraftVersion}-forge-${options.loaderVersion}`;
    const hasForge = await hasLocalVersion(options.minecraftDir, forgeId);
    if (!hasForge) {
      options.onProgress?.(`Установка Forge ${options.loaderVersion} (может занять несколько минут)`);
      installedVersionId = await ensureForge(options);
    }
  }

  // Ensure loader-inherited libraries + assets are complete.
  try {
    const resolved = await Version.parse(options.minecraftDir, installedVersionId);
    options.onProgress?.("Проверка библиотек и ресурсов");
    const task = installDependenciesTask(resolved, { side: "client" });
    await task.startAndWait(taskProgressHandler(options.onProgress));
    return { versionId: resolved.id, resolvedVersion: resolved };
  } catch (error) {
    if (error instanceof GameInstallError) throw error;
    throw new GameInstallError(
      `Не удалось установить зависимости игры: ${error instanceof Error ? error.message : String(error)}`,
      "dependencies",
    );
  }
}

async function hasLocalVersion(minecraftDir: string, versionId: string): Promise<boolean> {
  try {
    await Version.parse(minecraftDir, versionId);
    return true;
  } catch {
    return false;
  }
}
