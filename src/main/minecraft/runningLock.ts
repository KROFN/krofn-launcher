// Cross-restart "game is running" lock.
//
// Written to instances/<packId>/.running.json right after Minecraft starts and
// removed when the process exits. If the launcher is closed while the game is
// still running, the next launcher start inspects the lock: the PID must be
// alive AND its image name must contain "java" (prevents recycled-PID false
// positives). Stale/dead locks are removed automatically.

import { execFile } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

export const RUNNING_LOCK_FILE = ".running.json";

export interface RunningLockInfo {
  pid: number;
  startedAt: string;
  packId: string;
}

export interface RunningLockDeps {
  isPidAlive?: (pid: number) => boolean;
  getProcessImageName?: (pid: number) => Promise<string | null>;
}

export function runningLockPath(instanceDir: string): string {
  return path.join(instanceDir, RUNNING_LOCK_FILE);
}

export async function writeRunningLock(lockPath: string, info: RunningLockInfo): Promise<void> {
  await mkdir(path.dirname(lockPath), { recursive: true });
  await writeFile(lockPath, `${JSON.stringify(info, null, 2)}\n`, "utf8");
}

export async function removeRunningLock(lockPath: string): Promise<void> {
  await rm(lockPath, { force: true }).catch(() => undefined);
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but belongs to another user/elevation.
    return (error as { code?: string } | null)?.code === "EPERM";
  }
}

/** Resolve the executable image name for a PID (e.g. "java.exe" / "javaw.exe"). */
export async function getProcessImageName(pid: number): Promise<string | null> {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  if (process.platform === "win32") {
    try {
      const stdout = await new Promise<string>((resolve, reject) => {
        execFile(
          "tasklist",
          ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"],
          { timeout: 5000, windowsHide: true },
          (error, out) => {
            if (error) reject(error);
            else resolve(out);
          },
        );
      });
      return parseTasklistImageName(stdout);
    } catch {
      return null;
    }
  }
  try {
    const stdout = await new Promise<string>((resolve, reject) => {
      execFile("ps", ["-p", String(pid), "-o", "comm="], { timeout: 5000 }, (error, out) => {
        if (error) reject(error);
        else resolve(out);
      });
    });
    const name = stdout.trim();
    return name.length > 0 ? path.basename(name) : null;
  } catch {
    return null;
  }
}

export function parseTasklistImageName(stdout: string): string | null {
  const firstLine = stdout.split(/\r?\n/).find((line) => line.trim().length > 0);
  if (!firstLine) return null;
  const match = /^"([^"]+)"/.exec(firstLine.trim());
  if (!match) return null;
  const image = match[1]!.trim();
  return image.length > 0 ? image : null;
}

export interface RunningLockStatus {
  running: boolean;
  pid?: number;
  info?: RunningLockInfo;
}

/**
 * Inspect a lock file. Returns { running: true } only when the recorded PID is
 * alive and belongs to a Java process; otherwise removes the stale lock.
 */
export async function inspectRunningLock(lockPath: string, deps: RunningLockDeps = {}): Promise<RunningLockStatus> {
  let info: RunningLockInfo;
  try {
    const raw = await readFile(lockPath, "utf8");
    const parsed = JSON.parse(raw) as Partial<RunningLockInfo>;
    if (
      typeof parsed?.pid !== "number" ||
      !Number.isInteger(parsed.pid) ||
      parsed.pid <= 0 ||
      typeof parsed.packId !== "string" ||
      typeof parsed.startedAt !== "string"
    ) {
      await removeRunningLock(lockPath);
      return { running: false };
    }
    info = { pid: parsed.pid, packId: parsed.packId, startedAt: parsed.startedAt };
  } catch (error) {
    if (!isNotFound(error)) await removeRunningLock(lockPath);
    return { running: false };
  }

  const alive = (deps.isPidAlive ?? isProcessAlive)(info.pid);
  if (!alive) {
    await removeRunningLock(lockPath);
    return { running: false };
  }

  const image = await (deps.getProcessImageName ?? getProcessImageName)(info.pid);
  if (!image || !image.toLowerCase().includes("java")) {
    // The PID was recycled by an unrelated process — the game is gone.
    await removeRunningLock(lockPath);
    return { running: false };
  }

  return { running: true, pid: info.pid, info };
}

function isNotFound(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "ENOENT";
}
