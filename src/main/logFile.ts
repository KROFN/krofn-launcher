// Append-only launcher log with size-based rotation.
// Keeps `logs/launcher.log` under the configured size and up to `maxFiles`
// rotated siblings (launcher.log.1 ... launcher.log.N).

import { appendFile, mkdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";

export const LOG_FILE_NAME = "launcher.log";
export const MAX_LOG_BYTES = 2 * 1024 * 1024;
export const MAX_ROTATED_FILES = 3;

export interface AppendLogOptions {
  maxBytes?: number;
  maxFiles?: number;
}

export async function appendLogWithRotation(logsDir: string, line: string, options: AppendLogOptions = {}): Promise<void> {
  const maxBytes = Math.max(1, options.maxBytes ?? MAX_LOG_BYTES);
  const maxFiles = Math.max(0, options.maxFiles ?? MAX_ROTATED_FILES);
  await mkdir(logsDir, { recursive: true });
  const logPath = path.join(logsDir, LOG_FILE_NAME);

  try {
    const fileStat = await stat(logPath);
    if (fileStat.isFile() && fileStat.size >= maxBytes) {
      await rotateLog(logPath, maxFiles);
    }
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }

  await appendFile(logPath, line, "utf8");
}

async function rotateLog(logPath: string, maxFiles: number): Promise<void> {
  if (maxFiles === 0) {
    await rm(logPath, { force: true });
    return;
  }
  for (let index = maxFiles; index >= 1; index--) {
    const target = `${logPath}.${index}`;
    const source = index === 1 ? logPath : `${logPath}.${index - 1}`;
    await rm(target, { force: true });
    try {
      await rename(source, target);
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }
  }
}

function isNotFound(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "ENOENT";
}
