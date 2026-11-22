// Catalog fetch + validation + offline cache fallback.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Catalog, CatalogFetchInfo, CatalogPackEntry } from "@shared/types";
import { isHttpsUrl } from "./sync/manifest";

const PACK_ID_PATTERN = /^[a-z0-9][a-z0-9-]{2,63}$/;
const CATALOG_MAX_BYTES = 2 * 1024 * 1024;

export class CatalogError extends Error {
  constructor(message: string, public readonly kind: "network" | "invalid", public readonly issues: string[] = []) {
    super(message);
    this.name = "CatalogError";
  }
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
    packs.push({
      id: e.id,
      name: e.name,
      description: e.description,
      latestVersion: e.latestVersion,
      manifestUrl: e.manifestUrl,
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
}

export async function fetchCatalog(options: FetchCatalogOptions): Promise<{ catalog: Catalog; info: CatalogFetchInfo }> {
  await mkdir(path.dirname(options.cachePath), { recursive: true });
  try {
    const response = await fetch(options.url, { signal: options.signal, redirect: "follow" });
    if (response.url && new URL(response.url).protocol !== "https:") {
      throw new CatalogError("URL каталога был перенаправлен на не-https.", "invalid");
    }
    if (!response.ok) {
      throw new CatalogError(`HTTP ${response.status} при загрузке каталога.`, "network");
    }
    const text = await response.text();
    if (text.length > CATALOG_MAX_BYTES) {
      throw new CatalogError("Каталог слишком большой.", "invalid");
    }
    const catalog = validateCatalog(JSON.parse(text));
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
    if (error instanceof CatalogError) {
      // fall through to cache
    } else if ((error as Error)?.name === "AbortError") {
      throw error;
    }
    const cached = await readCatalogCache(options.cachePath);
    if (cached) {
      return { catalog: cached.catalog, info: { source: "cache", fetchedAt: cached.fetchedAt, url: cached.url } };
    }
    if (error instanceof CatalogError) throw error;
    throw new CatalogError(
      `Не удалось загрузить каталог: ${error instanceof Error ? error.message : String(error)}`,
      "network",
    );
  }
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
