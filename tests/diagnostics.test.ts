import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  MCLO_GS_ENDPOINT,
  collectDiagnosticsReport,
  redactSensitive,
  shareDiagnostics,
  truncateReport,
  uploadToMcloGs,
} from "../src/main/diagnostics";

let workDir: string;
let gameDir: string;
let logsDir: string;

beforeEach(async () => {
  workDir = await mkdtemp(path.join(tmpdir(), "krofn-diag-"));
  gameDir = path.join(workDir, "instances", "winter-cozy", "game");
  logsDir = path.join(workDir, "logs");
  await mkdir(path.join(gameDir, "logs"), { recursive: true });
  await mkdir(path.join(gameDir, "crash-reports"), { recursive: true });
  await mkdir(path.join(gameDir, "mods"), { recursive: true });
  await mkdir(logsDir, { recursive: true });
});

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});

describe("redactSensitive", () => {
  it("redacts Windows user names", () => {
    const input = "at C:\\Users\\Alice\\AppData\\Roaming\\.minecraft\\logs\\latest.log and C:\\Users\\Bob";
    const output = redactSensitive(input);
    expect(output).toContain("C:\\Users\\***\\AppData");
    expect(output).toContain("C:\\Users\\***");
    expect(output).not.toContain("Alice");
    expect(output).not.toContain("Bob");
  });

  it("redacts macOS and Linux home paths to the Windows placeholder", () => {
    expect(redactSensitive("/Users/bob/Library/Application Support")).toBe("C:\\Users\\***\\Library/Application Support");
    expect(redactSensitive("/home/carol/.local/share/krofn")).toBe("C:\\Users\\***\\.local/share/krofn");
  });

  it("redacts JSON-escaped Windows paths", () => {
    const output = redactSensitive('{"dir":"C:\\\\Users\\\\Alice\\\\AppData"}');
    expect(output).not.toContain("Alice");
    expect(output).toContain("***");
  });

  it("leaves unrelated paths untouched", () => {
    expect(redactSensitive("C:\\Program Files\\Java\\bin\\java.exe")).toBe("C:\\Program Files\\Java\\bin\\java.exe");
  });
});

describe("truncateReport", () => {
  it("clamps line count while preserving head and tail", () => {
    const lines = ["HEADER", ...Array.from({ length: 100 }, (_, index) => `line-${index}`), "TAIL"];
    const result = truncateReport(lines.join("\n"), { maxLines: 12, maxBytes: 1024 * 1024 });
    const resultLines = result.split("\n");
    expect(resultLines.length).toBeLessThanOrEqual(12);
    expect(resultLines[0]).toBe("HEADER");
    expect(resultLines[resultLines.length - 1]).toBe("TAIL");
    expect(result).toContain("отчёт обрезан");
  });

  it("clamps byte size while preserving head and tail", () => {
    const text = `HEADER\n${"x".repeat(5000)}\nTAIL`;
    const result = truncateReport(text, { maxLines: 1000, maxBytes: 1024 });
    expect(Buffer.byteLength(result, "utf8")).toBeLessThanOrEqual(1024);
    expect(result.startsWith("HEADER")).toBe(true);
    expect(result.endsWith("TAIL")).toBe(true);
    expect(result).toContain("превышен лимит");
  });

  it("returns short reports unchanged", () => {
    expect(truncateReport("short report")).toBe("short report");
  });
});

describe("collectDiagnosticsReport", () => {
  it("collects header, crash report, hs_err, mods and log tails with redaction", async () => {
    const launcherLines = Array.from({ length: 500 }, (_, index) => `launcher line ${index}`);
    launcherLines[0] = "path C:\\Users\\Alice\\AppData\\Local\\KrofnLauncher";
    await writeFile(path.join(logsDir, "launcher.log"), launcherLines.join("\n"), "utf8");
    await writeFile(path.join(gameDir, "logs", "latest.log"), "minecraft line 1\nminecraft crash tail", "utf8");
    await writeFile(path.join(gameDir, "crash-reports", "crash-2026-12-25_12.00.00-client.txt"), "Crash report body /Users/bob/secret", "utf8");
    await writeFile(path.join(gameDir, "hs_err_pid123.log"), "hs_err body", "utf8");
    await writeFile(path.join(gameDir, "mods", "a.jar"), "x");
    await writeFile(path.join(gameDir, "mods", "b.jar"), "y");

    const report = await collectDiagnosticsReport({
      launcherVersion: "1.2.3",
      packId: "winter-cozy",
      gameDir,
      logsDir,
      javaPath: "C:\\Users\\Alice\\AppData\\Local\\KrofnLauncher\\java\\java.exe",
      javaVersion: "21.0.7",
      exitCode: 1,
      now: new Date("2026-12-25T12:00:00.000Z"),
      osRelease: "10.0.22631",
      platform: "win32",
      arch: "x64",
      totalMemGb: 16,
      freeMemGb: 8,
    });

    expect(report).toContain("Версия лаунчера: 1.2.3");
    expect(report).toContain("Сборка: winter-cozy");
    expect(report).toContain("Код выхода игры: 1");
    expect(report).toContain("Java: C:\\Users\\***\\AppData");
    expect(report).toContain("Crash report body");
    expect(report).toContain("hs_err body");
    expect(report).toContain("a.jar");
    expect(report).toContain("b.jar");
    expect(report).toContain("minecraft crash tail");
    // launcher.log tail: last 400 lines kept, oldest dropped.
    expect(report).toContain("launcher line 499");
    expect(report).toContain("launcher line 100");
    expect(report).not.toContain("launcher line 1\n");
    expect(report).not.toContain("Alice");
    expect(report).not.toContain("bob");
  });

  it("handles a missing game directory gracefully", async () => {
    const report = await collectDiagnosticsReport({
      launcherVersion: "0.1.0",
      packId: "unknown",
      gameDir: path.join(workDir, "does-not-exist"),
      logsDir,
      exitCode: null,
      now: new Date("2026-12-25T12:00:00.000Z"),
    });
    expect(report).toContain("=== KROFN Launcher diagnostics ===");
    expect(report).toContain("(файл отсутствует)");
  });
});

describe("mclo.gs upload", () => {
  it("posts the expected JSON body and returns the URL", async () => {
    let capturedUrl = "";
    let capturedInit: RequestInit | undefined;
    const fetchMock = (async (url: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedInit = init;
      return new Response(JSON.stringify({ success: true, url: "https://mclo.gs/AbCdEf" }), { status: 200 });
    }) as typeof fetch;

    const url = await uploadToMcloGs("log content", { launcherVersion: "0.1.0", packId: "winter-cozy", exitCode: 1 }, fetchMock);
    expect(url).toBe("https://mclo.gs/AbCdEf");
    expect(capturedUrl).toBe(MCLO_GS_ENDPOINT);
    expect(capturedInit?.method).toBe("POST");
    expect((capturedInit?.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    expect(capturedInit?.signal).toBeDefined();
    const body = JSON.parse(String(capturedInit?.body));
    expect(body.content).toBe("log content");
    expect(body.source).toBe("krofn-launcher");
    expect(body.metadata).toEqual([
      { key: "launcher_version", value: "0.1.0", label: "Launcher", visible: true },
      { key: "pack_id", value: "winter-cozy", label: "Pack", visible: true },
      { key: "exit_code", value: "1", label: "Exit Code", visible: true },
    ]);
  });

  it("throws when mclo.gs reports failure", async () => {
    const fetchMock = (async () =>
      new Response(JSON.stringify({ success: false, error: "too large" }), { status: 200 })) as typeof fetch;
    await expect(uploadToMcloGs("x", { launcherVersion: "0.1.0", packId: "p" }, fetchMock)).rejects.toThrow(/too large/);
  });

  it("shareDiagnostics copies the URL to clipboard on success", async () => {
    const copied: string[] = [];
    const revealed: string[] = [];
    const fetchMock = (async () =>
      new Response(JSON.stringify({ success: true, url: "https://mclo.gs/xyz" }), { status: 200 })) as typeof fetch;
    const result = await shareDiagnostics({
      content: "report",
      packId: "winter-cozy",
      launcherVersion: "0.1.0",
      exitCode: 2,
      desktopDir: path.join(workDir, "desktop"),
      logsDir,
      clipboardWrite: (text) => copied.push(text),
      revealFile: (filePath) => revealed.push(filePath),
      fetchImpl: fetchMock,
      now: new Date("2026-12-25T12:00:00.000Z"),
    });
    expect(result).toEqual({ ok: true, url: "https://mclo.gs/xyz" });
    expect(copied).toEqual(["https://mclo.gs/xyz"]);
    expect(revealed).toEqual([]);
  });

  it("shareDiagnostics falls back to a Desktop report file and reveals it", async () => {
    const desktopDir = path.join(workDir, "desktop");
    const revealed: string[] = [];
    const fetchMock = (async () => {
      throw new Error("offline");
    }) as typeof fetch;
    const result = await shareDiagnostics({
      content: "fallback report body",
      packId: "winter-cozy",
      launcherVersion: "0.1.0",
      exitCode: 1,
      desktopDir,
      logsDir,
      clipboardWrite: () => undefined,
      revealFile: (filePath) => revealed.push(filePath),
      fetchImpl: fetchMock,
      now: new Date("2026-12-25T12:00:00.000Z"),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.filePath).toBe(path.join(desktopDir, "KROFN-report-winter-cozy-2026-12-25T12-00-00-000Z.txt"));
      expect(result.error).toContain("offline");
    }
    expect(revealed).toEqual([(result as { filePath: string }).filePath]);
    expect(await readFile((result as { filePath: string }).filePath, "utf8")).toBe("fallback report body");
  });

  it("shareDiagnostics falls back to logs dir when Desktop is unavailable", async () => {
    // A file where a directory is expected makes mkdir(desktopDir) fail.
    const blockedDesktop = path.join(workDir, "desktop-file");
    await writeFile(blockedDesktop, "not a directory", "utf8");
    const fetchMock = (async () => new Response("down", { status: 503 })) as typeof fetch;
    const result = await shareDiagnostics({
      content: "fallback logs body",
      packId: "winter-cozy",
      launcherVersion: "0.1.0",
      desktopDir: blockedDesktop,
      logsDir,
      clipboardWrite: () => undefined,
      revealFile: () => undefined,
      fetchImpl: fetchMock,
      now: new Date("2026-12-25T12:00:00.000Z"),
    });
    expect(result.ok).toBe(false);
    const files = await readdir(logsDir);
    expect(files.some((name) => name.startsWith("KROFN-report-winter-cozy-"))).toBe(true);
    if (!result.ok) {
      expect(result.filePath.startsWith(logsDir)).toBe(true);
      expect(existsSync(result.filePath)).toBe(true);
    }
  });
});
