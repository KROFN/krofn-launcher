import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  getProcessImageName,
  inspectRunningLock,
  isProcessAlive,
  parseTasklistImageName,
  removeRunningLock,
  runningLockPath,
  writeRunningLock,
} from "../src/main/minecraft/runningLock";

let workDir: string;
let lockPath: string;

beforeEach(async () => {
  workDir = await mkdtemp(path.join(tmpdir(), "krofn-lock-"));
  lockPath = runningLockPath(path.join(workDir, "instances", "winter-cozy"));
});

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});

describe("running game lock", () => {
  it("writes { pid, startedAt, packId } to instances/<packId>/.running.json", async () => {
    await writeRunningLock(lockPath, { pid: 4242, startedAt: "2026-12-25T12:00:00.000Z", packId: "winter-cozy" });
    expect(path.basename(lockPath)).toBe(".running.json");
    const parsed = JSON.parse(await readFile(lockPath, "utf8"));
    expect(parsed).toEqual({ pid: 4242, startedAt: "2026-12-25T12:00:00.000Z", packId: "winter-cozy" });
  });

  it("reports running when PID is alive and its image name contains java", async () => {
    await writeRunningLock(lockPath, { pid: 4242, startedAt: "2026-12-25T12:00:00.000Z", packId: "winter-cozy" });
    const status = await inspectRunningLock(lockPath, {
      isPidAlive: () => true,
      getProcessImageName: async () => "javaw.exe",
    });
    expect(status.running).toBe(true);
    expect(status.pid).toBe(4242);
    expect(existsSync(lockPath)).toBe(true);
  });

  it("removes a stale lock when the PID is dead", async () => {
    await writeRunningLock(lockPath, { pid: 4242, startedAt: "2026-12-25T12:00:00.000Z", packId: "winter-cozy" });
    const status = await inspectRunningLock(lockPath, {
      isPidAlive: () => false,
      getProcessImageName: async () => "java.exe",
    });
    expect(status.running).toBe(false);
    expect(existsSync(lockPath)).toBe(false);
  });

  it("treats a recycled PID (alive but not java) as stale and removes the lock", async () => {
    await writeRunningLock(lockPath, { pid: 4242, startedAt: "2026-12-25T12:00:00.000Z", packId: "winter-cozy" });
    const status = await inspectRunningLock(lockPath, {
      isPidAlive: () => true,
      getProcessImageName: async () => "notepad.exe",
    });
    expect(status.running).toBe(false);
    expect(existsSync(lockPath)).toBe(false);
  });

  it("removes malformed lock files and treats them as not running", async () => {
    await mkdir(path.dirname(lockPath), { recursive: true });
    await writeFile(lockPath, "{not json", "utf8");
    expect((await inspectRunningLock(lockPath)).running).toBe(false);
    expect(existsSync(lockPath)).toBe(false);

    await writeFile(lockPath, JSON.stringify({ pid: -5, packId: "x", startedAt: "y" }), "utf8");
    expect((await inspectRunningLock(lockPath)).running).toBe(false);
    expect(existsSync(lockPath)).toBe(false);
  });

  it("returns not running for a missing lock file", async () => {
    expect((await inspectRunningLock(lockPath)).running).toBe(false);
  });

  it("parses tasklist CSV output", () => {
    expect(parseTasklistImageName('"java.exe","4242","Console","1","123 456 K"\r\n')).toBe("java.exe");
    expect(parseTasklistImageName('"javaw.exe","1","Console","1","1 K"')).toBe("javaw.exe");
    expect(parseTasklistImageName("INFO: No tasks are running which match the specified criteria.\r\n")).toBeNull();
    expect(parseTasklistImageName("")).toBeNull();
  });

  it("isProcessAlive recognizes the current process and rejects bogus PIDs", () => {
    expect(isProcessAlive(process.pid)).toBe(true);
    expect(isProcessAlive(0)).toBe(false);
    expect(isProcessAlive(-1)).toBe(false);
    expect(isProcessAlive(99999999)).toBe(false);
  });

  it("getProcessImageName resolves the current node process on this platform", async () => {
    const image = await getProcessImageName(process.pid);
    // The current test runner is a node process (not java) — must not be null on supported OSes.
    if (process.platform === "win32" || process.platform === "linux" || process.platform === "darwin") {
      expect(image?.toLowerCase() ?? "").toMatch(/node/);
    }
  });

  it("removeRunningLock is idempotent", async () => {
    await expect(removeRunningLock(lockPath)).resolves.toBeUndefined();
    await expect(removeRunningLock(lockPath)).resolves.toBeUndefined();
  });

  it("leaves no lock behind after a second inspect removes it", async () => {
    await writeRunningLock(lockPath, { pid: 7, startedAt: "x", packId: "winter-cozy" });
    await inspectRunningLock(lockPath, { isPidAlive: () => false, getProcessImageName: async () => null });
    const entries = await readdir(path.join(workDir, "instances", "winter-cozy"));
    expect(entries).toEqual([]);
  });
});
