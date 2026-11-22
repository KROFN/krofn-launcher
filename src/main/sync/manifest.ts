// Pack manifest v2 — KROFN Launcher adapter.
//
// This is a documented evolution of the PackGuard v1 manifest
// (https://github.com/KROFN/packguard, docs/reference/MANIFEST_V1.md, MIT).
// Differences from v1:
//   * `schemaVersion` is 2.
//   * `files[]` uses a flat `url` + `policy` instead of `source{type,url}` + `required`/`side`.
//   * Paths are allowed beyond `mods/*.jar`: `config/**`, `resourcepacks/**`, `shaderpacks/**`.
//     PackGuard v0.1-alpha only applied `mods/*.jar`; this adapter lifts the scope with
//     explicit policy handling and keeps the same path-safety rules (see pathJail.ts).
//   * Pack metadata adds `javaMajor` and `recommendedRamMb`.
//   * Loader versions must be exact strings ("latest" is rejected).

import { isSha512Hex } from "./hash";

export type PackLoaderType = "fabric" | "forge";

export type PackFilePolicy = "enforce" | "seed-if-missing";

export interface PackManifestV2 {
  schemaVersion: 2;
  pack: {
    id: string;
    name: string;
    version: string;
    minecraftVersion: string;
    loader: { type: PackLoaderType; version: string };
    javaMajor: number;
    recommendedRamMb: number;
  };
  files: PackManifestFile[];
}

export interface PackManifestFile {
  path: string;
  sha512: string;
  sizeBytes: number;
  url: string;
  policy: PackFilePolicy;
}

export interface ManifestValidationIssue {
  code: string;
  path?: string;
  message: string;
}

export interface ManifestValidationResult {
  ok: boolean;
  manifest?: PackManifestV2;
  issues: ManifestValidationIssue[];
}

const PACK_ID_PATTERN = /^[a-z0-9][a-z0-9-]{2,63}$/;
const VERSION_PATTERN = /^[0-9A-Za-z][0-9A-Za-z.\-+_]{0,63}$/;
const MINECRAFT_VERSION_PATTERN = /^\d+\.\d+(?:\.\d+)?$/;
const LOADER_VERSION_PATTERN = /^[0-9A-Za-z][0-9A-Za-z.\-+_]{0,63}$/;

/**
 * Managed scopes. A manifest may only write inside these prefixes.
 * Everything else (saves/, screenshots/, logs/, options.txt, servers.dat …) is
 * protected by construction: it can never be listed in a valid manifest.
 */
const MANAGED_SCOPES: ReadonlyArray<{ prefix: string; pattern: RegExp }> = [
  // Fabric loads jars directly in mods/ root; nested dirs are not loaded.
  { prefix: "mods/", pattern: /^mods\/[^/]+\.jar$/i },
  { prefix: "config/", pattern: /^config\/[^/]+(?:\/[^/]+)*$/i },
  { prefix: "resourcepacks/", pattern: /^resourcepacks\/[^/]+(?:\/[^/]+)*$/i },
  { prefix: "shaderpacks/", pattern: /^shaderpacks\/[^/]+(?:\/[^/]+)*$/i },
];

const WINDOWS_DRIVE_PATH = /^[a-zA-Z]:(?:[\\/]|$)/;
const WINDOWS_DRIVE_PREFIX = /^[a-zA-Z]:/;
const UNC_PATH = /^(?:\\\\|\/\/)[^\\/]+[\\/][^\\/]+/;

export const MANIFEST_MAX_BYTES = 8 * 1024 * 1024;

export function parsePackManifest(
  raw: string,
  options: { expectedPackId?: string } = {},
): ManifestValidationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return {
      ok: false,
      issues: [
        { code: "invalid_json", message: error instanceof Error ? error.message : "Manifest is not valid JSON." },
      ],
    };
  }
  return validatePackManifest(parsed, options);
}

export function validatePackManifest(
  candidate: unknown,
  options: { expectedPackId?: string } = {},
): ManifestValidationResult {
  const issues: ManifestValidationIssue[] = [];

  if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) {
    return { ok: false, issues: [{ code: "invalid_root", message: "Manifest root must be a JSON object." }] };
  }

  const record = candidate as Record<string, unknown>;

  if (record.schemaVersion !== 2) {
    issues.push({
      code: "unsupported_schema_version",
      path: "/schemaVersion",
      message: `Manifest schemaVersion must be 2, received ${String(record.schemaVersion)}.`,
    });
  }

  const pack = validatePackMetadata(record.pack, issues);
  const files = validateFiles(record.files, issues);

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  const manifest: PackManifestV2 = { schemaVersion: 2, pack: pack!, files: files! };

  if (options.expectedPackId && manifest.pack.id !== options.expectedPackId) {
    issues.push({
      code: "pack_id_mismatch",
      message: `Manifest pack id "${manifest.pack.id}" does not match expected "${options.expectedPackId}".`,
    });
    return { ok: false, issues };
  }

  return { ok: true, manifest, issues: [] };
}

function validatePackMetadata(
  pack: unknown,
  issues: ManifestValidationIssue[],
): PackManifestV2["pack"] | undefined {
  if (typeof pack !== "object" || pack === null || Array.isArray(pack)) {
    issues.push({ code: "invalid_pack", message: "Manifest field `pack` must be an object." });
    return undefined;
  }
  const p = pack as Record<string, unknown>;
  let ok = true;

  if (typeof p.id !== "string" || !PACK_ID_PATTERN.test(p.id)) {
    issues.push({
      code: "invalid_pack_id",
      path: "/pack/id",
      message: "pack.id must be 3-64 chars of lowercase letters, digits and hyphens.",
    });
    ok = false;
  }
  if (typeof p.name !== "string" || p.name.trim().length === 0 || p.name.length > 128) {
    issues.push({ code: "invalid_pack_name", path: "/pack/name", message: "pack.name must be a non-empty string." });
    ok = false;
  }
  if (typeof p.version !== "string" || !VERSION_PATTERN.test(p.version)) {
    issues.push({ code: "invalid_pack_version", path: "/pack/version", message: "pack.version must be a short version string." });
    ok = false;
  }
  if (typeof p.minecraftVersion !== "string" || !MINECRAFT_VERSION_PATTERN.test(p.minecraftVersion)) {
    issues.push({
      code: "invalid_minecraft_version",
      path: "/pack/minecraftVersion",
      message: `pack.minecraftVersion must look like "1.21.1", received ${JSON.stringify(p.minecraftVersion)}.`,
    });
    ok = false;
  }
  if (typeof p.javaMajor !== "number" || !Number.isInteger(p.javaMajor) || p.javaMajor < 8 || p.javaMajor > 40) {
    issues.push({ code: "invalid_java_major", path: "/pack/javaMajor", message: "pack.javaMajor must be an integer between 8 and 40." });
    ok = false;
  }
  if (typeof p.recommendedRamMb !== "number" || !Number.isInteger(p.recommendedRamMb) || p.recommendedRamMb < 1024 || p.recommendedRamMb > 65536) {
    issues.push({ code: "invalid_recommended_ram", path: "/pack/recommendedRamMb", message: "pack.recommendedRamMb must be an integer between 1024 and 65536." });
    ok = false;
  }

  const loader = p.loader;
  if (typeof loader !== "object" || loader === null || Array.isArray(loader)) {
    issues.push({ code: "invalid_loader", path: "/pack/loader", message: "pack.loader must be an object." });
    ok = false;
  } else {
    const l = loader as Record<string, unknown>;
    if (l.type !== "fabric" && l.type !== "forge") {
      issues.push({
        code: "unsupported_loader_type",
        path: "/pack/loader/type",
        message: `pack.loader.type must be "fabric" or "forge", received ${JSON.stringify(l.type)}.`,
      });
      ok = false;
    }
    if (typeof l.version !== "string" || !LOADER_VERSION_PATTERN.test(l.version)) {
      issues.push({ code: "invalid_loader_version", path: "/pack/loader/version", message: "pack.loader.version must be an exact version string." });
      ok = false;
    } else if (/latest/i.test(l.version)) {
      issues.push({ code: "loader_version_latest", path: "/pack/loader/version", message: "pack.loader.version must be pinned; \"latest\" is rejected." });
      ok = false;
    }
  }

  if (!ok) return undefined;

  return {
    id: p.id as string,
    name: p.name as string,
    version: p.version as string,
    minecraftVersion: p.minecraftVersion as string,
    loader: p.loader as PackManifestV2["pack"]["loader"],
    javaMajor: p.javaMajor as number,
    recommendedRamMb: p.recommendedRamMb as number,
  };
}

function validateFiles(files: unknown, issues: ManifestValidationIssue[]): PackManifestFile[] | undefined {
  if (!Array.isArray(files)) {
    issues.push({ code: "invalid_files", path: "/files", message: "Manifest field `files` must be an array." });
    return undefined;
  }

  const seenPaths = new Set<string>();
  const parsed: PackManifestFile[] = [];
  let allOk = true;

  for (const [index, file] of files.entries()) {
    const issuePath = `/files/${index}`;
    if (typeof file !== "object" || file === null || Array.isArray(file)) {
      issues.push({ code: "invalid_file", path: issuePath, message: "File entry must be an object." });
      allOk = false;
      continue;
    }
    const f = file as Record<string, unknown>;
    let fileOk = true;

    // path
    const pathResult = validateManifestFilePath(f.path, issuePath, issues);
    if (pathResult.ok) {
      const normalized = pathResult.normalized!;
      if (seenPaths.has(normalized.toLowerCase())) {
        issues.push({ code: "duplicate_file_path", path: `${issuePath}/path`, message: `Duplicate manifest path "${normalized}".` });
        fileOk = false;
      } else {
        seenPaths.add(normalized.toLowerCase());
      }
      if (fileOk) {
        fileOk = false;
        for (const scope of MANAGED_SCOPES) {
          if (scope.pattern.test(normalized)) {
            fileOk = true;
            break;
          }
        }
        if (!fileOk) {
          issues.push({
            code: "path_outside_managed_scopes",
            path: `${issuePath}/path`,
            message: `Path "${normalized}" is outside managed scopes (mods/*.jar, config/**, resourcepacks/**, shaderpacks/**).`,
          });
        }
      }
    } else {
      fileOk = false;
    }

    // sha512
    if (typeof f.sha512 !== "string" || !isSha512Hex(f.sha512)) {
      issues.push({ code: "invalid_sha512", path: `${issuePath}/sha512`, message: "sha512 must be a 128-character hex string." });
      fileOk = false;
    }
    // size
    if (typeof f.sizeBytes !== "number" || !Number.isInteger(f.sizeBytes) || f.sizeBytes <= 0 || f.sizeBytes > 2 * 1024 * 1024 * 1024) {
      issues.push({ code: "invalid_size_bytes", path: `${issuePath}/sizeBytes`, message: "sizeBytes must be a positive integer (GitHub release asset limit 2 GiB)." });
      fileOk = false;
    }
    // url
    if (typeof f.url !== "string" || !isHttpsUrl(f.url)) {
      issues.push({ code: "invalid_source_url", path: `${issuePath}/url`, message: "url must be a valid https:// URL." });
      fileOk = false;
    }
    // policy
    if (f.policy !== "enforce" && f.policy !== "seed-if-missing") {
      issues.push({
        code: "invalid_policy",
        path: `${issuePath}/policy`,
        message: `policy must be "enforce" or "seed-if-missing", received ${JSON.stringify(f.policy)}.`,
      });
      fileOk = false;
    }

    if (fileOk) {
      parsed.push({
        path: pathResult.normalized!,
        sha512: f.sha512 as string,
        sizeBytes: f.sizeBytes as number,
        url: f.url as string,
        policy: f.policy as PackFilePolicy,
      });
    } else {
      allOk = false;
    }
  }

  if (!allOk) return undefined;
  return parsed;
}

function validateManifestFilePath(
  value: unknown,
  issuePath: string,
  issues: ManifestValidationIssue[],
): { ok: boolean; normalized?: string } {
  if (typeof value !== "string") {
    issues.push({ code: "invalid_file_path", path: `${issuePath}/path`, message: "path must be a string." });
    return { ok: false };
  }
  const trimmed = value.trim();

  if (trimmed.length === 0) {
    issues.push({ code: "empty_file_path", path: `${issuePath}/path`, message: "path must not be empty." });
    return { ok: false };
  }
  if (trimmed.includes("\0")) {
    issues.push({ code: "nul_byte_path", path: `${issuePath}/path`, message: "path must not contain NUL bytes." });
    return { ok: false };
  }
  if (UNC_PATH.test(trimmed)) {
    issues.push({ code: "unc_path", path: `${issuePath}/path`, message: "path must not be a UNC path." });
    return { ok: false };
  }
  if (WINDOWS_DRIVE_PATH.test(trimmed) || WINDOWS_DRIVE_PREFIX.test(trimmed)) {
    issues.push({ code: "windows_drive_path", path: `${issuePath}/path`, message: "path must not be a Windows drive path." });
    return { ok: false };
  }
  if (trimmed.startsWith("/")) {
    issues.push({ code: "absolute_posix_path", path: `${issuePath}/path`, message: "path must not be an absolute POSIX path." });
    return { ok: false };
  }
  if (trimmed.includes("\\")) {
    issues.push({ code: "invalid_path_separator", path: `${issuePath}/path`, message: "path must use forward slashes." });
    return { ok: false };
  }
  if (trimmed.split("/").includes("..")) {
    issues.push({ code: "path_traversal", path: `${issuePath}/path`, message: "path must not contain traversal segments." });
    return { ok: false };
  }

  return { ok: true, normalized: trimmed };
}

export function isHttpsUrl(value: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  return parsed.protocol === "https:";
}

/** True for game files the updater must never manage. */
export function isProtectedGamePath(relativePath: string): boolean {
  const lowered = relativePath.toLowerCase();
  return (
    lowered === "options.txt" ||
    lowered === "servers.dat" ||
    lowered === "servers-datetime.dat" ||
    lowered.startsWith("saves/") ||
    lowered.startsWith("screenshots/") ||
    lowered.startsWith("logs/") ||
    lowered.startsWith(".launcher/") ||
    lowered.startsWith("crash-reports/")
  );
}

export function findManagedScope(relativePath: string): "mods" | "config" | "resourcepacks" | "shaderpacks" | null {
  if (/^mods\/[^/]+\.jar$/i.test(relativePath)) return "mods";
  if (/^config\//i.test(relativePath)) return "config";
  if (/^resourcepacks\//i.test(relativePath)) return "resourcepacks";
  if (/^shaderpacks\//i.test(relativePath)) return "shaderpacks";
  return null;
}
