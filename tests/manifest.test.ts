import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { findManagedScope, isProtectedGamePath, parsePackManifest, validatePackManifest } from "../src/main/sync/manifest";

const sha512 = (content: string) => createHash("sha512").update(content).digest("hex");

function validManifest(overrides: Partial<Record<string, unknown>> = {}, files?: unknown[]) {
  return {
    schemaVersion: 2,
    pack: {
      id: "winter-cozy",
      name: "Зимняя сборка",
      version: "1.0.2",
      minecraftVersion: "1.21.1",
      loader: { type: "fabric", version: "0.16.14" },
      javaMajor: 21,
      recommendedRamMb: 4096,
      ...overrides,
    },
    files: files ?? [
      {
        path: "mods/some-mod.jar",
        sha512: sha512("mod"),
        sizeBytes: 3,
        url: "https://github.com/OWNER/PACKS/releases/download/v1.0.0/some-mod.jar",
        policy: "enforce",
      },
    ],
  };
}

describe("validatePackManifest", () => {
  it("accepts a valid manifest", () => {
    const result = validatePackManifest(validManifest());
    expect(result.ok).toBe(true);
    expect(result.manifest?.pack.id).toBe("winter-cozy");
    expect(result.manifest?.files).toHaveLength(1);
  });

  it("rejects schema version 1", () => {
    const candidate = validManifest();
    (candidate as { schemaVersion: number }).schemaVersion = 1;
    const result = validatePackManifest(candidate);
    expect(result.ok).toBe(false);
    expect(result.issues.some((issue) => issue.code === "unsupported_schema_version")).toBe(true);
  });

  it("rejects loader version 'latest'", () => {
    const result = validatePackManifest(validManifest({ loader: { type: "fabric", version: "latest" } }));
    expect(result.ok).toBe(false);
    expect(result.issues.some((issue) => issue.code === "loader_version_latest")).toBe(true);
  });

  it("rejects unsupported loader types", () => {
    const result = validatePackManifest(validManifest({ loader: { type: "quilt", version: "0.20.0" } }));
    expect(result.ok).toBe(false);
    expect(result.issues.some((issue) => issue.code === "unsupported_loader_type")).toBe(true);
  });

  it.each([
    "../escape.jar",
    "/abs/path.jar",
    "C:\\evil.jar",
    "\\\\server\\share\\evil.jar",
    "mods\\bad-separator.jar",
    "saves/world/level.dat",
    "options.txt",
    "logs/latest.log",
    "some-random/file.txt",
    ".launcher/transactions/x.json",
  ])("rejects unsafe or out-of-scope path %s", (path) => {
    const result = validatePackManifest(validManifest({}, [
      {
        path,
        sha512: sha512("x"),
        sizeBytes: 1,
        url: "https://example.com/file",
        policy: "enforce",
      },
    ]));
    expect(result.ok).toBe(false);
  });

  it("rejects non-https urls", () => {
    const result = validatePackManifest(validManifest({}, [
      { path: "mods/a.jar", sha512: sha512("a"), sizeBytes: 1, url: "http://example.com/a.jar", policy: "enforce" },
    ]));
    expect(result.ok).toBe(false);
    expect(result.issues.some((issue) => issue.code === "invalid_source_url")).toBe(true);
  });

  it("rejects malformed sha512 and bad sizes", () => {
    const result = validatePackManifest(validManifest({}, [
      { path: "mods/a.jar", sha512: "deadbeef", sizeBytes: 0, url: "https://example.com/a.jar", policy: "enforce" },
    ]));
    expect(result.ok).toBe(false);
    expect(result.issues.some((issue) => issue.code === "invalid_sha512")).toBe(true);
    expect(result.issues.some((issue) => issue.code === "invalid_size_bytes")).toBe(true);
  });

  it("rejects duplicate paths", () => {
    const manifest = validManifest({}, [
      { path: "mods/a.jar", sha512: sha512("a"), sizeBytes: 1, url: "https://example.com/a", policy: "enforce" },
      { path: "mods/A.jar", sha512: sha512("b"), sizeBytes: 1, url: "https://example.com/b", policy: "enforce" },
    ]);
    const result = validatePackManifest(manifest);
    expect(result.ok).toBe(false);
    expect(result.issues.some((issue) => issue.code === "duplicate_file_path")).toBe(true);
  });

  it("rejects pack id mismatch against the catalog", () => {
    const result = parsePackManifest(JSON.stringify(validManifest()), { expectedPackId: "other-pack" });
    expect(result.ok).toBe(false);
    expect(result.issues[0]?.code).toBe("pack_id_mismatch");
  });

  it("allows config/resourcepacks/shaderpacks scopes and seed policy", () => {
    const result = validatePackManifest(validManifest({}, [
      { path: "config/mod.toml", sha512: sha512("cfg"), sizeBytes: 3, url: "https://example.com/cfg", policy: "seed-if-missing" },
      { path: "resourcepacks/pack.zip", sha512: sha512("rp"), sizeBytes: 2, url: "https://example.com/rp", policy: "enforce" },
      { path: "shaderpacks/shader.zip", sha512: sha512("sp"), sizeBytes: 2, url: "https://example.com/sp", policy: "enforce" },
      { path: "config/deep/nested/file.json", sha512: sha512("n"), sizeBytes: 1, url: "https://example.com/n", policy: "enforce" },
    ]));
    expect(result.ok).toBe(true);
    expect(result.manifest?.files).toHaveLength(4);
  });
});

describe("scope helpers", () => {
  it("classifies managed scopes", () => {
    expect(findManagedScope("mods/a.jar")).toBe("mods");
    expect(findManagedScope("mods/a.txt")).toBeNull();
    expect(findManagedScope("config/x.toml")).toBe("config");
    expect(findManagedScope("resourcepacks/p.zip")).toBe("resourcepacks");
    expect(findManagedScope("shaderpacks/s.zip")).toBe("shaderpacks");
    expect(findManagedScope("saves/w.zip")).toBeNull();
  });

  it("marks protected game paths", () => {
    expect(isProtectedGamePath("options.txt")).toBe(true);
    expect(isProtectedGamePath("saves/New World/level.dat")).toBe(true);
    expect(isProtectedGamePath("screenshots/shot.png")).toBe(true);
    expect(isProtectedGamePath("logs/latest.log")).toBe(true);
    expect(isProtectedGamePath("servers.dat")).toBe(true);
    expect(isProtectedGamePath(".launcher/transactions/x.json")).toBe(true);
    expect(isProtectedGamePath("mods/a.jar")).toBe(false);
    expect(isProtectedGamePath("config/a.toml")).toBe(false);
  });
});
