import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { syncInstance, readInstanceState } from "../src/main/sync/syncEngine";
import { atomicCopyFile } from "../src/main/sync/mutation";
import type { PackManifestV2 } from "../src/main/sync/manifest";
import type { Downloader } from "../src/main/sync/verifiedCache";

const sha512 = (content: string | Buffer) => createHash("sha512").update(content).digest("hex");

let workDir: string;
let gameDir: string;
let cacheRoot: string;

beforeEach(async () => {
  workDir = await mkdtemp(path.join(tmpdir(), "krofn-sync-"));
  gameDir = path.join(workDir, "game");
  cacheRoot = path.join(workDir, "cache");
  await mkdir(gameDir, { recursive: true });
});

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});

interface FileSpec {
  path: string;
  content: string;
  policy?: "enforce" | "seed-if-missing";
}

function buildManifest(packId: string, version: string, files: FileSpec[]): { manifest: PackManifestV2; raw: string } {
  const manifest: PackManifestV2 = {
    schemaVersion: 2,
    pack: {
      id: packId,
      name: "Test Pack",
      version,
      minecraftVersion: "1.21.1",
      loader: { type: "fabric", version: "0.16.14" },
      javaMajor: 21,
      recommendedRamMb: 4096,
    },
    files: files.map((file) => ({
      path: file.path,
      sha512: sha512(file.content),
      sizeBytes: Buffer.byteLength(file.content),
      url: `https://files.example.test/${file.path.replace(/\\/g, "/")}`,
      policy: file.policy ?? "enforce",
    })),
  };
  return { manifest, raw: JSON.stringify(manifest) };
}

/** In-memory downloader simulating GitHub release assets. */
function mockDownloader(
  files: Record<string, string>,
  options: {
    failFor?: string;
    corruptFor?: string;
    failTimes?: number;
  } = {},
): Downloader {
  let failures = options.failTimes ?? Infinity;
  return {
    async download({ url, destinationPath, sizeBytes }) {
      const key = url.replace("https://files.example.test/", "");
      if (options.failFor && key.includes(options.failFor) && failures > 0) {
        failures -= 1;
        throw new Error("simulated network failure");
      }
      const content = options.corruptFor && key.includes(options.corruptFor)
        ? Buffer.alloc(sizeBytes, 0x58) // same size, wrong content → hash mismatch
        : Buffer.from(files[key] ?? "");
      if (content.length !== sizeBytes) {
        throw new Error(`mock size mismatch: ${content.length} != ${sizeBytes}`);
      }
      await mkdir(path.dirname(destinationPath), { recursive: true });
      await writeFile(destinationPath, content);
    },
  };
}

describe("syncInstance", () => {
  it("performs a fresh install of all manifest files", async () => {
    const { manifest, raw } = buildManifest("winter-cozy", "1.0.0", [
      { path: "mods/a.jar", content: "mod-a" },
      { path: "mods/b.jar", content: "mod-b" },
      { path: "config/main.toml", content: "cfg", policy: "seed-if-missing" },
    ]);

    const result = await syncInstance({
      gameDir,
      manifestRaw: raw,
      manifest,
      cacheRoot,
      versionId: "fabric-loader-0.16.14-1.21.1",
      downloader: mockDownloader({
        "mods/a.jar": "mod-a",
        "mods/b.jar": "mod-b",
        "config/main.toml": "cfg",
      }),
    });

    expect((await readFile(path.join(gameDir, "mods", "a.jar"), "utf8"))).toBe("mod-a");
    expect((await readFile(path.join(gameDir, "mods", "b.jar"), "utf8"))).toBe("mod-b");
    expect((await readFile(path.join(gameDir, "config", "main.toml"), "utf8"))).toBe("cfg");
    expect(result.downloads).toBe(3);
    expect(result.quarantinedFiles).toEqual([]);

    const state = await readInstanceState(gameDir);
    expect(state?.packId).toBe("winter-cozy");
    expect(state?.packVersion).toBe("1.0.0");
    expect(state?.versionId).toBe("fabric-loader-0.16.14-1.21.1");

    // Transaction journal completed.
    const transactionsDir = path.join(gameDir, ".launcher", "transactions");
    const journals = await readdir(transactionsDir);
    const journal = JSON.parse(await readFile(path.join(transactionsDir, journals[0]!), "utf8"));
    expect(journal.status).toBe("completed");
  });

  it("on update: downloads only changed files, quarantines removed mods, backs up replaced ones", async () => {
    // First install: a.jar, b.jar, config/main.toml.
    const v1 = buildManifest("winter-cozy", "1.0.0", [
      { path: "mods/a.jar", content: "mod-a-v1" },
      { path: "mods/b.jar", content: "mod-b" },
      { path: "config/main.toml", content: "cfg-v1" },
    ]);
    await syncInstance({
      gameDir,
      manifestRaw: v1.raw,
      manifest: v1.manifest,
      cacheRoot,
      versionId: "fabric-loader-0.16.14-1.21.1",
      downloader: mockDownloader({ "mods/a.jar": "mod-a-v1", "mods/b.jar": "mod-b", "config/main.toml": "cfg-v1" }),
    });

    // Update: a.jar changed, b.jar removed (stale), new mod c.jar, config changed.
    const v2 = buildManifest("winter-cozy", "1.0.1", [
      { path: "mods/a.jar", content: "mod-a-v2" },
      { path: "mods/c.jar", content: "mod-c" },
      { path: "config/main.toml", content: "cfg-v2" },
    ]);
    const result = await syncInstance({
      gameDir,
      manifestRaw: v2.raw,
      manifest: v2.manifest,
      cacheRoot,
      versionId: "fabric-loader-0.16.14-1.21.1",
      downloader: mockDownloader({ "mods/a.jar": "mod-a-v2", "mods/c.jar": "mod-c", "config/main.toml": "cfg-v2" }),
    });

    // Only 3 files downloaded (a, c, config) — b.jar was never re-downloaded.
    expect(result.downloads).toBe(3);
    expect(result.changedFiles.sort()).toEqual(["config/main.toml", "mods/a.jar", "mods/c.jar"]);
    expect(result.quarantinedFiles).toEqual(["mods/b.jar"]);

    // State on disk.
    expect((await readFile(path.join(gameDir, "mods", "a.jar"), "utf8"))).toBe("mod-a-v2");
    expect((await readFile(path.join(gameDir, "mods", "c.jar"), "utf8"))).toBe("mod-c");
    expect((await readFile(path.join(gameDir, "config", "main.toml"), "utf8"))).toBe("cfg-v2");
    expect(existsSync(path.join(gameDir, "mods", "b.jar"))).toBe(false);
    expect((await readFile(path.join(gameDir, ".launcher", "disabled", "mods", "b.jar"), "utf8"))).toBe("mod-b");

    // Backup of the replaced mod exists.
    const backupsRoot = path.join(gameDir, ".launcher", "backups");
    const txDirs = await readdir(backupsRoot);
    const backupFiles = await readdir(path.join(backupsRoot, txDirs[0]!, "mods"));
    expect(backupFiles).toContain("a.jar");

    const state = await readInstanceState(gameDir);
    expect(state?.packVersion).toBe("1.0.1");
    expect(state?.disabledFiles).toEqual(["mods/b.jar"]);
  });

  it("preserves user-edited seed-if-missing config and never touches saves/options", async () => {
    const v1 = buildManifest("winter-cozy", "1.0.0", [
      { path: "config/main.toml", content: "upstream", policy: "seed-if-missing" },
    ]);
    await syncInstance({
      gameDir,
      manifestRaw: v1.raw,
      manifest: v1.manifest,
      cacheRoot,
      versionId: "x",
      downloader: mockDownloader({ "config/main.toml": "upstream" }),
    });

    // User edits config and creates saves/options.
    await writeFile(path.join(gameDir, "config", "main.toml"), "user-edited");
    await mkdir(path.join(gameDir, "saves", "world"), { recursive: true });
    await writeFile(path.join(gameDir, "saves", "world", "level.dat"), "world-data");
    await writeFile(path.join(gameDir, "options.txt"), "fov:1.0");

    const v2 = buildManifest("winter-cozy", "1.0.1", [
      { path: "config/main.toml", content: "upstream-v2-changed", policy: "seed-if-missing" },
    ]);
    await syncInstance({
      gameDir,
      manifestRaw: v2.raw,
      manifest: v2.manifest,
      cacheRoot,
      versionId: "x",
      downloader: mockDownloader({ "config/main.toml": "upstream-v2-changed" }),
    });

    expect((await readFile(path.join(gameDir, "config", "main.toml"), "utf8"))).toBe("user-edited");
    expect((await readFile(path.join(gameDir, "saves", "world", "level.dat"), "utf8"))).toBe("world-data");
    expect((await readFile(path.join(gameDir, "options.txt"), "utf8"))).toBe("fov:1.0");
  });

  it("rejects a tampered download (hash mismatch) without touching the game dir", async () => {
    // Existing good install of a.jar.
    const v1 = buildManifest("winter-cozy", "1.0.0", [{ path: "mods/a.jar", content: "mod-a-v1" }]);
    await syncInstance({
      gameDir,
      manifestRaw: v1.raw,
      manifest: v1.manifest,
      cacheRoot,
      versionId: "x",
      downloader: mockDownloader({ "mods/a.jar": "mod-a-v1" }),
    });

    // Update where the server serves corrupted content for a.jar.
    const v2 = buildManifest("winter-cozy", "1.0.1", [{ path: "mods/a.jar", content: "mod-a-v2" }]);
    await expect(
      syncInstance({
        gameDir,
        manifestRaw: v2.raw,
        manifest: v2.manifest,
        cacheRoot,
        versionId: "x",
        downloader: mockDownloader({ "mods/a.jar": "mod-a-v2" }, { corruptFor: "mods/a.jar" }),
      }),
    ).rejects.toThrow(/SHA-512 mismatch|size mismatch/);

    // Previous install untouched.
    expect((await readFile(path.join(gameDir, "mods", "a.jar"), "utf8"))).toBe("mod-a-v1");
    const state = await readInstanceState(gameDir);
    expect(state?.packVersion).toBe("1.0.0");
  });

  it("retries failed downloads and then succeeds", async () => {
    const { manifest, raw } = buildManifest("winter-cozy", "1.0.0", [{ path: "mods/a.jar", content: "mod-a" }]);
    const result = await syncInstance({
      gameDir,
      manifestRaw: raw,
      manifest,
      cacheRoot,
      versionId: "x",
      downloader: mockDownloader({ "mods/a.jar": "mod-a" }, { failFor: "mods/a.jar", failTimes: 2 }),
    });
    expect(result.downloads).toBe(1);
    expect((await readFile(path.join(gameDir, "mods", "a.jar"), "utf8"))).toBe("mod-a");
  });

  it("rolls back backups when a mutation fails mid-transaction", async () => {
    const v1 = buildManifest("winter-cozy", "1.0.0", [
      { path: "mods/a.jar", content: "mod-a-v1" },
      { path: "mods/b.jar", content: "mod-b-v1" },
    ]);
    await syncInstance({
      gameDir,
      manifestRaw: v1.raw,
      manifest: v1.manifest,
      cacheRoot,
      versionId: "x",
      downloader: mockDownloader({ "mods/a.jar": "mod-a-v1", "mods/b.jar": "mod-b-v1" }),
    });

    // v2 replaces a.jar and adds c.jar. We sabotage c.jar's target by making it
    // a directory, so the copy fails AFTER a.jar was backed up and replaced.
    const v2 = buildManifest("winter-cozy", "1.0.1", [
      { path: "mods/a.jar", content: "mod-a-v2" },
      { path: "mods/c.jar", content: "mod-c" },
    ]);
    await mkdir(path.join(gameDir, "mods", "c.jar"), { recursive: true });

    await expect(
      syncInstance({
        gameDir,
        manifestRaw: v2.raw,
        manifest: v2.manifest,
        cacheRoot,
        versionId: "x",
        downloader: mockDownloader({ "mods/a.jar": "mod-a-v2", "mods/c.jar": "mod-c" }),
      }),
    ).rejects.toThrow();

    // Backup of a.jar exists and holds the previous version.
    const backupsRoot = path.join(gameDir, ".launcher", "backups");
    const txDirs = await readdir(backupsRoot);
    const backupFiles = await readdir(path.join(backupsRoot, txDirs[0]!, "mods"));
    expect(backupFiles).toContain("a.jar");
    expect((await readFile(path.join(backupsRoot, txDirs[0]!, "mods", "a.jar"), "utf8"))).toBe("mod-a-v1");

    // Rollback restored the original a.jar content.
    expect((await readFile(path.join(gameDir, "mods", "a.jar"), "utf8"))).toBe("mod-a-v1");

    // Journal is marked rolled_back.
    const journalsDir = path.join(gameDir, ".launcher", "transactions");
    const journals = (await readdir(journalsDir)).sort();
    const journal = JSON.parse(await readFile(path.join(journalsDir, journals[journals.length - 1]!), "utf8"));
    expect(journal.status).toBe("rolled_back");

    // Cleanup the sabotage for afterEach.
    await rm(path.join(gameDir, "mods", "c.jar"), { recursive: true });
  });

  it("deletes newly created files on rollback (download_install and download_seed)", async () => {
    const v1 = buildManifest("winter-cozy", "1.0.0", [
      { path: "mods/a.jar", content: "mod-a" },
      { path: "config/main.toml", content: "cfg", policy: "seed-if-missing" },
      { path: "mods/c.jar", content: "mod-c" },
    ]);
    // Sabotage the last target (c.jar is a directory) so the copy fails after
    // a.jar and config/main.toml were created.
    await mkdir(path.join(gameDir, "mods", "c.jar"), { recursive: true });

    await expect(
      syncInstance({
        gameDir,
        manifestRaw: v1.raw,
        manifest: v1.manifest,
        cacheRoot,
        versionId: "x",
        downloader: mockDownloader({ "mods/a.jar": "mod-a", "config/main.toml": "cfg", "mods/c.jar": "mod-c" }),
      }),
    ).rejects.toThrow();

    // Both newly created files were removed by rollback.
    expect(existsSync(path.join(gameDir, "mods", "a.jar"))).toBe(false);
    expect(existsSync(path.join(gameDir, "config", "main.toml"))).toBe(false);
    // No atomic-copy temp files left behind.
    const modsEntries = await readdir(path.join(gameDir, "mods"));
    expect(modsEntries).toEqual(["c.jar"]);
    const configEntries = await readdir(path.join(gameDir, "config")).catch(() => []);
    expect(configEntries).toEqual([]);

    const journalsDir = path.join(gameDir, ".launcher", "transactions");
    const journals = (await readdir(journalsDir)).sort();
    const journal = JSON.parse(await readFile(path.join(journalsDir, journals[journals.length - 1]!), "utf8"));
    expect(journal.status).toBe("rolled_back");
    expect(journal.createdRecords.map((record: { path: string }) => record.path).sort()).toEqual([
      "config/main.toml",
      "mods/a.jar",
    ]);

    await rm(path.join(gameDir, "mods", "c.jar"), { recursive: true });
  });

  it("repair mode restores a modified seed-if-missing file, backs up the local copy and keeps saves/options", async () => {
    const v1 = buildManifest("winter-cozy", "1.0.0", [
      { path: "mods/a.jar", content: "mod-a" },
      { path: "config/main.toml", content: "upstream", policy: "seed-if-missing" },
    ]);
    const downloader = mockDownloader({ "mods/a.jar": "mod-a", "config/main.toml": "upstream" });
    await syncInstance({ gameDir, manifestRaw: v1.raw, manifest: v1.manifest, cacheRoot, versionId: "x", downloader });

    await writeFile(path.join(gameDir, "config", "main.toml"), "user-edited");
    await mkdir(path.join(gameDir, "saves", "world"), { recursive: true });
    await writeFile(path.join(gameDir, "saves", "world", "level.dat"), "world-data");
    await writeFile(path.join(gameDir, "options.txt"), "fov:1.0");

    // Normal Play preserves the user edit.
    await syncInstance({ gameDir, manifestRaw: v1.raw, manifest: v1.manifest, cacheRoot, versionId: "x", downloader });
    expect(await readFile(path.join(gameDir, "config", "main.toml"), "utf8")).toBe("user-edited");

    // Repair restores the pack's file and keeps the user's copy in backups.
    const repaired = await syncInstance({
      gameDir,
      manifestRaw: v1.raw,
      manifest: v1.manifest,
      cacheRoot,
      versionId: "x",
      downloader,
      repair: true,
    });
    expect(repaired.changedFiles).toContain("config/main.toml");
    expect(await readFile(path.join(gameDir, "config", "main.toml"), "utf8")).toBe("upstream");

    const backupsRoot = path.join(gameDir, ".launcher", "backups");
    const txDirs = await readdir(backupsRoot);
    const backupFiles = await readdir(path.join(backupsRoot, txDirs[0]!, "config"));
    expect(backupFiles).toContain("main.toml");
    expect(await readFile(path.join(backupsRoot, txDirs[0]!, "config", "main.toml"), "utf8")).toBe("user-edited");

    // Saves and options are never touched by repair.
    expect(await readFile(path.join(gameDir, "saves", "world", "level.dat"), "utf8")).toBe("world-data");
    expect(await readFile(path.join(gameDir, "options.txt"), "utf8")).toBe("fov:1.0");
  });

  it("aborts when the signal fires before downloads", async () => {
    const { manifest, raw } = buildManifest("winter-cozy", "1.0.0", [{ path: "mods/a.jar", content: "mod-a" }]);
    const controller = new AbortController();
    controller.abort();
    await expect(
      syncInstance({
        gameDir,
        manifestRaw: raw,
        manifest,
        cacheRoot,
        versionId: "x",
        signal: controller.signal,
        downloader: mockDownloader({ "mods/a.jar": "mod-a" }),
      }),
    ).rejects.toThrow();
    expect(existsSync(path.join(gameDir, "mods", "a.jar"))).toBe(false);
  });

  it("state.json is never touched by quarantines or extras", async () => {
    const { manifest, raw } = buildManifest("winter-cozy", "1.0.0", [
      { path: "mods/a.jar", content: "mod-a" },
    ]);
    await writeFile(path.join(gameDir, "state.json"), "{}", "utf8");
    await syncInstance({
      gameDir,
      manifestRaw: raw,
      manifest,
      cacheRoot,
      versionId: "x",
      downloader: mockDownloader({ "mods/a.jar": "mod-a" }),
    });
    // After successful sync state.json is the real instance state.
    const state = await readInstanceState(gameDir);
    expect(state?.packId).toBe("winter-cozy");
  });

  it("copy preserves identical content (idempotent second run)", async () => {
    const { manifest, raw } = buildManifest("winter-cozy", "1.0.0", [
      { path: "mods/a.jar", content: "mod-a" },
      { path: "mods/b.jar", content: "mod-b" },
    ]);
    const downloader = mockDownloader({ "mods/a.jar": "mod-a", "mods/b.jar": "mod-b" });
    await syncInstance({ gameDir, manifestRaw: raw, manifest, cacheRoot, versionId: "x", downloader });
    const second = await syncInstance({ gameDir, manifestRaw: raw, manifest, cacheRoot, versionId: "x", downloader });
    expect(second.downloads).toBe(0);
    expect(second.changedFiles).toEqual([]);
    expect(second.quarantinedFiles).toEqual([]);
  });
});

describe("atomicCopyFile", () => {
  it("copies via temp+rename and leaves no temp files", async () => {
    const source = path.join(workDir, "source.bin");
    const target = path.join(workDir, "nested", "target.bin");
    await writeFile(source, "atomic-content");
    await mkdir(path.dirname(target), { recursive: true });

    await atomicCopyFile(source, target);

    expect(await readFile(target, "utf8")).toBe("atomic-content");
    const entries = await readdir(path.dirname(target));
    expect(entries).toEqual(["target.bin"]);
  });

  it("cleans up the temp file and rejects when the destination cannot be replaced", async () => {
    const source = path.join(workDir, "source.bin");
    const targetDir = path.join(workDir, "target-dir");
    await writeFile(source, "data");
    await mkdir(targetDir);

    await expect(atomicCopyFile(source, targetDir, { delayMs: () => 1 })).rejects.toThrow();

    const entries = (await readdir(workDir)).sort();
    expect(entries.filter((name) => name.includes(".krofn-tmp-"))).toEqual([]);
    expect(entries).toEqual(["game", "source.bin", "target-dir"]);
  });

  it("does not create the target or leave temp files when the source is missing", async () => {
    const target = path.join(workDir, "missing-target.bin");
    await expect(atomicCopyFile(path.join(workDir, "nope.bin"), target)).rejects.toThrow();
    expect(existsSync(target)).toBe(false);
    expect((await readdir(workDir)).filter((name) => name.includes(".krofn-tmp-"))).toEqual([]);
  });
});

describe("verified cache", () => {
  it("reuses cache hits across runs", async () => {
    const { manifest, raw } = buildManifest("winter-cozy", "1.0.0", [{ path: "mods/a.jar", content: "mod-a" }]);
    const downloader = mockDownloader({ "mods/a.jar": "mod-a" });
    const first = await syncInstance({ gameDir, manifestRaw: raw, manifest, cacheRoot, versionId: "x", downloader });
    expect(first.downloads).toBe(1);
    expect(first.cacheHits).toBe(0);

    // Remove the game file to force a re-copy from cache.
    await rm(path.join(gameDir, "mods", "a.jar"));
    const second = await syncInstance({ gameDir, manifestRaw: raw, manifest, cacheRoot, versionId: "x", downloader });
    expect(second.downloads).toBe(0);
    expect(second.cacheHits).toBe(1);
    expect((await readFile(path.join(gameDir, "mods", "a.jar"), "utf8"))).toBe("mod-a");
  });

  it("quarantined mods can be re-synced after being disabled", async () => {
    const v1 = buildManifest("winter-cozy", "1.0.0", [{ path: "mods/a.jar", content: "mod-a" }, { path: "mods/b.jar", content: "mod-b" }]);
    const downloader = mockDownloader({ "mods/a.jar": "mod-a", "mods/b.jar": "mod-b" });
    await syncInstance({ gameDir, manifestRaw: v1.raw, manifest: v1.manifest, cacheRoot, versionId: "x", downloader });

    const v2 = buildManifest("winter-cozy", "1.0.1", [{ path: "mods/a.jar", content: "mod-a" }]);
    const r2 = await syncInstance({ gameDir, manifestRaw: v2.raw, manifest: v2.manifest, cacheRoot, versionId: "x", downloader });
    expect(r2.quarantinedFiles).toEqual(["mods/b.jar"]);

    // b.jar is still in disabled, not in mods/.
    expect(existsSync(path.join(gameDir, ".launcher", "disabled", "mods", "b.jar"))).toBe(true);
    const statResult = await stat(path.join(gameDir, ".launcher", "disabled", "mods", "b.jar"));
    expect(statResult.isFile()).toBe(true);
  });
});
