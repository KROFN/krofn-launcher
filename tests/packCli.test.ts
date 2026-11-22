import { execFile } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { validatePackManifest } from "../src/main/sync/manifest";

const execFileAsync = promisify(execFile);
const CLI = path.resolve(__dirname, "..", "pack-cli", "pack-cli.mjs");

let workDir: string;

beforeEach(async () => {
  workDir = await mkdtemp(path.join(tmpdir(), "krofn-cli-"));
});

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});

describe("pack-cli", () => {
  it("generates a manifest that passes the launcher's own v2 validation", async () => {
    const packDir = path.join(workDir, "winter-cozy");
    await mkdir(path.join(packDir, "mods"), { recursive: true });
    await mkdir(path.join(packDir, "config"), { recursive: true });
    await writeFile(path.join(packDir, "mods", "mod-a.jar"), "fake-mod-a");
    await writeFile(path.join(packDir, "mods", "mod-b.jar"), "fake-mod-b");
    await writeFile(path.join(packDir, "config", "main.toml"), "enabled=true");

    const outPath = path.join(workDir, "manifest.json");
    await execFileAsync(process.execPath, [
      CLI,
      "manifest",
      "--id", "winter-cozy",
      "--dir", packDir,
      "--version", "1.0.0",
      "--minecraft", "1.21.1",
      "--loader", "fabric:0.16.9",
      "--java", "21",
      "--ram", "4096",
      "--url-base", "https://github.com/KROFN/krofn-packs/releases/download/winter-cozy-v1.0.0",
      "--out", outPath,
    ]);

    const raw = await readFile(outPath, "utf8");
    const result = validatePackManifest(JSON.parse(raw));
    expect(result.ok).toBe(true);
    expect(result.manifest?.files).toHaveLength(3);
    // Configs default to seed-if-missing; mods are enforced.
    const config = result.manifest?.files.find((file) => file.path === "config/main.toml");
    expect(config?.policy).toBe("seed-if-missing");
    const mod = result.manifest?.files.find((file) => file.path === "mods/mod-a.jar");
    expect(mod?.policy).toBe("enforce");
  });

  it("rejects unpinned loader versions", async () => {
    const packDir = path.join(workDir, "winter-cozy");
    await mkdir(packDir, { recursive: true });
    await expect(
      execFileAsync(process.execPath, [
        CLI, "manifest",
        "--id", "winter-cozy",
        "--dir", packDir,
        "--version", "1.0.0",
        "--minecraft", "1.21.1",
        "--loader", "fabric:latest",
        "--java", "21",
        "--ram", "4096",
        "--out", path.join(workDir, "m.json"),
      ]),
    ).rejects.toThrow(/latest/);
  });

  it("ignores non-jar files in mods/ and arbitrary top-level files", async () => {
    const packDir = path.join(workDir, "winter-cozy");
    await mkdir(path.join(packDir, "mods"), { recursive: true });
    await writeFile(path.join(packDir, "mods", "mod-a.jar"), "a");
    await writeFile(path.join(packDir, "mods", "README.txt"), "should be skipped");
    await writeFile(path.join(packDir, "options.txt"), "not managed");

    const outPath = path.join(workDir, "manifest.json");
    await execFileAsync(process.execPath, [
      CLI,
      "manifest",
      "--id", "winter-cozy",
      "--dir", packDir,
      "--version", "1.0.0",
      "--minecraft", "1.21.1",
      "--loader", "forge:47.2.0",
      "--java", "17",
      "--ram", "4096",
      "--url-base", "https://github.com/KROFN/krofn-packs/releases/download/winter-cozy-v1.0.0",
      "--out", outPath,
    ]);
    const manifest = JSON.parse(await readFile(outPath, "utf8"));
    expect(manifest.files).toHaveLength(1);
    expect(manifest.files[0].path).toBe("mods/mod-a.jar");
    expect(manifest.pack.loader.type).toBe("forge");
  });

  it("publish dry-run prints the plan without contacting gh", async () => {
    const packDir = path.join(workDir, "winter-cozy");
    await mkdir(path.join(packDir, "mods"), { recursive: true });
    await writeFile(path.join(packDir, "mods", "mod-a.jar"), "fake");

    const { stdout } = await execFileAsync(process.execPath, [
      CLI,
      "publish",
      "--id", "winter-cozy",
      "--dir", packDir,
      "--version", "1.0.0",
      "--repo", "KROFN/krofn-packs",
      "--minecraft", "1.21.1",
      "--loader", "fabric:0.16.9",
      "--java", "21",
      "--ram", "4096",
    ]);
    expect(stdout).toContain("dry-run");
    expect(stdout).toContain("mods__mod-a.jar");
    expect(stdout).toContain("winter-cozy-v1.0.0-manifest.json");
  }, 30000);
});
