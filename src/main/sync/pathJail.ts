// Adapted from PackGuard (https://github.com/KROFN/packguard) packages/core path-jail,
// MIT License, Copyright (c) 2026 KROFN. Modified for KROFN Launcher.

import path from "node:path";

const WINDOWS_DRIVE_PATH = /^[a-zA-Z]:(?:[\\/]|$)/;
const WINDOWS_DRIVE_PREFIX = /^[a-zA-Z]:/;
const UNC_PATH = /^(?:\\\\|\/\/)[^\\/]+[\\/][^\\/]+/;

export type PathJailErrorKind =
  | "invalid_target_root"
  | "empty_path"
  | "nul_byte"
  | "unc_path"
  | "windows_drive_path"
  | "absolute_path"
  | "invalid_path_separator"
  | "path_traversal"
  | "duplicate_path";

export class PathJailError extends Error {
  constructor(
    public readonly kind: PathJailErrorKind,
    message: string,
    public readonly relativePath: string,
  ) {
    super(message);
    this.name = "PathJailError";
  }
}

export interface SafeRelativePath {
  readonly value: string;
  readonly _brand: "SafeRelativePath";
}

export interface SafeTargetPath {
  /** Normalized forward-slash relative path inside the jail. */
  readonly relativePath: string;
  /** Absolute path resolved under the jail root. */
  readonly absolutePath: string;
}

export interface TargetJail {
  readonly targetRoot: string;
  resolve(relativePath: string): SafeTargetPath;
  resolveAll(relativePaths: readonly string[]): SafeTargetPath[];
  /** Resolve without duplicating the full jail entry checks (for joins inside a jail-resolved dir). */
  join(base: SafeTargetPath, relativePath: string): SafeTargetPath;
}

type PathApi = Pick<typeof path, "isAbsolute" | "join" | "relative" | "resolve" | "sep">;

export function createTargetJail(targetRoot: string): TargetJail {
  if (targetRoot.trim().length === 0) {
    throw new PathJailError("invalid_target_root", "Target root must not be empty.", "");
  }

  const pathApi = selectPathApi(targetRoot);
  const normalizedTargetRoot = pathApi.resolve(targetRoot);

  const jail: TargetJail = {
    targetRoot: normalizedTargetRoot,
    resolve(relativePath: string): SafeTargetPath {
      return resolveTargetPath(pathApi, normalizedTargetRoot, relativePath);
    },
    resolveAll(relativePaths: readonly string[]): SafeTargetPath[] {
      const seen = new Set<string>();
      const safePaths: SafeTargetPath[] = [];
      for (const relativePath of relativePaths) {
        const safePath = resolveTargetPath(pathApi, normalizedTargetRoot, relativePath);
        const duplicateKey = safePath.relativePath.toLowerCase();
        if (seen.has(duplicateKey)) {
          throw new PathJailError(
            "duplicate_path",
            `Duplicate target path after normalization: ${safePath.relativePath}`,
            relativePath,
          );
        }
        seen.add(duplicateKey);
        safePaths.push(safePath);
      }
      return safePaths;
    },
    join(base: SafeTargetPath, relativePath: string): SafeTargetPath {
      const inner = resolveTargetPath(pathApi, base.absolutePath, relativePath);
      const absolutePath = inner.absolutePath;
      if (!isInsideTargetRoot(pathApi, normalizedTargetRoot, absolutePath)) {
        throw new PathJailError("path_traversal", `Path escapes target root: ${relativePath}`, relativePath);
      }
      return {
        relativePath: `${base.relativePath}/${inner.relativePath}`,
        absolutePath,
      };
    },
  };

  return jail;
}

function resolveTargetPath(pathApi: PathApi, targetRoot: string, targetRelativePath: string): SafeTargetPath {
  const relativePath = normalizeTargetRelativePath(targetRelativePath);
  const absolutePath = pathApi.resolve(targetRoot, ...relativePath.value.split("/"));
  if (!isInsideTargetRoot(pathApi, targetRoot, absolutePath)) {
    throw new PathJailError("path_traversal", `Path escapes target root: ${targetRelativePath}`, targetRelativePath);
  }
  return { relativePath: relativePath.value, absolutePath };
}

function normalizeTargetRelativePath(targetRelativePath: string): SafeRelativePath {
  const trimmedPath = targetRelativePath.trim();

  if (trimmedPath.length === 0 || trimmedPath === ".") {
    throw new PathJailError("empty_path", "Path must not be empty.", targetRelativePath);
  }
  if (trimmedPath.includes("\0")) {
    throw new PathJailError("nul_byte", "Path must not contain NUL bytes.", targetRelativePath);
  }
  if (UNC_PATH.test(trimmedPath)) {
    throw new PathJailError("unc_path", "UNC paths are not allowed.", targetRelativePath);
  }
  if (WINDOWS_DRIVE_PATH.test(trimmedPath) || WINDOWS_DRIVE_PREFIX.test(trimmedPath)) {
    throw new PathJailError("windows_drive_path", "Windows drive paths are not allowed.", targetRelativePath);
  }
  if (trimmedPath.startsWith("/")) {
    throw new PathJailError("absolute_path", "Absolute POSIX paths are not allowed.", targetRelativePath);
  }
  if (trimmedPath.includes("\\")) {
    throw new PathJailError("invalid_path_separator", "Paths must use forward slashes.", targetRelativePath);
  }

  const normalizedSegments: string[] = [];
  for (const segment of trimmedPath.split("/")) {
    if (segment.length === 0 || segment === ".") {
      continue;
    }
    if (segment === "..") {
      if (normalizedSegments.length === 0) {
        throw new PathJailError("path_traversal", "Path traversal is not allowed.", targetRelativePath);
      }
      normalizedSegments.pop();
      continue;
    }
    normalizedSegments.push(segment);
  }

  if (normalizedSegments.length === 0) {
    throw new PathJailError("empty_path", "Path must not be empty.", targetRelativePath);
  }

  return { value: normalizedSegments.join("/"), _brand: "SafeRelativePath" };
}

function selectPathApi(targetRoot: string): PathApi {
  if (WINDOWS_DRIVE_PATH.test(targetRoot) || UNC_PATH.test(targetRoot) || targetRoot.includes("\\")) {
    return path.win32;
  }
  if (targetRoot.startsWith("/")) {
    return path.posix;
  }
  return path;
}

function isInsideTargetRoot(pathApi: PathApi, targetRoot: string, absolutePath: string): boolean {
  const relativeFromRoot = pathApi.relative(targetRoot, absolutePath);
  return relativeFromRoot.length > 0 && !relativeFromRoot.startsWith("..") && !pathApi.isAbsolute(relativeFromRoot);
}
