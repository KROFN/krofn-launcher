import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LOG_FILE_NAME, appendLogWithRotation } from "../src/main/logFile";

let logsDir: string;

beforeEach(async () => {
  logsDir = await mkdtemp(path.join(tmpdir(), "krofn-logs-"));
});

afterEach(async () => {
  await rm(logsDir, { recursive: true, force: true });
});

describe("log rotation", () => {
  it("rotates launcher.log at the size limit and keeps at most maxFiles rotated files", async () => {
    const line = `${"x".repeat(30)}\n`;
    // Each file fits one line at 31 bytes; force a rotation on every subsequent write.
    for (let index = 0; index < 6; index++) {
      await appendLogWithRotation(logsDir, `${index}-${line}`, { maxBytes: 32, maxFiles: 3 });
    }
    const entries = (await readdir(logsDir)).sort();
    expect(entries).toEqual(["launcher.log", "launcher.log.1", "launcher.log.2", "launcher.log.3"]);
    expect(existsSync(path.join(logsDir, "launcher.log.4"))).toBe(false);

    const current = await readFile(path.join(logsDir, LOG_FILE_NAME), "utf8");
    expect(current.startsWith("5-")).toBe(true);
    const first = await readFile(path.join(logsDir, "launcher.log.1"), "utf8");
    expect(first.startsWith("4-")).toBe(true);
    const third = await readFile(path.join(logsDir, "launcher.log.3"), "utf8");
    expect(third.startsWith("2-")).toBe(true);
  });

  it("keeps appending below the limit without rotating", async () => {
    await appendLogWithRotation(logsDir, "one\n", { maxBytes: 1024, maxFiles: 3 });
    await appendLogWithRotation(logsDir, "two\n", { maxBytes: 1024, maxFiles: 3 });
    expect(await readdir(logsDir)).toEqual(["launcher.log"]);
    expect(await readFile(path.join(logsDir, "launcher.log"), "utf8")).toBe("one\ntwo\n");
  });
});
