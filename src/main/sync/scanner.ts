// Scans only the managed scopes of a game directory. Never reads or lists
// protected game content (saves/, options.txt, …) beyond name-level entries
// inside managed dirs.

import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { createTargetJail, type SafeTargetPath, type TargetJail } from "./pathJail";
import { sha512File } from "./hash";
import { findManagedScope } from "./manifest";

export interface ScannedFile {
  relativePath: string;
  absolutePath: string;
  safePath: SafeTargetPath;
  sha512: string;
  sizeBytes: number;
}

export interface TargetScan {
  targetRoot: string;
  files: ScannedFile[];
}

export interface ScanGameDirOptions {
  /** Skip hashing (used for quick name-only checks). Default false. */
  skipHashes?: boolean;
  /** Extra jail to reuse. */
  jail?: TargetJail;
}

export async function scanGameDir(targetRoot: string, options: ScanGameDirOptions = {}): Promise<TargetScan> {
  const jail = options.jail ?? createTargetJail(targetRoot);
  const scopedRoots = ["mods", "config", "resourcepacks", "shaderpacks"];

  const files: ScannedFile[] = [];

  for (const scopedRoot of scopedRoots) {
    const absolute = path.join(jail.targetRoot, scopedRoot);
    for (const candidate of await walkManagedDir(absolute)) {
      const relativePath = toForwardSlash(path.relative(jail.targetRoot, candidate));
      // Defense in depth: the scanner itself only walks managed roots, but re-check scope.
      if (!findManagedScope(relativePath)) continue;
      const safePath = jail.resolve(relativePath);
      const fileStat = await stat(safePath.absolutePath);
      files.push({
        relativePath: safePath.relativePath,
        absolutePath: safePath.absolutePath,
        safePath,
        sha512: options.skipHashes ? "" : await sha512File(safePath.absolutePath),
        sizeBytes: fileStat.size,
      });
    }
  }

  files.sort((left, right) => left.relativePath.localeCompare(right.relativePath, "en", { sensitivity: "base" }));

  return { targetRoot: jail.targetRoot, files };
}

async function walkManagedDir(directory: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (isNotFoundError(error)) return [];
    throw error;
  }

  const results: string[] = [];
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await walkManagedDir(absolute)));
    } else if (entry.isFile()) {
      results.push(absolute);
    }
    // Symlinks and other types are deliberately ignored: the jail refuses to
    // mutate through links and the applier re-checks realpath containment.
  }
  return results;
}

function toForwardSlash(value: string): string {
  return value.split(path.sep).join("/");
}

function isNotFoundError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}
