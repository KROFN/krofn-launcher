// Managed Java runtimes (from Mojang's official java-runtime distribution).
//
// Implementation note: we download the runtime ourselves instead of using
// @xmcl/installer's installJavaRuntimeTask because that path stalled
// indefinitely on a network hiccup (file-transfer has no per-file timeout).
// Our downloader reuses the launcher's verified-download machinery
// (https-only, size+SHA-1 verification, atomic writes, retries, timeouts).

import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { chmod, copyFile, mkdir, rename, rm, stat, symlink } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fetchJavaRuntimeManifest, resolveJava, type JavaRuntimeManifest } from "@xmcl/installer";

export class JavaManagerError extends Error {
  constructor(message: string, public readonly kind: "no_suitable_runtime" | "version_mismatch" | "install_failed" | "verify_failed") {
    super(message);
    this.name = "JavaManagerError";
  }
}

/** Compact origin hint (first non-internal frames) for support diagnostics. */
export function describeOrigin(error: unknown): string {
  const stack = error instanceof Error ? error.stack : undefined;
  if (!stack) return "";
  const frames = stack
    .split("\n")
    .slice(1)
    .map((line) => line.trim().replace(/^at\s+/, ""))
    .filter((line) => !line.startsWith("node:internal") && !line.includes("(node:"))
    .slice(0, 3)
    .join(" | ");
  return frames ? ` [${frames}]` : "";
}

export interface ManagedJava {
  javaPath: string;
  version: string;
  majorVersion: number;
  runtimeTarget: string;
}

/**
 * Ordered candidate runtime targets per required Java major version.
 * Verified against Mojang's all.json (windows-x64, 2026-11):
 *   java-runtime-alpha = 16, beta = 17, gamma = 17, delta = 21, epsilon = 25,
 *   jre-legacy = 8. Java 21 (MC >= 1.20.5) uses java-runtime-delta.
 */
const TARGET_CANDIDATES: Record<number, string[]> = {
  8: ["jre-legacy"],
  16: ["java-runtime-alpha"],
  17: ["java-runtime-beta", "java-runtime-gamma"],
  21: ["java-runtime-delta"],
  25: ["java-runtime-epsilon"],
};

/** Per-file download timeout (ms) and retry policy. */
const FILE_TIMEOUT_MS = 120000;
const FILE_ATTEMPTS = 4;
const FILE_RETRY_DELAY_MS = 1000;
const PARALLEL_DOWNLOADS = 8;

function javaExecutable(javaHome: string): string {
  return process.platform === "win32" ? path.join(javaHome, "bin", "java.exe") : path.join(javaHome, "bin", "java");
}

function parseMajor(versionName: string): number | undefined {
  const match = /^(\d+)/.exec(versionName.trim());
  if (!match) return undefined;
  const major = Number(match[1]);
  return Number.isInteger(major) ? major : undefined;
}

async function resolveManagedJava(javaDir: string, requiredMajor: number, candidates: string[]): Promise<ManagedJava | undefined> {
  for (const target of candidates) {
    const candidatePath = javaExecutable(path.join(javaDir, target));
    if (!existsSync(candidatePath)) continue;
    const info = await resolveJavaGuarded(candidatePath);
    if (info?.majorVersion === requiredMajor) {
      return {
        javaPath: candidatePath,
        version: info.version ?? String(info.majorVersion),
        majorVersion: info.majorVersion,
        runtimeTarget: target,
      };
    }
  }
  return undefined;
}

/**
 * resolveJava with a hard timeout and a sanity size check: a truncated/corrupt
 * java.exe (e.g. from an interrupted download) can make the spawned
 * `java -version` process hang forever.
 */
async function resolveJavaGuarded(javaPath: string): Promise<{ majorVersion: number; version?: string } | undefined> {
  const { stat } = await import("node:fs/promises");
  try {
    const fileStat = await stat(javaPath);
    if (!fileStat.isFile() || fileStat.size < 16384) return undefined; // real java.exe is tens of KB
  } catch {
    return undefined;
  }
  const timeout = new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 15000).unref());
  const info = await Promise.race([resolveJava(javaPath), timeout]);
  return info ?? undefined;
}

export interface EnsureJavaOptions {
  javaDir: string;
  requiredMajor: number;
  signal?: AbortSignal;
  /** Re-verify every runtime file against Mojang's SHA-1 manifest and re-download corrupted ones. */
  repair?: boolean;
  onProgress?: (message: string, percent?: number) => void;
}

export async function ensureJava(options: EnsureJavaOptions): Promise<ManagedJava> {
  const { javaDir, requiredMajor, signal, onProgress, repair = false } = options;
  const candidates = TARGET_CANDIDATES[requiredMajor] ?? [`java-runtime-${requiredMajor}`];

  onProgress?.(`Проверка Java ${requiredMajor}`);
  const existing = await resolveManagedJava(javaDir, requiredMajor, candidates);
  if (existing && !repair) return existing;
  // On repair re-verify the already installed runtime first, then fall back to
  // the remaining candidates (e.g. if the runtime is missing or broken).
  const targetsToTry = existing ? [existing.runtimeTarget, ...candidates.filter((target) => target !== existing.runtimeTarget)] : candidates;

  for (const target of targetsToTry) {
    onProgress?.(repair && existing ? `Проверка файлов Java ${requiredMajor} (${target})` : `Загрузка Java ${requiredMajor} (${target})`);
    let manifest: JavaRuntimeManifest;
    try {
      manifest = await fetchJavaRuntimeManifest({ target });
    } catch (error) {
      throw new JavaManagerError(
        `Не удалось получить манифест Java runtime "${target}": ${error instanceof Error ? error.message : String(error)}${describeOrigin(error)}`,
        "install_failed",
      );
    }
    const manifestMajor = parseMajor(manifest.version?.name ?? "");
    if (manifestMajor !== undefined && manifestMajor !== requiredMajor) {
      // This target does not match the required major — try the next candidate.
      continue;
    }

    const destination = path.resolve(javaDir, target);
    if (!destination.startsWith(path.resolve(javaDir))) {
      throw new JavaManagerError("Некорректный путь установки Java.", "install_failed");
    }
    await installJavaRuntime(manifest, destination, signal, (done, total) => {
      onProgress?.(`Загрузка Java ${requiredMajor}`, Math.round((done / Math.max(1, total)) * 100));
    });

    const javaPath = javaExecutable(destination);
    const info = await resolveJavaGuarded(javaPath);
    if (!info) {
      throw new JavaManagerError(`Установленная Java не запускается: ${javaPath}`, "verify_failed");
    }
    if (info.majorVersion !== requiredMajor) {
      throw new JavaManagerError(
        `Установленная Java ${info.majorVersion} не соответствует требуемой ${requiredMajor}.`,
        "version_mismatch",
      );
    }
    return {
      javaPath,
      version: info.version ?? String(info.majorVersion),
      majorVersion: info.majorVersion,
      runtimeTarget: target,
    };
  }

  throw new JavaManagerError(
    `Mojang не предоставляет Java ${requiredMajor} runtime (пробовали: ${candidates.join(", ")}).`,
    "no_suitable_runtime",
  );
}

// ---------------------------------------------------------------- installer

interface RuntimeFileEntry {
  type: "file" | "directory" | "link";
  executable?: boolean;
  downloads?: {
    raw: { url: string; size: number; sha1: string };
    lzma?: { url: string; size: number; sha1: string };
  };
  target?: string;
}

function assertInsideJavaDir(javaDir: string, target: string): void {
  const resolved = path.resolve(target);
  if (resolved !== path.resolve(javaDir) && !resolved.startsWith(path.resolve(javaDir) + path.sep)) {
    throw new JavaManagerError(`Путь вне каталога Java: ${target}`, "install_failed");
  }
}

async function installJavaRuntime(
  manifest: JavaRuntimeManifest,
  destination: string,
  signal: AbortSignal | undefined,
  onProgress: (done: number, total: number) => void,
): Promise<void> {
  const entries = Object.entries(manifest.files as Record<string, RuntimeFileEntry>);
  const fileEntries = entries.filter(([, entry]) => entry.type === "file" && entry.downloads?.raw);
  const totalFiles = fileEntries.length;
  let completed = 0;

  await mkdir(destination, { recursive: true });

  // Directory + link entries first.
  for (const [relativePath, entry] of entries) {
    if (signal?.aborted) throw new JavaManagerError("Установка Java отменена.", "install_failed");
    const absolutePath = path.join(destination, relativePath);
    assertInsideJavaDir(destination, absolutePath);
    if (entry.type === "directory") {
      await mkdir(absolutePath, { recursive: true });
    }
  }

  // Files with bounded concurrency, retries and per-file timeout.
  const queue = [...fileEntries];
  const errors: Array<{ relativePath: string; error: unknown }> = [];

  async function worker(): Promise<void> {
    for (;;) {
      if (signal?.aborted) throw new JavaManagerError("Установка Java отменена.", "install_failed");
      const next = queue.shift();
      if (!next) return;
      const [relativePath, entry] = next;
      try {
        await downloadRuntimeFile(destination, relativePath, entry, signal);
        completed += 1;
        onProgress(completed, totalFiles);
      } catch (error) {
        errors.push({ relativePath, error });
        queue.length = 0; // stop further work; fail fast
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(PARALLEL_DOWNLOADS, totalFiles) }, () => worker()));

  if (errors.length > 0) {
    const first = errors[0]!;
    throw new JavaManagerError(
      `Ошибка при загрузке Java (${first.relativePath}): ${first.error instanceof Error ? first.error.message : String(first.error)}`,
      "install_failed",
    );
  }

  // Links after files exist. Never use symlink(..., "junction") for files: it
  // needs privileges on Windows and junctions are directory-only. A plain copy
  // is always safe and works without admin rights.
  for (const [relativePath, entry] of entries) {
    if (entry.type !== "link" || !entry.target) continue;
    const linkPath = path.join(destination, relativePath);
    const targetPath = path.join(destination, entry.target);
    assertInsideJavaDir(destination, linkPath);
    assertInsideJavaDir(destination, targetPath);
    if (existsSync(linkPath)) continue;
    await mkdir(path.dirname(linkPath), { recursive: true });
    if (process.platform !== "win32") {
      try {
        await symlink(targetPath, linkPath);
        continue;
      } catch {
        // Fall through to a clean copy.
      }
    }
    try {
      await copyFile(targetPath, linkPath);
    } catch {
      // Leave missing: java usually works without the failing link.
    }
  }
}

async function downloadRuntimeFile(
  destination: string,
  relativePath: string,
  entry: RuntimeFileEntry,
  signal: AbortSignal | undefined,
): Promise<void> {
  const raw = entry.downloads!.raw;
  const absolutePath = path.join(destination, relativePath);
  assertInsideJavaDir(destination, absolutePath);
  await mkdir(path.dirname(absolutePath), { recursive: true });

  if (existsSync(absolutePath)) {
    const fileStat = await stat(absolutePath);
    if (fileStat.isFile() && fileStat.size === raw.size && (await sha1File(absolutePath)) === raw.sha1) {
      return; // already installed and verified
    }
  }

  const tempPath = `${absolutePath}.${Date.now()}-${Math.random().toString(16).slice(2)}.part`;
  let lastError: unknown;

  for (let attempt = 1; attempt <= FILE_ATTEMPTS; attempt++) {
    if (signal?.aborted) throw new JavaManagerError("Установка Java отменена.", "install_failed");
    try {
      const timeoutSignal = AbortSignal.timeout(FILE_TIMEOUT_MS);
      const combined = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
      const response = await fetch(raw.url, { signal: combined, redirect: "follow" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      if (response.url && new URL(response.url).protocol !== "https:") throw new Error("non-https redirect");
      if (!response.body) throw new Error("empty response body");

      // Stream to disk while hashing and counting — never buffer a whole JRE file in memory.
      const hash = createHash("sha1");
      let received = 0;
      const source = Readable.fromWeb(response.body as import("node:stream/web").ReadableStream);
      const verifier = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          received += chunk.length;
          if (received > raw.size) {
            callback(new Error(`размер ${received} > ${raw.size}`));
            return;
          }
          hash.update(chunk);
          callback(null, chunk);
        },
      });
      await pipeline(source, verifier, createWriteStream(tempPath));
      if (received !== raw.size) throw new Error(`размер ${received} != ${raw.size}`);
      const sha1 = hash.digest("hex");
      if (sha1 !== raw.sha1) throw new Error(`SHA-1 mismatch (${sha1} != ${raw.sha1})`);
      await rm(absolutePath, { force: true });
      await rename(tempPath, absolutePath);
      if (entry.executable && process.platform !== "win32") {
        await chmod(absolutePath, 0o755).catch(() => undefined);
      }
      return;
    } catch (error) {
      lastError = error;
      await rm(tempPath, { force: true }).catch(() => undefined);
      if (signal?.aborted) break;
      if (attempt < FILE_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, FILE_RETRY_DELAY_MS * attempt));
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/** Streaming SHA-1 — large runtime files are hashed chunk by chunk. */
export async function sha1File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha1");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}
