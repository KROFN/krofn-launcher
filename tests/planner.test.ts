import { createHash } from "node:crypto";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { buildPlan } from "../src/main/sync/planner";
import type { PackManifestV2 } from "../src/main/sync/manifest";
import type { ScannedFile } from "../src/main/sync/scanner";

const sha512 = (content: string) => createHash("sha512").update(content).digest("hex");

let workDir: string;

beforeEach(async () => {
  workDir = await mkdtemp(path.join(tmpdir(), "krofn-planner-"));
  await mkdir(path.join(workDir, "mods"), { recursive: true });
});

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});

function manifest(files: Array<{ path: string; content?: string; policy?: string }>): PackManifestV2 {
  return {
    schemaVersion: 2,
    pack: {
      id: "winter-cozy",
      name: "Зимняя сборка",
      version: "1.0.0",
      minecraftVersion: "1.21.1",
      loader: { type: "fabric", version: "0.16.14" },
      javaMajor: 21,
      recommendedRamMb: 4096,
    },
    files: files.map((file) => {
      const content = file.content ?? `${file.path}-content`;
      return {
        path: file.path,
        sha512: sha512(content),
        sizeBytes: Buffer.byteLength(content),
        url: `https://example.com/${encodeURIComponent(file.path)}`,
        policy: (file.policy ?? "enforce") as "enforce" | "seed-if-missing",
      };
    }),
  };
}

async function writeLocal(relativePath: string, content: string): Promise<void> {
  const absolute = path.join(workDir, ...relativePath.split("/"));
  await mkdir(path.dirname(absolute), { recursive: true });
  await writeFile(absolute, content);
}

describe("buildPlan", () => {
  it("plans download_install for missing enforce files", async () => {
    const manifestV2 = manifest([{ path: "mods/a.jar" }]);
    const plan = await buildPlan({ manifest: manifestV2, gameDir: workDir });
    expect(plan.entries.find((entry) => entry.path === "mods/a.jar")?.action).toBe("download_install");
    expect(plan.summary.toInstall).toBe(1);
    expect(plan.summary.downloadsBytes).toBe(Buffer.byteLength("mods/a.jar-content"));
  });

  it("plans download_seed for missing seed-if-missing files", async () => {
    const manifestV2 = manifest([{ path: "config/mod.toml", policy: "seed-if-missing" }]);
    const plan = await buildPlan({ manifest: manifestV2, gameDir: workDir });
    expect(plan.entries.find((entry) => entry.path === "config/mod.toml")?.action).toBe("download_seed");
  });

  it("marks installed files with no action", async () => {
    await writeLocal("mods/a.jar", "mods/a.jar-content");
    const manifestV2 = manifest([{ path: "mods/a.jar" }]);
    const plan = await buildPlan({ manifest: manifestV2, gameDir: workDir });
    expect(plan.entries.find((entry) => entry.path === "mods/a.jar")?.action).toBe("none");
    expect(plan.summary.installed).toBe(1);
    expect(plan.summary.downloadsBytes).toBe(0);
  });

  it("plans backup_replace for changed enforce files", async () => {
    await writeLocal("mods/a.jar", "modified-content");
    const manifestV2 = manifest([{ path: "mods/a.jar" }]);
    const plan = await buildPlan({ manifest: manifestV2, gameDir: workDir });
    expect(plan.entries.find((entry) => entry.path === "mods/a.jar")?.action).toBe("backup_replace");
    expect(plan.summary.toReplace).toBe(1);
  });

  it("never overwrites locally modified seed-if-missing configs", async () => {
    await writeLocal("config/mod.toml", "user-edited");
    const manifestV2 = manifest([{ path: "config/mod.toml", content: "upstream", policy: "seed-if-missing" }]);
    const plan = await buildPlan({ manifest: manifestV2, gameDir: workDir });
    expect(plan.entries.find((entry) => entry.path === "config/mod.toml")?.action).toBe("keep_local");
    expect(plan.summary.downloadsBytes).toBe(0);
    const onDisk = await readFile(path.join(workDir, "config", "mod.toml"), "utf8");
    expect(onDisk).toBe("user-edited");
  });

  it("repair mode plans backup_replace for mismatched seed-if-missing files", async () => {
    await writeLocal("config/mod.toml", "user-edited");
    const manifestV2 = manifest([{ path: "config/mod.toml", content: "upstream", policy: "seed-if-missing" }]);
    const normal = await buildPlan({ manifest: manifestV2, gameDir: workDir });
    expect(normal.entries.find((entry) => entry.path === "config/mod.toml")?.action).toBe("keep_local");
    const repair = await buildPlan({ manifest: manifestV2, gameDir: workDir, repair: true });
    expect(repair.entries.find((entry) => entry.path === "config/mod.toml")?.action).toBe("backup_replace");
    expect(repair.summary.toReplace).toBe(1);
    expect(repair.summary.keptLocal).toBe(0);
  });

  it("quarantines stale mods (removed from manifest) to .launcher/disabled", async () => {
    await writeLocal("mods/stale.jar", "stale");
    const manifestV2 = manifest([{ path: "mods/keep.jar" }]);
    const plan = await buildPlan({ manifest: manifestV2, gameDir: workDir });
    const entry = plan.entries.find((entry) => entry.path === "mods/stale.jar");
    expect(entry?.action).toBe("quarantine_mod");
    expect(entry?.quarantinePath).toBe(".launcher/disabled/mods/stale.jar");
    expect(plan.summary.toQuarantine).toBe(1);
  });

  it("leaves user resourcepacks and configs alone", async () => {
    await writeLocal("resourcepacks/mine.zip", "mine");
    await writeLocal("config/mine.json", "mine");
    await writeLocal("shaderpacks/ours.glsl", "ours");
    const manifestV2 = manifest([{ path: "mods/a.jar" }]);
    const plan = await buildPlan({ manifest: manifestV2, gameDir: workDir });
    expect(plan.entries.find((entry) => entry.path === "resourcepacks/mine.zip")?.action).toBe("extra_leave");
    expect(plan.entries.find((entry) => entry.path === "config/mine.json")?.action).toBe("extra_leave");
    expect(plan.entries.find((entry) => entry.path === "shaderpacks/ours.glsl")?.action).toBe("extra_leave");
    expect(plan.summary.toQuarantine).toBe(0);
  });

  it("ignores unmanaged dirs (saves, screenshots, logs, options.txt)", async () => {
    await writeLocal("saves/world/level.dat", "world");
    await writeLocal("screenshots/shot.png", "shot");
    await writeLocal("logs/latest.log", "log");
    await writeLocal("options.txt", "options");
    await writeLocal("servers.dat", "servers");
    const manifestV2 = manifest([{ path: "mods/a.jar" }]);
    const plan = await buildPlan({ manifest: manifestV2, gameDir: workDir });
    expect(plan.entries.filter((entry) => entry.action === "extra_leave")).toHaveLength(0);
    expect(plan.summary.toQuarantine).toBe(0);
    expect(plan.summary.manifestFiles).toBe(1);
  });

  it("rejects manifest paths that escape the jail", async () => {
    const manifestV2 = manifest([{ path: "../escape.jar" } as { path: string }]);
    await expect(buildPlan({ manifest: manifestV2, gameDir: workDir })).rejects.toThrow();
  });

  it("uses provided scan results (test seam)", async () => {
    const scanned: ScannedFile[] = [
      {
        relativePath: "mods/a.jar",
        absolutePath: path.join(workDir, "mods", "a.jar"),
        safePath: { relativePath: "mods/a.jar", absolutePath: path.join(workDir, "mods", "a.jar") },
        sha512: sha512("mods/a.jar-content"),
        sizeBytes: 17,
      },
    ];
    const manifestV2 = manifest([{ path: "mods/a.jar" }]);
    const plan = await buildPlan({ manifest: manifestV2, gameDir: workDir, scan: scanned });
    expect(plan.entries.find((entry) => entry.path === "mods/a.jar")?.action).toBe("none");
  });
});
