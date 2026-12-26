// Catalog fetch + validation + offline cache fallback.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  Catalog,
  CatalogFailure,
  CatalogFailureKind,
  CatalogFetchInfo,
  CatalogPackEntry,
} from "@shared/types";
import { isHttpsUrl } from "./sync/manifest";
import {
  DEFAULT_HTTP_ATTEMPTS,
  DEFAULT_HTTP_TIMEOUT_MS,
  createAttemptSignal,
  delay,
  isExternalAbort,
  isTransientHttpStatus,
  retryDelayMs,
} from "./http";

const PACK_ID_PATTERN = /^[a-z0-9][a-z0-9-]{2,63}$/;
const CATALOG_MAX_BYTES = 2 * 1024 * 1024;

export class CatalogError extends Error {
  constructor(
    message: string,
    public readonly kind: CatalogFailureKind,
    public readonly issues: string[] = [],
    public readonly status?: number,
  ) {
    super(message);
    this.name = "CatalogError";
  }
}

/** Map any thrown error to the structured failure payload for the UI. */
export function describeCatalogFailure(error: unknown): CatalogFailure {
  if (error instanceof CatalogError) {
    return { kind: error.kind, message: error.message, issues: error.issues.length > 0 ? error.issues : undefined };
  }
  const message = error instanceof Error ? error.message : String(error);
  return {
    kind: "network",
    message: `Нет соединения с сервером каталога (${message}). Проверьте интернет и повторите.`,
  };
}

function describeNetworkCause(error: unknown): string {
  const cause = (error as { cause?: { code?: string; message?: string } })?.cause;
  const code = cause?.code ?? (error as { code?: string })?.code;
  const known: Record<string, string> = {
    ENOTFOUND: "адрес не найден (DNS)",
    ECONNREFUSED: "соединение отклонено",
    ETIMEDOUT: "таймаут соединения",
    ECONNRESET: "соединение разорвано",
    ENETUNREACH: "сеть недоступна",
    UND_ERR_CONNECT_TIMEOUT: "таймаут подключения",
  };
  if (code && known[code]) return known[code];
  if (cause?.message) return cause.message;
  return error instanceof Error ? error.message : String(error);
}

function httpFailure(status: number, url: string): CatalogError {
  if (status === 404) {
    return new CatalogError(
      `Каталог не найден (HTTP 404): ${url}. Файл каталога ещё не опубликован или адрес каталога неверный.`,
      "http_not_found",
      [],
      status,
    );
  }
  if (status === 403 || status === 401) {
    return new CatalogError(
      `Доступ к каталогу запрещён (HTTP ${status}): ${url}. Если репозиторий каталога приватный, сделайте его публичным.`,
      "http_forbidden",
      [],
      status,
    );
  }
  return new CatalogError(
    `Сервер каталога вернул ошибку (HTTP ${status}): ${url}.`,
    "http_error",
    [],
    status,
  );
}

export function validateCatalog(candidate: unknown): Catalog {
  const issues: string[] = [];
  if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) {
    throw new CatalogError("Каталог должен быть JSON-объектом.", "invalid");
  }
  const record = candidate as Record<string, unknown>;
  if (record.schemaVersion !== 1) {
    issues.push(`catalog.schemaVersion должен быть 1, получено ${String(record.schemaVersion)}.`);
  }
  if (!Array.isArray(record.packs)) {
    issues.push("catalog.packs должен быть массивом.");
    throw new CatalogError("Некорректный каталог сборок.", "invalid", issues);
  }

  const packs: CatalogPackEntry[] = [];
  const seenIds = new Set<string>();
  for (const [index, entry] of record.packs.entries()) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      issues.push(`packs[${index}] должен быть объектом.`);
      continue;
    }
    const e = entry as Record<string, unknown>;
    if (typeof e.id !== "string" || !PACK_ID_PATTERN.test(e.id)) {
      issues.push(`packs[${index}].id некорректен.`);
      continue;
    }
    if (seenIds.has(e.id)) {
      issues.push(`packs[${index}].id дублируется: ${e.id}.`);
      continue;
    }
    seenIds.add(e.id);
    if (typeof e.name !== "string" || e.name.trim().length === 0) {
      issues.push(`packs[${index}].name должен быть непустой строкой.`);
      continue;
    }
    if (typeof e.description !== "string") {
      issues.push(`packs[${index}].description должен быть строкой.`);
      continue;
    }
    if (typeof e.latestVersion !== "string" || e.latestVersion.trim().length === 0) {
      issues.push(`packs[${index}].latestVersion должен быть непустой строкой.`);
      continue;
    }
    if (typeof e.manifestUrl !== "string" || !isHttpsUrl(e.manifestUrl)) {
      issues.push(`packs[${index}].manifestUrl должен быть https:// URL.`);
      continue;
    }
    // Optional display metadata: minecraftVersion + loader { type, version }.
    let minecraftVersion: string | undefined;
    if (e.minecraftVersion !== undefined) {
      if (typeof e.minecraftVersion !== "string" || !/^\d+\.\d+(\.\d+)?(-pre\d+|rc\d+)?$/.test(e.minecraftVersion)) {
        issues.push(`packs[${index}].minecraftVersion некорректен.`);
        continue;
      }
      minecraftVersion = e.minecraftVersion;
    }
    let loader: CatalogPackEntry["loader"] | undefined;
    if (e.loader !== undefined) {
      const l = e.loader as Record<string, unknown>;
      const type = l?.type;
      const version = l?.version;
      if (
        typeof type !== "string" ||
        (type !== "fabric" && type !== "forge") ||
        typeof version !== "string" ||
        version.trim().length === 0 ||
        version.toLowerCase() === "latest"
      ) {
        issues.push(`packs[${index}].loader должен быть { type: "fabric"|"forge", version } без latest.`);
        continue;
      }
      loader = { type, version };
    }
    packs.push({
      id: e.id,
      name: e.name,
      description: e.description,
      latestVersion: e.latestVersion,
      manifestUrl: e.manifestUrl,
      ...(minecraftVersion ? { minecraftVersion } : {}),
      ...(loader ? { loader } : {}),
    });
  }

  if (issues.length > 0) {
    throw new CatalogError("Каталог содержит ошибки.", "invalid", issues);
  }
  return { schemaVersion: 1, packs };
}

export interface FetchCatalogOptions {
  url: string;
  cachePath: string;
  signal?: AbortSignal;
  /** Network-level retry attempts (default 3). HTTP status errors are not retried. */
  attempts?: number;
}

export async function fetchCatalog(options: FetchCatalogOptions): Promise<{ catalog: Catalog; info: CatalogFetchInfo }> {
  await mkdir(path.dirname(options.cachePath), { recursive: true });
  let lastError: unknown;

  try {
    const text = await fetchCatalogText(options.url, options.signal, Math.max(1, options.attempts ?? DEFAULT_HTTP_ATTEMPTS));
    const catalog = parseAndValidate(text, options.url);
    const fetchedAt = new Date().toISOString();
    await writeFile(
      options.cachePath,
      `${JSON.stringify({ fetchedAt, url: options.url, catalog }, null, 2)}\n`,
      "utf8",
    );
    return {
      catalog,
      info: { source: "network", fetchedAt, url: options.url },
    };
  } catch (error) {
    if ((error as Error)?.name === "AbortError" || options.signal?.aborted) throw error;
    lastError = error;
  }

  // Refresh failed — fall back to the last known-good cached catalog, but
  // surface *why* the refresh failed so the UI can say so honestly.
  const failure = describeCatalogFailure(lastError);
  const cached = await readCatalogCache(options.cachePath);
  if (cached) {
    return {
      catalog: cached.catalog,
      info: { source: "cache", fetchedAt: cached.fetchedAt, url: options.url, failure },
    };
  }
  throw lastError instanceof CatalogError
    ? lastError
    : new CatalogError(describeCatalogFailure(lastError).message, "network");
}

function parseAndValidate(text: string, url: string): Catalog {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new CatalogError(`Каталог повреждён: ответ не является корректным JSON (${url}).`, "bad_json");
  }
  return validateCatalog(parsed);
}

async function fetchCatalogText(
  url: string,
  signal: AbortSignal | undefined,
  attempts: number,
): Promise<string> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetch(url, {
        signal: createAttemptSignal(signal, DEFAULT_HTTP_TIMEOUT_MS),
        redirect: "follow",
      });
      if (response.url && new URL(response.url).protocol !== "https:") {
        throw new CatalogError("URL каталога был перенаправлен на не-https.", "invalid");
      }
      if (!response.ok) {
        const failure = httpFailure(response.status, url);
        if (isTransientHttpStatus(response.status) && attempt < attempts) {
          lastError = failure;
          await delay(retryDelayMs(attempt));
          continue;
        }
        throw failure;
      }
      const text = await response.text();
      if (text.length > CATALOG_MAX_BYTES) {
        throw new CatalogError("Каталог слишком большой (>2 МБ).", "invalid");
      }
      return text;
    } catch (error) {
      if (error instanceof CatalogError) throw error;
      if (isExternalAbort(error, signal)) throw error;
      lastError = error;
      if (attempt < attempts) {
        await delay(retryDelayMs(attempt));
        continue;
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError ?? "Не удалось загрузить каталог"));
}

interface CatalogCacheFile {
  fetchedAt: string;
  url: string;
  catalog: Catalog;
}

export async function readCatalogCache(cachePath: string): Promise<CatalogCacheFile | null> {
  try {
    const raw = await readFile(cachePath, "utf8");
    const parsed = JSON.parse(raw) as CatalogCacheFile;
    if (!parsed?.catalog?.packs) return null;
    return parsed;
  } catch {
    return null;
  }
}
