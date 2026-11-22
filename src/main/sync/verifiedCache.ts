// Verified download cache: files are fetched to a temp name, size + SHA-512
// verified, then atomically renamed into place. Unfinished temp files never
// become active, so an interrupted download can't corrupt the game directory.

import { createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { sha512File, isSha512Hex } from "./hash";

export interface VerifiedDownloadRequest {
  /** Manifest relative path (used as map key / progress label). */
  path: string;
  url: string;
  sha512: string;
  sizeBytes: number;
}

export interface DownloadProgress {
  path: string;
  bytesTotal: number;
  bytesFetched: number;
}

export interface Downloader {
  /**
   * Stream `url` into `destinationPath`. Must reject if the response is not
   * https, not ok, or if the received byte count exceeds `sizeBytes`.
   */
  download(options: {
    url: string;
    destinationPath: string;
    sizeBytes: number;
    onProgress?: (fetchedBytes: number) => void;
    signal?: AbortSignal;
  }): Promise<void>;
}

export class VerifiedCacheError extends Error {
  constructor(
    message: string,
    public readonly kind:
      | "invalid_sha512"
      | "cache_root_escape"
      | "size_mismatch"
      | "hash_mismatch"
      | "download_failed"
      | "unsafe_url",
    public readonly path?: string,
    public readonly url?: string,
    public readonly cause?: unknown,
  ) {
    super(message);
    this.name = "VerifiedCacheError";
  }
}

const DEFAULT_MAX_ATTEMPTS = 3;
const RETRY_BASE_DELAY_MS = 750;

export const defaultDownloader: Downloader = {
  async download({ url, destinationPath, sizeBytes, onProgress, signal }) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch (error) {
      throw new VerifiedCacheError(`Invalid download URL: ${url}`, "unsafe_url", undefined, url, error);
    }
    if (parsed.protocol !== "https:") {
      throw new VerifiedCacheError(`Only https:// downloads are allowed: ${url}`, "unsafe_url", undefined, url);
    }

    let response: Response;
    try {
      response = await fetch(parsed, { signal, redirect: "follow" });
    } catch (error) {
      throw new VerifiedCacheError(`Network error fetching ${url}`, "download_failed", undefined, url, error);
    }
    // Fetch may follow cross-origin redirects; re-validate the final URL.
    if (response.url && new URL(response.url).protocol !== "https:") {
      throw new VerifiedCacheError(`Download URL downgraded to non-https: ${response.url}`, "unsafe_url", undefined, url);
    }
    if (!response.ok) {
      throw new VerifiedCacheError(`HTTP ${response.status} for ${url}`, "download_failed", undefined, url);
    }

    const contentLength = Number(response.headers.get("content-length") ?? "0");
    if (contentLength > sizeBytes) {
      throw new VerifiedCacheError(
        `Server returned more data than expected (${contentLength} > ${sizeBytes}) for ${url}`,
        "size_mismatch",
        undefined,
        url,
      );
    }

    if (!response.body) {
      throw new VerifiedCacheError(`Empty response body for ${url}`, "download_failed", undefined, url);
    }

    let received = 0;
    const reader = Readable.fromWeb(response.body as import("node:stream/web").ReadableStream);
    const counter = new Transform({
      transform(chunk: Buffer, _enc, callback) {
        received += chunk.length;
        if (received > sizeBytes) {
          callback(
            new VerifiedCacheError(
              `Downloaded more than expected (${received} > ${sizeBytes}) for ${url}`,
              "size_mismatch",
              undefined,
              url,
            ),
          );
          return;
        }
        onProgress?.(received);
        callback(null, chunk);
      },
    });

    try {
      await pipeline(reader, counter, createWriteStream(destinationPath));
    } catch (error) {
      if (error instanceof VerifiedCacheError) throw error;
      throw new VerifiedCacheError(`Download stream failed for ${url}`, "download_failed", undefined, url, error);
    }
  },
};

export interface VerifiedCacheResult {
  /** manifest path -> absolute cache file path */
  resolved: Map<string, string>;
  cacheHits: number;
  downloads: number;
}

export async function ensureFilesInVerifiedCache(options: {
  cacheRoot: string;
  requests: readonly VerifiedDownloadRequest[];
  downloader?: Downloader;
  maxAttempts?: number;
  signal?: AbortSignal;
  onDownloadProgress?: (progress: DownloadProgress) => void;
}): Promise<VerifiedCacheResult> {
  const cacheRoot = path.resolve(options.cacheRoot);
  await mkdir(cacheRoot, { recursive: true });
  const downloader = options.downloader ?? defaultDownloader;
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;

  const resolved = new Map<string, string>();
  let cacheHits = 0;
  let downloads = 0;

  for (const request of options.requests) {
    if (options.signal?.aborted) {
      throw new VerifiedCacheError("Download cancelled", "download_failed", request.path, request.url);
    }
    const expectedSha = normalizeSha(request.sha512, request.path);
    const cachePath = getVerifiedCachePath(cacheRoot, expectedSha);
    const tempPath = path.join(cacheRoot, `${expectedSha}.${Date.now()}-${Math.random().toString(16).slice(2)}.part`);

    if (await isUsableCacheHit(cachePath, request.sizeBytes, expectedSha)) {
      cacheHits += 1;
      resolved.set(request.path, cachePath);
      continue;
    }

    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        await rm(tempPath, { force: true });
        await downloader.download({
          url: request.url,
          destinationPath: tempPath,
          sizeBytes: request.sizeBytes,
          signal: options.signal,
          onProgress: (fetched) =>
            options.onDownloadProgress?.({
              path: request.path,
              bytesTotal: request.sizeBytes,
              bytesFetched: fetched,
            }),
        });
        await verifyFile(tempPath, request.sizeBytes, expectedSha);
        await rm(cachePath, { force: true });
        await rename(tempPath, cachePath);
        resolved.set(request.path, cachePath);
        downloads += 1;
        lastError = undefined;
        break;
      } catch (error) {
        lastError = error;
        await rm(tempPath, { force: true }).catch(() => undefined);
        if (options.signal?.aborted || attempt === maxAttempts) break;
        await delay(RETRY_BASE_DELAY_MS * attempt);
      }
    }

    if (lastError !== undefined) {
      if (lastError instanceof VerifiedCacheError) throw lastError;
      throw new VerifiedCacheError(
        `Failed to download ${request.path} after ${maxAttempts} attempts`,
        "download_failed",
        request.path,
        request.url,
        lastError,
      );
    }
  }

  return { resolved, cacheHits, downloads };
}

export function getVerifiedCachePath(cacheRoot: string, sha512: string): string {
  const normalizedSha = normalizeSha(sha512, "");
  const cachePath = path.resolve(cacheRoot, normalizedSha);
  if (path.dirname(cachePath) !== path.resolve(cacheRoot)) {
    throw new VerifiedCacheError("Resolved cache path escaped cache root.", "cache_root_escape");
  }
  return cachePath;
}

async function isUsableCacheHit(cachePath: string, expectedSizeBytes: number, expectedSha512: string): Promise<boolean> {
  try {
    await verifyFile(cachePath, expectedSizeBytes, expectedSha512);
    return true;
  } catch (error) {
    if (error instanceof VerifiedCacheError && (error.kind === "size_mismatch" || error.kind === "hash_mismatch")) {
      await rm(cachePath, { force: true }).catch(() => undefined);
      return false;
    }
    if (isNotFoundError(error)) return false;
    throw error;
  }
}

async function verifyFile(filePath: string, expectedSizeBytes: number, expectedSha512: string): Promise<void> {
  let fileStat;
  try {
    fileStat = await stat(filePath);
  } catch (error) {
    if (isNotFoundError(error)) {
      throw new VerifiedCacheError(`File is missing: ${filePath}`, "hash_mismatch", filePath, undefined, error);
    }
    throw error;
  }
  if (!fileStat.isFile()) {
    throw new VerifiedCacheError(`Cache path is not a file: ${filePath}`, "hash_mismatch", filePath);
  }
  if (fileStat.size !== expectedSizeBytes) {
    throw new VerifiedCacheError(
      `Size mismatch for ${filePath}: expected ${expectedSizeBytes}, received ${fileStat.size}.`,
      "size_mismatch",
      filePath,
    );
  }
  const actualSha = await sha512File(filePath);
  if (actualSha !== expectedSha512) {
    throw new VerifiedCacheError(
      `SHA-512 mismatch for ${filePath}: expected ${expectedSha512}, received ${actualSha}.`,
      "hash_mismatch",
      filePath,
    );
  }
}

function normalizeSha(sha512: string, requestPath: string): string {
  if (!isSha512Hex(sha512)) {
    throw new VerifiedCacheError(`Expected SHA-512 must be 128 hex characters (path: ${requestPath}).`, "invalid_sha512", requestPath);
  }
  return sha512.toLowerCase();
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isNotFoundError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}
