// Top-level pack sync: plan -> verified download -> transactional apply -> verify -> state.

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import path from "node:path";
import { createTargetJail, type TargetJail } from "./pathJail";
import { buildPlan, type SyncPlan } from "./planner";
import { ensureFilesInVerifiedCache, type Downloader, type DownloadProgress } from "./verifiedCache";
import { createTransaction, markTransaction, recordBackup, recordCreatedFile, recordOperation, recordQuarantine } from "./transaction";
import { backupFileForReplace, copyVerifiedFileIntoPlace, quarantineFile, removeCreatedFile, restoreBackup } from "./mutation";
import { verifyFinalManifestState } from "./finalVerification";

export interface InstanceState {
  packId: string;
  packVersion: string;
  minecraftVersion: string;
  loaderType: string;
  loaderVersion: string;
  /** Launchable version id in the shared minecraft root, e.g. "fabric-loader-0.16.14-1.21.1". */
  versionId: string;
  javaMajor: number;
  manifestSha512: string;
  appliedAt: string;
  disabledFiles: string[];
}

export interface SyncOptions {
  gameDir: string;
  manifestRaw: string;
  manifest: import("./manifest").PackManifestV2;
  cacheRoot: string;
  versionId: string;
  signal?: AbortSignal;
  /** Force full re-verification and restore seed-if-missing files from the pack. */
  repair?: boolean;
  downloader?: Downloader;
  onDownloadProgress?: (progress: DownloadProgress) => void;
  onStage?: (stage: "plan" | "download" | "apply" | "verify", message: string) => void;
}

export interface SyncResult {
  plan: SyncPlan;
  changedFiles: string[];
  quarantinedFiles: string[];
  cacheHits: number;
  downloads: number;
  state: InstanceState;
}

export async function syncInstance(options: SyncOptions): Promise<SyncResult> {
  const { manifest } = options;
  options.onStage?.("plan", "Планирование изменений сборки");
  const plan = await buildPlan({ manifest, gameDir: options.gameDir, repair: options.repair });

  // Hash the raw manifest text itself (stable across runs).
  const rawManifestSha = createHash("sha512").update(options.manifestRaw, "utf8").digest("hex");

  const downloadEntries = plan.entries.filter(
    (entry) => entry.action === "download_install" || entry.action === "download_seed" || entry.action === "backup_replace",
  );

  let resolvedCache = new Map<string, string>();
  let cacheHits = 0;
  let downloads = 0;

  if (downloadEntries.length > 0) {
    options.onStage?.("download", `Загрузка файлов: ${downloadEntries.length}`);
    const result = await ensureFilesInVerifiedCache({
      cacheRoot: options.cacheRoot,
      requests: downloadEntries.map((entry) => ({
        path: entry.path,
        url: entry.url!,
        sha512: entry.expectedSha512!,
        sizeBytes: entry.expectedSizeBytes!,
      })),
      downloader: options.downloader,
      signal: options.signal,
      onDownloadProgress: options.onDownloadProgress,
    });
    resolvedCache = result.resolved;
    cacheHits = result.cacheHits;
    downloads = result.downloads;
  }

  const jail: TargetJail = createTargetJail(plan.targetRoot);
  const transaction = await createTransaction(plan);
  const changedFiles: string[] = [];
  const quarantinedFiles: string[] = [];

  try {
    options.onStage?.("apply", "Применение изменений");

    // 1) Quarantine stale mods before writing replacements.
    for (const entry of plan.entries) {
      if (entry.action !== "quarantine_mod") continue;
      const to = entry.quarantinePath!;
      await quarantineFile({ jail, fromRelativePath: entry.path, toRelativePath: to });
      quarantinedFiles.push(entry.path);
      await recordQuarantine(transaction, entry.path, to);
      await recordOperation(transaction, "quarantine_mod", entry.path);
    }

    // 2) Backups for replace targets.
    for (const entry of plan.entries) {
      if (entry.action !== "backup_replace") continue;
      const backup = await backupFileForReplace({
        jail,
        transactionId: transaction.transactionId,
        sourceRelativePath: entry.path,
      });
      await recordBackup(transaction, entry.path, backup.backupRelativePath);
      await recordOperation(transaction, "backup", entry.path);
    }

    // 3) Copy verified files into place.
    for (const entry of plan.entries) {
      if (entry.action === "download_install" || entry.action === "backup_replace") {
        const cachePath = resolvedCache.get(entry.path);
        if (!cachePath) throw new Error(`No verified cache entry for ${entry.path}`);
        await copyVerifiedFileIntoPlace({ jail, sourceAbsolutePath: cachePath, targetRelativePath: entry.path });
        if (entry.action === "download_install") await recordCreatedFile(transaction, entry.path);
        changedFiles.push(entry.path);
        await recordOperation(transaction, entry.action, entry.path);
      } else if (entry.action === "download_seed") {
        const cachePath = resolvedCache.get(entry.path);
        if (!cachePath) throw new Error(`No verified cache entry for ${entry.path}`);
        // Re-check: the file may have appeared between plan and apply; seed never overwrites.
        const exists = await fileExists(jail.resolve(entry.path).absolutePath);
        if (!exists) {
          await copyVerifiedFileIntoPlace({ jail, sourceAbsolutePath: cachePath, targetRelativePath: entry.path });
          await recordCreatedFile(transaction, entry.path);
          changedFiles.push(entry.path);
          await recordOperation(transaction, "download_seed", entry.path);
        }
      }
    }

    // 4) Final verification of every manifest file (except seed-if-missing
    //    files the user modified locally — those are intentionally kept).
    options.onStage?.("verify", "Проверка установленных файлов");
    const keepLocalPaths = new Set(plan.entries.filter((entry) => entry.action === "keep_local").map((entry) => entry.path));
    await verifyFinalManifestState(manifest, plan.targetRoot, { skipPaths: keepLocalPaths });
    await markTransaction(transaction, "completed");
  } catch (error) {
    await markTransaction(transaction, "failed", error).catch(() => undefined);
    // Best-effort rollback: delete files created by this transaction, restore
    // replaced files and quarantined mods. Every step is attempted even if an
    // earlier one fails.
    const rollbackErrors: unknown[] = [];
    for (const record of [...transaction.journal.createdRecords].reverse()) {
      try {
        await removeCreatedFile({ jail, targetRelativePath: record.path });
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError);
      }
    }
    for (const backup of [...transaction.journal.backupRecords].reverse()) {
      try {
        await restoreBackup({ jail, backupRelativePath: backup.backupPath, targetRelativePath: backup.path });
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError);
      }
    }
    for (const record of [...transaction.journal.quarantineRecords].reverse()) {
      try {
        await quarantineFile({ jail, fromRelativePath: record.to, toRelativePath: record.from });
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError);
      }
    }
    if (rollbackErrors.length > 0) {
      // Rollback failure is recorded in the journal; backups are kept on disk.
      await markTransaction(transaction, "failed", rollbackErrors[0]).catch(() => undefined);
    } else {
      await markTransaction(transaction, "rolled_back").catch(() => undefined);
    }
    throw error;
  }

  const state: InstanceState = {
    packId: manifest.pack.id,
    packVersion: manifest.pack.version,
    minecraftVersion: manifest.pack.minecraftVersion,
    loaderType: manifest.pack.loader.type,
    loaderVersion: manifest.pack.loader.version,
    versionId: options.versionId,
    javaMajor: manifest.pack.javaMajor,
    manifestSha512: rawManifestSha,
    appliedAt: new Date().toISOString(),
    disabledFiles: quarantinedFiles,
  };

  await saveInstanceState(plan.targetRoot, state);

  return {
    plan,
    changedFiles,
    quarantinedFiles,
    cacheHits,
    downloads,
    state,
  };
}

const STATE_FILE = "state.json";

export async function readInstanceState(gameDir: string): Promise<InstanceState | null> {
  try {
    const raw = await readFile(path.join(gameDir, STATE_FILE), "utf8");
    const parsed = JSON.parse(raw) as InstanceState;
    if (typeof parsed.packId !== "string" || typeof parsed.packVersion !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function saveInstanceState(gameDir: string, state: InstanceState): Promise<void> {
  // state.json lives inside the game dir root, next to `game/`? No: gameDir IS the game dir.
  await mkdir(gameDir, { recursive: true });
  await writeFile(path.join(gameDir, STATE_FILE), `${JSON.stringify(state, null, 2)}\n`, "utf8");
}

async function fileExists(absolutePath: string): Promise<boolean> {
  try {
    const fileStat = await stat(absolutePath);
    return fileStat.isFile();
  } catch {
    return false;
  }
}
