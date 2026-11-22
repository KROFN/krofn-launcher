import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { fetchCatalog, readCatalogCache, CatalogError, validateCatalog } from "../src/main/catalog";

let workDir: string;

beforeEach(async () => {
  workDir = await mkdtemp(path.join(tmpdir(), "krofn-catalog-"));
});

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});

const validCatalog = {
  schemaVersion: 1,
  packs: [
    {
      id: "winter-cozy",
      name: "Зимняя сборка",
      description: "Fabric 1.21.1 · друзья",
      latestVersion: "1.0.2",
      manifestUrl: "https://github.com/OWNER/PACKS/releases/download/winter-cozy-v1.0.2/manifest.json",
    },
  ],
};

describe("validateCatalog", () => {
  it("accepts a valid catalog", () => {
    const catalog = validateCatalog(validCatalog);
    expect(catalog.packs).toHaveLength(1);
    expect(catalog.packs[0]?.id).toBe("winter-cozy");
  });

  it("rejects invalid pack entries", () => {
    expect(() =>
      validateCatalog({
        schemaVersion: 1,
        packs: [
          { id: "OK", name: "x", description: "", latestVersion: "1.0.0", manifestUrl: "https://example.com/m.json" },
        ],
      }),
    ).toThrow(CatalogError);
    expect(() =>
      validateCatalog({
        schemaVersion: 1,
        packs: [
          { id: "winter-cozy", name: "x", description: "", latestVersion: "1.0.0", manifestUrl: "http://example.com/m.json" },
        ],
      }),
    ).toThrow(CatalogError);
  });

  it("rejects wrong schemaVersion", () => {
    expect(() => validateCatalog({ schemaVersion: 2, packs: [] })).toThrow(CatalogError);
  });
});

describe("fetchCatalog", () => {
  it("fetches over https and caches the result", async () => {
    const cachePath = path.join(workDir, "catalog-cache.json");
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify(validCatalog), { status: 200 })) as typeof fetch;
    try {
      const { catalog, info } = await fetchCatalog({ url: "https://catalog.example.test/catalog.json", cachePath });
      expect(info.source).toBe("network");
      expect(catalog.packs).toHaveLength(1);
      const cached = await readCatalogCache(cachePath);
      expect(cached?.catalog.packs[0]?.id).toBe("winter-cozy");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("falls back to cache on network failure", async () => {
    const cachePath = path.join(workDir, "catalog-cache.json");
    await writeFile(
      cachePath,
      JSON.stringify({ fetchedAt: "2026-01-01T00:00:00.000Z", url: "https://catalog.example.test/catalog.json", catalog: validCatalog }),
      "utf8",
    );
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new Error("offline");
    }) as typeof fetch;
    try {
      const { catalog, info } = await fetchCatalog({ url: "https://catalog.example.test/catalog.json", cachePath });
      expect(info.source).toBe("cache");
      expect(catalog.packs).toHaveLength(1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("throws when network fails and no cache exists", async () => {
    const cachePath = path.join(workDir, "no-cache.json");
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response("boom", { status: 500 })) as typeof fetch;
    try {
      await expect(fetchCatalog({ url: "https://catalog.example.test/catalog.json", cachePath })).rejects.toThrow(CatalogError);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("rejects invalid catalog from network without caching it", async () => {
    const cachePath = path.join(workDir, "catalog-cache.json");
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response(JSON.stringify({ schemaVersion: 1, packs: "nope" }), { status: 200 })) as typeof fetch;
    try {
      await expect(fetchCatalog({ url: "https://catalog.example.test/catalog.json", cachePath })).rejects.toThrow(CatalogError);
      expect(await readCatalogCache(cachePath)).toBeNull();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
