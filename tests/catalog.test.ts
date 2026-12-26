import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { fetchCatalog, readCatalogCache, CatalogError, validateCatalog, describeCatalogFailure } from "../src/main/catalog";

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

  it("accepts optional minecraftVersion and loader metadata", () => {
    const catalog = validateCatalog({
      schemaVersion: 1,
      packs: [
        {
          id: "winter-cozy",
          name: "Зимняя сборка",
          description: "",
          latestVersion: "1.0.0",
          manifestUrl: "https://example.com/m.json",
          minecraftVersion: "1.21.1",
          loader: { type: "fabric", version: "0.16.9" },
        },
      ],
    });
    expect(catalog.packs[0]?.minecraftVersion).toBe("1.21.1");
    expect(catalog.packs[0]?.loader).toEqual({ type: "fabric", version: "0.16.9" });
  });

  it("rejects bad loader metadata (latest or unknown type)", () => {
    expect(() =>
      validateCatalog({
        schemaVersion: 1,
        packs: [
          {
            id: "winter-cozy",
            name: "x",
            description: "",
            latestVersion: "1.0.0",
            manifestUrl: "https://example.com/m.json",
            loader: { type: "fabric", version: "latest" },
          },
        ],
      }),
    ).toThrow(CatalogError);
    expect(() =>
      validateCatalog({
        schemaVersion: 1,
        packs: [
          {
            id: "winter-cozy",
            name: "x",
            description: "",
            latestVersion: "1.0.0",
            manifestUrl: "https://example.com/m.json",
            loader: { type: "quilt", version: "1.0" },
          },
        ],
      }),
    ).toThrow(CatalogError);
    expect(() =>
      validateCatalog({
        schemaVersion: 1,
        packs: [
          {
            id: "winter-cozy",
            name: "x",
            description: "",
            latestVersion: "1.0.0",
            manifestUrl: "https://example.com/m.json",
            minecraftVersion: "not-a-version",
          },
        ],
      }),
    ).toThrow(CatalogError);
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

describe("fetchCatalog failure classification", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  async function fetchWith(statusOrError: number | Error, cachePath: string, attempts = 1) {
    return fetchCatalog({
      url: "https://catalog.example.test/catalog.json",
      cachePath,
      attempts,
    });
  }

  it("classifies 404 as http_not_found with the URL in the message", async () => {
    globalThis.fetch = (async () => new Response("404: Not Found", { status: 404 })) as typeof fetch;
    const cachePath = path.join(workDir, "c404.json");
    await expect(fetchWith(404, cachePath)).rejects.toMatchObject({
      kind: "http_not_found",
      message: expect.stringContaining("https://catalog.example.test/catalog.json"),
    });
  });

  it("classifies 403 as http_forbidden", async () => {
    globalThis.fetch = (async () => new Response("private", { status: 403 })) as typeof fetch;
    await expect(fetchWith(403, path.join(workDir, "c403.json"))).rejects.toMatchObject({ kind: "http_forbidden" });
  });

  it("classifies 500 as http_error and retries transient 5xx up to the attempt limit", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return new Response("boom", { status: 500 });
    }) as typeof fetch;
    await expect(fetchWith(500, path.join(workDir, "c500.json"), 3)).rejects.toMatchObject({ kind: "http_error" });
    expect(calls).toBe(3);
  });

  it("retries a transient 5xx and succeeds on a later attempt", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      if (calls === 1) return new Response("boom", { status: 503 });
      return new Response(JSON.stringify(validCatalog), { status: 200 });
    }) as typeof fetch;
    const { catalog, info } = await fetchWith(0, path.join(workDir, "c503.json"), 3);
    expect(calls).toBe(2);
    expect(info.source).toBe("network");
    expect(catalog.packs).toHaveLength(1);
  });

  it("does not retry 404", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return new Response("missing", { status: 404 });
    }) as typeof fetch;
    await expect(fetchWith(404, path.join(workDir, "c404-retry.json"), 3)).rejects.toMatchObject({ kind: "http_not_found" });
    expect(calls).toBe(1);
  });

  it("classifies broken JSON as bad_json, not network", async () => {
    globalThis.fetch = (async () => new Response("<html>oops</html>", { status: 200 })) as typeof fetch;
    const cachePath = path.join(workDir, "cbad.json");
    const { CatalogError: CE } = await import("../src/main/catalog");
    try {
      await fetchWith(200, cachePath);
      expect.unreachable("must throw");
    } catch (error) {
      expect(error).toBeInstanceOf(CE);
      expect((error as CatalogError).kind).toBe("bad_json");
      expect((error as CatalogError).message).toContain("JSON");
    }
    expect(await readCatalogCache(cachePath)).toBeNull();
  });

  it("retries network failures and succeeds on a later attempt", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      if (calls < 3) throw new TypeError("fetch failed");
      return new Response(JSON.stringify(validCatalog), { status: 200 });
    }) as typeof fetch;
    const cachePath = path.join(workDir, "cretry.json");
    const { catalog, info } = await fetchWith(0, cachePath, 3);
    expect(calls).toBe(3);
    expect(info.source).toBe("network");
    expect(catalog.packs).toHaveLength(1);
  });

  it("returns cached catalog with failure info when refresh fails", async () => {
    const cachePath = path.join(workDir, "cfallback.json");
    await writeFile(
      cachePath,
      JSON.stringify({ fetchedAt: "2026-01-01T00:00:00.000Z", url: "https://catalog.example.test/catalog.json", catalog: validCatalog }),
      "utf8",
    );
    globalThis.fetch = (async () => new Response("404: Not Found", { status: 404 })) as typeof fetch;
    const { catalog, info } = await fetchWith(404, cachePath);
    expect(info.source).toBe("cache");
    expect(info.failure?.kind).toBe("http_not_found");
    expect(catalog.packs).toHaveLength(1);
  });

  it("describeCatalogFailure produces user-facing messages", async () => {
    const notFound = new CatalogError("Каталог не найден (HTTP 404): https://x/catalog.json.", "http_not_found");
    expect(describeCatalogFailure(notFound).kind).toBe("http_not_found");
    expect(describeCatalogFailure(notFound).message).toContain("404");
    const plain = new Error("offline");
    const described = describeCatalogFailure(plain);
    expect(described.kind).toBe("network");
    expect(described.message).toContain("offline");
  });
});
