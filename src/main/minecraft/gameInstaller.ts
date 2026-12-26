// Vanilla Minecraft + pinned loader (Fabric/Forge) + dependencies installation,
// built on @xmcl/installer 5.4.0 classic API (verified against its dist/*.d.ts).
//
// Reliability: installs are idempotent (existing files are re-validated and
// skipped), so every install task is retried with backoff — a flaky network
// must not fail the whole Play. Concurrent connections are bounded via a
// shared undici Agent because the default aggressive parallelism amplifies
// transient network failures.

import { Agent } from "undici";
import { resolveAgent } from "@xmcl/file-transfer";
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

const INSTALL_ATTEMPTS = 6;
const INSTALL_RETRY_BASE_DELAY_MS = 2500;
/** Bounded socket pool: fewer parallel connections, far fewer transient failures. */
const DOWNLOAD_DISPATCHER = new Agent({ connections: 8 });
const BOUNDED_DOWNLOAD_AGENT = resolveAgent({ dispatcher: DOWNLOAD_DISPATCHER });

export interface EnsureGameOptions {
  minecraftDir: string;
  minecraftVersion: string;
  loaderType: "fabric" | "forge";
  loaderVersion: string;
  javaPath?: string;
  signal?: AbortSignal;
  /** Force loader re-installation and dependency re-verification. */
  repair?: boolean;
  onProgress?: (message: string, percent?: number) => void;
}

export interface EnsureGameResult {
  versionId: string;
  resolvedVersion: ResolvedVersion;
}

function describeTaskError(error: unknown): string {
  if (error instanceof Error && "errors" in error && Array.isArray((error as { errors?: unknown[] }).errors)) {
    const nested = (error as { errors: unknown[] }).errors
      .map((item) => (item instanceof Error ? item.message : String(item)))
      .slice(0, 3)
      .join("; ");
    return `${error.message} (${nested})`;
  }
  return error instanceof Error ? error.message : String(error);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runWithRetries<T>(
  label: string,
  startTask: () => Task<T>,
  options: EnsureGameOptions,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= INSTALL_ATTEMPTS; attempt++) {
    try {
      const task = startTask();
      return await task.startAndWait({
        onUpdate: (t) => {
          if (t.total > 0) {
            options.onProgress?.(label, Math.round((t.progress / t.total) * 100));
          }
        },
      });
    } catch (error) {
      lastError = error;
      if (options.signal?.aborted) {
        throw new GameInstallError(`${label}: операция отменена.`, "vanilla");
      }
      if (attempt < INSTALL_ATTEMPTS) {
        options.onProgress?.(`${label}: сбой загрузки, повтор ${attempt}/${INSTALL_ATTEMPTS - 1}`);
        await delay(INSTALL_RETRY_BASE_DELAY_MS * attempt);
      }
    }
  }
  throw new GameInstallError(
    `${label}: не удалось после ${INSTALL_ATTEMPTS} попыток. Последняя ошибка: ${describeTaskError(lastError)}`,
    "vanilla",
  );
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
    await runWithRetries(
      `Установка Minecraft ${options.minecraftVersion}`,
      () => installTask(meta, options.minecraftDir, { side: "client", agent: BOUNDED_DOWNLOAD_AGENT }),
      options,
    );
  } catch (error) {
    if (error instanceof GameInstallError) throw error;
    throw new GameInstallError(
      `Установка Minecraft ${options.minecraftVersion} не удалась: ${describeTaskError(error)}`,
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
      `Установка Fabric ${options.loaderVersion} для ${options.minecraftVersion} не удалась: ${describeTaskError(error)}`,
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
        agent: BOUNDED_DOWNLOAD_AGENT,
      },
    );
  } catch (error) {
    throw new GameInstallError(
      `Установка Forge ${options.loaderVersion} для ${options.minecraftVersion} не удалась: ${describeTaskError(error)}`,
      "loader",
    );
  }
}

export async function ensureGameReady(options: EnsureGameOptions): Promise<EnsureGameResult> {
  options.onProgress?.(`Проверка Minecraft ${options.minecraftVersion}`);

  // Always run the idempotent vanilla install (json + client jar + libraries +
  // assets): it re-validates checksums of existing files and downloads only
  // what is missing or corrupted — a repair pass on every Play.
  await ensureVanilla(options);
  let installedVersionId = options.minecraftVersion;

  if (options.loaderType === "fabric") {
    // XMCL's installFabric returns ids like "1.21.1-fabric0.16.9" (and older
    // releases used "fabric-loader-0.16.9-1.21.1") — accept both spellings
    // so an already-installed loader is not reinstalled on every Play.
    const fabricIds = [
      `${options.minecraftVersion}-fabric${options.loaderVersion}`,
      `fabric-loader-${options.loaderVersion}-${options.minecraftVersion}`,
    ];
    const existing = await findExistingVersion(options.minecraftDir, fabricIds);
    if (existing && !options.repair) {
      installedVersionId = existing;
    } else {
      options.onProgress?.(options.repair ? `Проверка Fabric ${options.loaderVersion}` : `Установка Fabric ${options.loaderVersion}`);
      installedVersionId = await ensureFabric(options);
    }
  } else {
    const forgeId = `${options.minecraftVersion}-forge-${options.loaderVersion}`;
    const hasForge = await hasLocalVersion(options.minecraftDir, forgeId);
    if (hasForge && !options.repair) {
      installedVersionId = forgeId;
    } else {
      options.onProgress?.(`${options.repair ? "Проверка" : "Установка"} Forge ${options.loaderVersion} (может занять несколько минут)`);
      installedVersionId = await ensureForge(options);
    }
  }

  // Ensure loader-inherited libraries + assets are complete.
  try {
    const resolved = await Version.parse(options.minecraftDir, installedVersionId);
    options.onProgress?.("Проверка библиотек и ресурсов");
    await runWithRetries("Загрузка библиотек и ресурсов", () => {
      return installDependenciesTask(resolved, { side: "client", agent: BOUNDED_DOWNLOAD_AGENT });
    }, options);
    return { versionId: resolved.id, resolvedVersion: resolved };
  } catch (error) {
    if (error instanceof GameInstallError) throw error;
    throw new GameInstallError(
      `Не удалось установить зависимости игры: ${describeTaskError(error)}`,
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

async function findExistingVersion(minecraftDir: string, versionIds: readonly string[]): Promise<string | undefined> {
  for (const versionId of versionIds) {
    if (await hasLocalVersion(minecraftDir, versionId)) {
      return versionId;
    }
  }
  return undefined;
}
