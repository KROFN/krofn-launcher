// One-click diagnostics: collect a redacted report, upload it to mclo.gs and
// fall back to a local file on the Desktop (or logs/) when offline.

import { mkdir, open, readdir, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { DiagnosticsResult } from "@shared/types";
import { LOG_FILE_NAME } from "./logFile";

export const MCLO_GS_ENDPOINT = "https://api.mclo.gs/1/log";
export const MCLO_GS_TIMEOUT_MS = 20_000;
export const REPORT_MAX_LINES = 20_000;
export const REPORT_MAX_BYTES = 8 * 1024 * 1024;
export const LAUNCHER_LOG_TAIL_LINES = 400;
export const LATEST_LOG_TAIL_LINES = 2_000;
export const CRASH_REPORT_MAX_LINES = 3_000;

export interface DiagnosticsContext {
  launcherVersion: string;
  packId: string;
  /** Instance game dir (contains mods/, logs/, crash-reports/). */
  gameDir: string;
  /** Launcher logs dir (contains launcher.log). */
  logsDir: string;
  javaPath?: string | null;
  javaVersion?: string | null;
  exitCode?: number | null;
  now?: Date;
  osRelease?: string;
  platform?: string;
  arch?: string;
  totalMemGb?: number;
  freeMemGb?: number;
}

export interface TruncateLimits {
  maxLines?: number;
  maxBytes?: number;
}

/**
 * Replace user home directory names in Windows and POSIX paths with `***`
 * so shared logs never leak the player's Windows account name.
 */
export function redactSensitive(text: string): string {
  return text
    // JSON-escaped Windows paths: C:\\Users\\name\\
    .replace(/([A-Za-z]:\\\\Users\\\\)([^\\\s"'<>|]+)(?=\\\\|$)/gi, "$1***")
    // Plain Windows paths: C:\Users\name\
    .replace(/([A-Za-z]:\\Users\\)([^\\\s"'<>|]+)(?=\\|$)/gi, "$1***")
    // macOS: /Users/name/...
    .replace(/\/Users\/[^/\s"'<>]+(\/|$)/g, (_match, slash: string) => (slash ? "C:\\Users\\***\\" : "C:\\Users\\***"))
    // Linux: /home/name/...
    .replace(/\/home\/[^/\s"'<>]+(\/|$)/g, (_match, slash: string) => (slash ? "C:\\Users\\***\\" : "C:\\Users\\***"));
}

/**
 * Clamp a report to the given line/byte limits while keeping both the head
 * (header + crash report) and the tail (latest.log tail).
 */
export function truncateReport(
  text: string,
  limits: TruncateLimits = {},
): string {
  const maxLines = Math.max(1, limits.maxLines ?? REPORT_MAX_LINES);
  const maxBytes = Math.max(64, limits.maxBytes ?? REPORT_MAX_BYTES);
  let result = text;

  const lines = result.split("\n");
  if (lines.length > maxLines) {
    if (maxLines <= 2) {
      result = lines.slice(0, maxLines).join("\n");
    } else {
      const headCount = Math.floor(maxLines * 0.45);
      const tailCount = maxLines - headCount - 1;
      const omitted = lines.length - headCount - tailCount;
      result = [
        ...lines.slice(0, headCount),
        `... [отчёт обрезан: пропущено ${omitted} строк] ...`,
        ...lines.slice(lines.length - tailCount),
      ].join("\n");
    }
  }

  if (Buffer.byteLength(result, "utf8") > maxBytes) {
    const marker = `\n... [отчёт обрезан: превышен лимит ${maxBytes} байт] ...\n`;
    const markerBytes = Buffer.byteLength(marker, "utf8");
    const budget = Math.max(0, maxBytes - markerBytes);
    const headBudget = Math.floor(budget * 0.45);
    const tailBudget = budget - headBudget;
    const buffer = Buffer.from(result, "utf8");
    const head = buffer
      .subarray(0, Math.min(headBudget, buffer.length))
      .toString("utf8")
      .replace(/\uFFFD+$/, "");
    const tail =
      tailBudget > 0
        ? buffer
            .subarray(Math.max(0, buffer.length - tailBudget))
            .toString("utf8")
            .replace(/^\uFFFD+/, "")
        : "";
    result = `${head}${marker}${tail}`;
    if (Buffer.byteLength(result, "utf8") > maxBytes) {
      result = Buffer.from(result, "utf8").subarray(0, maxBytes).toString("utf8").replace(/\uFFFD+$/, "");
    }
  }

  return result;
}

async function readTailLines(filePath: string, maxLines: number, maxReadBytes = 512 * 1024): Promise<string[] | null> {
  try {
    const fileStat = await stat(filePath);
    if (!fileStat.isFile()) return null;
    const size = fileStat.size;
    const start = Math.max(0, size - maxReadBytes);
    const length = size - start;
    if (length <= 0) return [];
    const handle = await open(filePath, "r");
    try {
      const buffer = Buffer.alloc(length);
      await handle.read(buffer, 0, length, start);
      const text = buffer.toString("utf8");
      const lines = text.split(/\r?\n/);
      if (start > 0) lines.shift(); // drop a potentially partial first line
      if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
      return lines.slice(-maxLines);
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

async function findNewestFile(dir: string, pattern: RegExp): Promise<{ name: string; filePath: string; mtimeMs: number } | null> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    const candidates: Array<{ name: string; filePath: string; mtimeMs: number }> = [];
    for (const entry of entries) {
      if (!entry.isFile() || !pattern.test(entry.name)) continue;
      const filePath = path.join(dir, entry.name);
      try {
        const fileStat = await stat(filePath);
        candidates.push({ name: entry.name, filePath, mtimeMs: fileStat.mtimeMs });
      } catch {
        // Skip files that vanished between readdir and stat.
      }
    }
    candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return candidates[0] ?? null;
  } catch {
    return null;
  }
}

export async function findNewestCrashReport(gameDir: string): Promise<{ name: string; filePath: string; mtimeMs: number } | null> {
  return findNewestFile(path.join(gameDir, "crash-reports"), /^crash-.*\.txt$/i);
}

async function findNewestHsErr(gameDir: string): Promise<{ name: string; filePath: string; mtimeMs: number } | null> {
  const dirs = [gameDir, path.join(gameDir, "logs")];
  let newest: { name: string; filePath: string; mtimeMs: number } | null = null;
  for (const dir of dirs) {
    const candidate = await findNewestFile(dir, /^hs_err_pid.*\.log$/i);
    if (candidate && (!newest || candidate.mtimeMs > newest.mtimeMs)) newest = candidate;
  }
  return newest;
}

async function listMods(gameDir: string): Promise<string[]> {
  try {
    const entries = await readdir(path.join(gameDir, "mods"), { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

export async function collectDiagnosticsReport(ctx: DiagnosticsContext): Promise<string> {
  const now = ctx.now ?? new Date();
  const osRelease = ctx.osRelease ?? os.release();
  const platform = ctx.platform ?? process.platform;
  const arch = ctx.arch ?? process.arch;
  const totalMemGb = ctx.totalMemGb ?? os.totalmem() / 1024 ** 3;
  const freeMemGb = ctx.freeMemGb ?? os.freemem() / 1024 ** 3;

  const sections: string[] = [];
  const header = [
    "=== KROFN Launcher diagnostics ===",
    `Дата: ${now.toISOString()}`,
    `Версия лаунчера: ${ctx.launcherVersion}`,
    `ОС: ${platform} ${osRelease} (${arch})`,
    `RAM: ${totalMemGb.toFixed(1)} GB всего / ${freeMemGb.toFixed(1)} GB свободно`,
    `Сборка: ${ctx.packId}`,
    `Java: ${ctx.javaPath ?? "неизвестно"}${ctx.javaVersion ? ` (${ctx.javaVersion})` : ""}`,
    `Код выхода игры: ${ctx.exitCode === null || ctx.exitCode === undefined ? "неизвестно" : String(ctx.exitCode)}`,
  ];
  sections.push(header.join("\n"));

  const crash = await findNewestCrashReport(ctx.gameDir);
  if (crash) {
    const crashLines = await readTailLines(crash.filePath, CRASH_REPORT_MAX_LINES, 1024 * 1024);
    sections.push(`===== CRASH REPORT: ${crash.name} =====\n${crashLines?.join("\n") ?? "(не удалось прочитать)"}`);
  } else {
    sections.push("===== CRASH REPORT =====\n(нет)");
  }

  const hsErr = await findNewestHsErr(ctx.gameDir);
  if (hsErr) {
    const hsLines = await readTailLines(hsErr.filePath, CRASH_REPORT_MAX_LINES, 1024 * 1024);
    sections.push(`===== JVM hs_err: ${hsErr.name} =====\n${hsLines?.join("\n") ?? "(не удалось прочитать)"}`);
  }

  const mods = await listMods(ctx.gameDir);
  sections.push(`===== MODS (${mods.length}) =====\n${mods.length > 0 ? mods.join("\n") : "(нет)"}`);

  const launcherTail = await readTailLines(path.join(ctx.logsDir, LOG_FILE_NAME), LAUNCHER_LOG_TAIL_LINES);
  sections.push(
    `===== LAUNCHER LOG (${LOG_FILE_NAME}, последние ${LAUNCHER_LOG_TAIL_LINES} строк) =====\n${launcherTail?.join("\n") ?? "(файл отсутствует)"}`,
  );

  const latestTail = await readTailLines(path.join(ctx.gameDir, "logs", "latest.log"), LATEST_LOG_TAIL_LINES, 1024 * 1024);
  sections.push(`===== MINECRAFT latest.log (хвост) =====\n${latestTail?.join("\n") ?? "(файл отсутствует)"}`);

  const report = `${redactSensitive(sections.join("\n\n"))}\n`;
  return truncateReport(report);
}

export interface McloGsMetadata {
  launcherVersion: string;
  packId: string;
  exitCode?: number | null;
}

export async function uploadToMcloGs(
  content: string,
  metadata: McloGsMetadata,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const body = {
    content,
    source: "krofn-launcher",
    metadata: [
      { key: "launcher_version", value: metadata.launcherVersion, label: "Launcher", visible: true },
      { key: "pack_id", value: metadata.packId, label: "Pack", visible: true },
      {
        key: "exit_code",
        value: metadata.exitCode === null || metadata.exitCode === undefined ? "unknown" : String(metadata.exitCode),
        label: "Exit Code",
        visible: true,
      },
    ],
  };
  const response = await fetchImpl(MCLO_GS_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(MCLO_GS_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`mclo.gs вернул HTTP ${response.status}`);
  }
  const parsed = (await response.json()) as { success?: boolean; url?: string; error?: string };
  if (parsed.success !== true || typeof parsed.url !== "string" || !parsed.url.startsWith("https://")) {
    throw new Error(parsed.error ? String(parsed.error) : "mclo.gs не вернул ссылку");
  }
  return parsed.url;
}

export interface ShareDiagnosticsOptions {
  content: string;
  packId: string;
  launcherVersion: string;
  exitCode?: number | null;
  desktopDir: string;
  logsDir: string;
  clipboardWrite: (text: string) => void;
  revealFile: (filePath: string) => void;
  fetchImpl?: typeof fetch;
  now?: Date;
}

function safeTimestamp(date: Date): string {
  return date.toISOString().replace(/[:.]/g, "-");
}

/** Upload to mclo.gs + copy URL; on any failure save a local report file and reveal it. */
export async function shareDiagnostics(options: ShareDiagnosticsOptions): Promise<DiagnosticsResult> {
  try {
    const url = await uploadToMcloGs(
      options.content,
      {
        launcherVersion: options.launcherVersion,
        packId: options.packId,
        exitCode: options.exitCode,
      },
      options.fetchImpl,
    );
    options.clipboardWrite(url);
    return { ok: true, url };
  } catch (uploadError) {
    const errorMessage = uploadError instanceof Error ? uploadError.message : String(uploadError);
    const fileName = `KROFN-report-${options.packId}-${safeTimestamp(options.now ?? new Date())}.txt`;
    let filePath = path.join(options.logsDir, fileName);
    try {
      await mkdir(options.desktopDir, { recursive: true });
      filePath = path.join(options.desktopDir, fileName);
      await writeFile(filePath, options.content, "utf8");
    } catch {
      await mkdir(options.logsDir, { recursive: true });
      filePath = path.join(options.logsDir, fileName);
      await writeFile(filePath, options.content, "utf8");
    }
    try {
      options.revealFile(filePath);
    } catch {
      // Revealing is best-effort; the path is still returned to the renderer.
    }
    return { ok: false, filePath, error: errorMessage };
  }
}
