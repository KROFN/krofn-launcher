import path from "node:path";
import { describe, expect, it } from "vitest";
import { PACK_ID_PATTERN, isValidPackId } from "../src/shared/types";
import { assertValidPackId, getLauncherPaths, instanceDirs, InvalidPackIdError } from "../src/main/paths";

describe("packId validation", () => {
  it("accepts lowercase ids with digits, underscores and hyphens", () => {
    expect(isValidPackId("winter-cozy")).toBe(true);
    expect(isValidPackId("pack_01")).toBe(true);
    expect(isValidPackId("a")).toBe(true);
    expect(isValidPackId("a".repeat(64))).toBe(true);
    expect(PACK_ID_PATTERN.test("winter-cozy")).toBe(true);
  });

  it("rejects traversal, absolute paths, uppercase and oversized ids", () => {
    const invalid = [
      "../evil",
      "..",
      "a/b",
      "a\\b",
      "C:\\Windows",
      "/etc/passwd",
      "",
      " ",
      "-leading",
      "_leading",
      "UPPER",
      "with space",
      "pack.json",
      "a".repeat(65),
      "pack\0id",
      null,
      undefined,
      42,
    ];
    for (const candidate of invalid) {
      expect(isValidPackId(candidate)).toBe(false);
    }
  });

  it("instanceDirs refuses to build paths outside instancesDir", () => {
    const paths = getLauncherPaths(path.join("C:", "Users", "Test", "KrofnLauncher"));
    expect(() => instanceDirs(paths, "../escape")).toThrow(InvalidPackIdError);
    expect(() => instanceDirs(paths, "..")).toThrow(InvalidPackIdError);
    expect(() => instanceDirs(paths, "a/b")).toThrow(InvalidPackIdError);
    expect(() => instanceDirs(paths, "a\\b")).toThrow(InvalidPackIdError);
    expect(() => instanceDirs(paths, "")).toThrow(InvalidPackIdError);
    const valid = instanceDirs(paths, "winter_cozy-1");
    expect(valid.instanceDir).toBe(path.resolve(paths.instancesDir, "winter_cozy-1"));
    expect(valid.gameDir).toBe(path.join(path.resolve(paths.instancesDir, "winter_cozy-1"), "game"));
  });

  it("assertValidPackId throws for invalid values", () => {
    expect(() => assertValidPackId("valid-id")).not.toThrow();
    expect(() => assertValidPackId("../evil")).toThrow(InvalidPackIdError);
    expect(() => assertValidPackId(123)).toThrow(InvalidPackIdError);
  });
});
