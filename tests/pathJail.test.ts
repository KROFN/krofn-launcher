import { describe, expect, it } from "vitest";
import { createTargetJail, PathJailError } from "../src/main/sync/pathJail";

const ROOT = "C:\\games\\instance-game";

describe("createTargetJail", () => {
  it("resolves a normal relative path", () => {
    const jail = createTargetJail(ROOT);
    const safe = jail.resolve("mods/foo.jar");
    expect(safe.relativePath).toBe("mods/foo.jar");
    expect(safe.absolutePath.toLowerCase()).toContain("mods\\foo.jar".toLowerCase());
  });

  it("normalizes redundant segments", () => {
    const jail = createTargetJail(ROOT);
    expect(jail.resolve("mods/./a/../b.jar").relativePath).toBe("mods/b.jar");
  });

  it("rejects path traversal", () => {
    const jail = createTargetJail(ROOT);
    expect(() => jail.resolve("../escape.jar")).toThrow(PathJailError);
    expect(() => jail.resolve("mods/../../escape.jar")).toThrow(PathJailError);
    try {
      jail.resolve("mods/../../escape.jar");
    } catch (error) {
      expect((error as PathJailError).kind).toBe("path_traversal");
    }
  });

  it("rejects absolute posix paths", () => {
    const jail = createTargetJail(ROOT);
    expect(() => jail.resolve("/etc/passwd")).toThrow(PathJailError);
    try {
      jail.resolve("/etc/passwd");
    } catch (error) {
      expect((error as PathJailError).kind).toBe("absolute_path");
    }
  });

  it("rejects windows drive paths", () => {
    const jail = createTargetJail(ROOT);
    expect(() => jail.resolve("D:\\evil.jar")).toThrow(PathJailError);
    expect(() => jail.resolve("C:/evil.txt")).toThrow(PathJailError);
  });

  it("rejects UNC paths", () => {
    const jail = createTargetJail(ROOT);
    expect(() => jail.resolve("\\\\server\\share\\evil.jar")).toThrow(PathJailError);
    expect(() => jail.resolve("//server/share/evil.jar")).toThrow(PathJailError);
  });

  it("rejects NUL bytes and backslash separators", () => {
    const jail = createTargetJail(ROOT);
    expect(() => jail.resolve("mods/foo\0.jar")).toThrow(PathJailError);
    expect(() => jail.resolve("mods\\foo.jar")).toThrow(PathJailError);
  });

  it("rejects duplicate paths after normalization", () => {
    const jail = createTargetJail(ROOT);
    expect(() => jail.resolveAll(["mods/a.jar", "mods/./a.jar"])).toThrow(PathJailError);
    try {
      jail.resolveAll(["mods/a.jar", "MODS/A.JAR"]);
    } catch (error) {
      expect((error as PathJailError).kind).toBe("duplicate_path");
    }
  });

  it("join cannot escape via nested resolution", () => {
    const jail = createTargetJail(ROOT);
    const base = jail.resolve("config");
    expect(jail.join(base, "sub/file.toml").relativePath).toBe("config/sub/file.toml");
    expect(() => jail.join(base, "../../evil")).toThrow(PathJailError);
  });

  it("rejects empty root", () => {
    expect(() => createTargetJail("")).toThrow(PathJailError);
  });
});
