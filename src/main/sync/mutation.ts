// Backup store + safe mutation operations.
// Adapted from PackGuard (https://github.com/KROFN/packguard) packages/core
// backup + executor operations modules, MIT License, Copyright (c) 2026 KROFN.
//
// Every mutation target is re-checked against the *real filesystem* via
// realpath so symlink/junction escapes are blocked right before the write.

import { copyFile, lstat, mkdir, realpath, rename, rm } from "node:fs/promises";
import path from "node:path";
import type { TargetJail } from "./pathJail";

export class UnsafeMutationError extends Error {
  constructor(message: string, public readonly absolutePath: string) {
    super(message);
    this.name = "UnsafeMutationError";
  }
}

export async function assertContainedMutationPath(targetRoot: string, absolutePath: string): Promise<void> {
  const resolvedTargetRoot = path.resolve(targetRoot);
  const parentPath = path.dirname(absolutePath);
  const [realRoot, realParent] = await Promise.all([realpath(resolvedTargetRoot), realpath(parentPath)]);

  if (!isInside(realRoot, realParent) && realParent !== realRoot) {
    throw new UnsafeMutationError(`Mutation parent resolves outside target root: ${absolutePath}`, absolutePath);
  }

  try {
    const fileStat = await lstat(absolutePath);
    if (fileStat.isSymbolicLink()) {
      const realFile = await realpath(absolutePath);
      if (!isInside(realRoot, realFile)) {
        throw new UnsafeMutationError(`Mutation target resolves outside target root: ${absolutePath}`, absolutePath);
      }
    }
    if (!fileStat.isFile() && !fileStat.isDirectory()) {
      throw new UnsafeMutationError(`Mutation target is not a regular file: ${absolutePath}`, absolutePath);
    }
  } catch (error) {
    if (error instanceof UnsafeMutationError) throw error;
    if (!isNotFoundError(error)) throw error;
    // Target does not exist yet — parent containment check above is sufficient.
  }
}

export async function backupFileForReplace(options: {
  jail: TargetJail;
  transactionId: string;
  sourceRelativePath: string;
}): Promise<{ backupRelativePath: string }> {
  const backupSafePath = options.jail.resolve(`.launcher/backups/${options.transactionId}/${options.sourceRelativePath}`);
  await mkdir(path.dirname(backupSafePath.absolutePath), { recursive: true });
  await assertContainedMutationPath(options.jail.targetRoot, backupSafePath.absolutePath);
  const sourceSafe = options.jail.resolve(options.sourceRelativePath);
  await assertContainedMutationPath(options.jail.targetRoot, sourceSafe.absolutePath);
  await copyFile(sourceSafe.absolutePath, backupSafePath.absolutePath);
  return { backupRelativePath: backupSafePath.relativePath };
}

const RENAME_ATTEMPTS = 5;
const RENAME_MIN_DELAY_MS = 50;
const RENAME_MAX_DELAY_MS = 150;

function isRetryableRenameError(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return code === "EPERM" || code === "EBUSY";
}

function renameDelayMs(): number {
  return RENAME_MIN_DELAY_MS + Math.floor(Math.random() * (RENAME_MAX_DELAY_MS - RENAME_MIN_DELAY_MS + 1));
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Atomic file copy: copy to a sibling temp file, then rename over the target.
 * On Windows antivirus/indexers can briefly lock the destination and make
 * rename fail with EPERM/EBUSY — retry with a short backoff before giving up.
 * The temp file is always cleaned up on failure, so a truncated file never
 * appears at the destination path.
 */
export async function atomicCopyFile(
  sourceAbsolutePath: string,
  targetAbsolutePath: string,
  options: { attempts?: number; delayMs?: () => number } = {},
): Promise<void> {
  const attempts = Math.max(1, options.attempts ?? RENAME_ATTEMPTS);
  const nextDelay = options.delayMs ?? renameDelayMs;
  const tempPath = `${targetAbsolutePath}.krofn-tmp-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
  try {
    await copyFile(sourceAbsolutePath, tempPath);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }

  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      await rename(tempPath, targetAbsolutePath);
      return;
    } catch (error) {
      lastError = error;
      if (!isRetryableRenameError(error) || attempt >= attempts) break;
      await delay(nextDelay());
    }
  }
  await rm(tempPath, { force: true }).catch(() => undefined);
  throw lastError;
}

export async function copyVerifiedFileIntoPlace(options: {
  jail: TargetJail;
  sourceAbsolutePath: string;
  targetRelativePath: string;
}): Promise<void> {
  const targetSafe = options.jail.resolve(options.targetRelativePath);
  await mkdir(path.dirname(targetSafe.absolutePath), { recursive: true });
  await assertContainedMutationPath(options.jail.targetRoot, targetSafe.absolutePath);
  // Source is our own verified cache; ensure it is a regular file too.
  const sourceStat = await lstat(options.sourceAbsolutePath);
  if (!sourceStat.isFile()) {
    throw new UnsafeMutationError(`Cache source is not a regular file: ${options.sourceAbsolutePath}`, options.sourceAbsolutePath);
  }
  await atomicCopyFile(options.sourceAbsolutePath, targetSafe.absolutePath);
}

/** Remove a file created by the current transaction during rollback. */
export async function removeCreatedFile(options: {
  jail: TargetJail;
  targetRelativePath: string;
}): Promise<void> {
  const targetSafe = options.jail.resolve(options.targetRelativePath);
  await assertContainedMutationPath(options.jail.targetRoot, targetSafe.absolutePath);
  try {
    const fileStat = await lstat(targetSafe.absolutePath);
    if (fileStat.isDirectory()) {
      // Never recursively delete: a directory that appeared at a file path is
      // not something this transaction created.
      return;
    }
  } catch (error) {
    if (isNotFoundError(error)) return;
    throw error;
  }
  await rm(targetSafe.absolutePath, { force: true });
}

export async function quarantineFile(options: {
  jail: TargetJail;
  fromRelativePath: string;
  toRelativePath: string;
}): Promise<void> {
  const fromSafe = options.jail.resolve(options.fromRelativePath);
  const toSafe = options.jail.resolve(options.toRelativePath);
  await assertContainedMutationPath(options.jail.targetRoot, fromSafe.absolutePath);
  await mkdir(path.dirname(toSafe.absolutePath), { recursive: true });
  await assertContainedMutationPath(options.jail.targetRoot, toSafe.absolutePath);
  // Cross-device-safe move: copy then remove.
  await copyFile(fromSafe.absolutePath, toSafe.absolutePath);
  await rm(fromSafe.absolutePath, { force: true });
}

export async function restoreBackup(options: {
  jail: TargetJail;
  backupRelativePath: string;
  targetRelativePath: string;
}): Promise<void> {
  const backupSafe = options.jail.resolve(options.backupRelativePath);
  const targetSafe = options.jail.resolve(options.targetRelativePath);
  await mkdir(path.dirname(targetSafe.absolutePath), { recursive: true });
  await assertContainedMutationPath(options.jail.targetRoot, targetSafe.absolutePath);
  await atomicCopyFile(backupSafe.absolutePath, targetSafe.absolutePath);
}

function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative.length === 0 || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function isNotFoundError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

export { rename };
