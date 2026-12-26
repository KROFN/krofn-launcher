import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import {
  DEFAULT_SETTINGS,
  buildOfflineProfile,
  loadSettings,
  saveSettings,
  SettingsError,
} from "../src/main/settings";

let workDir: string;

beforeEach(async () => {
  workDir = await mkdtemp(path.join(tmpdir(), "krofn-settings-"));
});

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});

const settingsPath = () => path.join(workDir, "settings.json");

describe("settings store", () => {
  it("returns defaults for a missing file", async () => {
    const settings = await loadSettings(settingsPath());
    expect(settings).toEqual(DEFAULT_SETTINGS);
  });

  it("round-trips nickname and pack selection", async () => {
    await saveSettings(settingsPath(), { nickname: "Krofne", selectedPackId: "winter-cozy", ramMb: 8192 });
    const loaded = await loadSettings(settingsPath());
    expect(loaded.nickname).toBe("Krofne");
    expect(loaded.selectedPackId).toBe("winter-cozy");
    expect(loaded.ramMb).toBe(8192);
    expect(loaded.catalogUrl).toBe(DEFAULT_SETTINGS.catalogUrl);
  });

  it("rejects invalid nicknames", async () => {
    await expect(saveSettings(settingsPath(), { nickname: "ab" })).rejects.toThrow(SettingsError);
    await expect(saveSettings(settingsPath(), { nickname: "bad name!" })).rejects.toThrow(SettingsError);
    await expect(saveSettings(settingsPath(), { nickname: "тест" })).rejects.toThrow(SettingsError);
  });

  it("accepts valid nicknames", async () => {
    const saved = await saveSettings(settingsPath(), { nickname: "Krofne_99" });
    expect(saved.nickname).toBe("Krofne_99");
  });

  it("clamps ram into bounds", async () => {
    const saved = await saveSettings(settingsPath(), { ramMb: 999999 });
    expect(saved.ramMb).toBeLessThanOrEqual(24576);
  });

  it("rejects non-https catalog urls", async () => {
    await expect(saveSettings(settingsPath(), { catalogUrl: "http://example.com/catalog.json" })).rejects.toThrow(SettingsError);
  });

  it("file content is readable json", async () => {
    await saveSettings(settingsPath(), { nickname: "Krofne" });
    const raw = await readFile(settingsPath(), "utf8");
    expect(JSON.parse(raw).nickname).toBe("Krofne");
  });

  it("backs up a corrupted settings.json, resets to defaults and reports a warning", async () => {
    const warnings: string[] = [];
    await writeFile(settingsPath(), "{ broken json", "utf8");
    const loaded = await loadSettings(settingsPath(), { onCorrupt: (message) => warnings.push(message) });
    expect(loaded).toEqual(DEFAULT_SETTINGS);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/settings\.json повреждён/);
    expect(warnings[0]).toContain(".corrupt-");
    const files = await readdir(workDir);
    const backup = files.find((name) => /^settings\.json\.corrupt-.*\.bak$/.test(name));
    expect(backup).toBeDefined();
    expect(await readFile(path.join(workDir, backup!), "utf8")).toBe("{ broken json");
    expect(files).not.toContain("settings.json");
  });

  it("treats a non-object settings.json as corrupt", async () => {
    const warnings: string[] = [];
    await writeFile(settingsPath(), JSON.stringify(["not", "an", "object"]), "utf8");
    const loaded = await loadSettings(settingsPath(), { onCorrupt: (message) => warnings.push(message) });
    expect(loaded).toEqual(DEFAULT_SETTINGS);
    expect(warnings).toHaveLength(1);
  });

  it("does not create a backup for a missing settings file", async () => {
    const warnings: string[] = [];
    const loaded = await loadSettings(settingsPath(), { onCorrupt: (message) => warnings.push(message) });
    expect(loaded).toEqual(DEFAULT_SETTINGS);
    expect(warnings).toEqual([]);
    expect(await readdir(workDir)).toEqual([]);
  });
});

describe("offline profile", () => {
  it("produces a stable UUID per nickname", () => {
    const a = buildOfflineProfile("Krofne");
    const b = buildOfflineProfile("Krofne");
    expect(a).toEqual(b);
    expect(a.name).toBe("Krofne");
    expect(a.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it("different nicknames get different UUIDs", () => {
    const a = buildOfflineProfile("Krofne");
    const b = buildOfflineProfile("Friend");
    expect(a.id).not.toBe(b.id);
  });

  it("rejects invalid nicknames", () => {
    expect(() => buildOfflineProfile("ab")).toThrow(SettingsError);
    expect(() => buildOfflineProfile("")).toThrow(SettingsError);
  });
});
