// Policy-aware diff planner for manifest v2.
//
// Plan semantics:
//  * manifest file present + hash equal            -> installed (no action)
//  * manifest file present + hash differs + enforce -> backup + replace
//  * manifest file present + hash differs + seed    -> keep_local (never overwrite user edits)
//  * manifest file missing + enforce               -> download + install
//  * manifest file missing + seed                  -> download + seed
//  * local file in mods/*.jar not in manifest       -> quarantine (move to .launcher/disabled/)
//  * local file in config/resourcepacks/shaderpacks not in manifest -> extra_leave

import { createTargetJail, type SafeTargetPath, type TargetJail } from "./pathJail";
import { scanGameDir, type ScannedFile } from "./scanner";
import type { PackManifestV2 } from "./manifest";

export type PlanAction =
  | "none"
  | "download_install"
  | "download_seed"
  | "backup_replace"
  | "quarantine_mod"
  | "extra_leave"
  | "keep_local";

export interface PlanEntry {
  action: PlanAction;
  /** Manifest relative path (for manifest entries) or local relative path (extras). */
  path: string;
  expectedSha512?: string;
  expectedSizeBytes?: number;
  policy?: "enforce" | "seed-if-missing";
  url?: string;
  /** For quarantine: where the file will be moved to. */
  quarantinePath?: string;
}

export interface SyncPlan {
  packId: string;
  packVersion: string;
  targetRoot: string;
  entries: PlanEntry[];
  summary: {
    manifestFiles: number;
    installed: number;
    toInstall: number;
    toSeed: number;
    toReplace: number;
    toQuarantine: number;
    keptLocal: number;
    extrasLeft: number;
    downloadsBytes: number;
  };
}

export interface BuildPlanOptions {
  manifest: PackManifestV2;
  gameDir: string;
  jail?: TargetJail;
  /** Pre-scanned local files (tests). When omitted the planner scans the game dir. */
  scan?: ScannedFile[];
  /**
   * Repair mode: restore seed-if-missing files that no longer match the pack
   * (the local copy is backed up first). User saves/options remain untouched.
   */
  repair?: boolean;
}

export async function buildPlan(options: BuildPlanOptions): Promise<SyncPlan> {
  const manifest = options.manifest;
  const jail = options.jail ?? createTargetJail(options.gameDir);

  // Validate every manifest path through the jail first: any traversal/abs/UNC/dupe throws.
  const manifestSafePaths = jail.resolveAll(manifest.files.map((file) => file.path));

  const scannedFiles = options.scan ?? (await scanGameDir(jail.targetRoot, { jail })).files;
  const localByPath = new Map<string, ScannedFile>();
  for (const localFile of scannedFiles) {
    localByPath.set(localFile.relativePath.toLowerCase(), localFile);
  }

  const entries: PlanEntry[] = [];
  const manifestPathKeys = new Set<string>();
  let downloadsBytes = 0;

  if (manifestSafePaths.length !== manifest.files.length) {
    throw new Error("Internal error: jail path count mismatch.");
  }

  for (const [index, manifestFile] of manifest.files.entries()) {
    const safePath = manifestSafePaths[index]!;
    const pathKey = safePath.relativePath.toLowerCase();
    manifestPathKeys.add(pathKey);
    const local = localByPath.get(pathKey);

    if (local && local.sha512.toLowerCase() === manifestFile.sha512.toLowerCase()) {
      entries.push({ action: "none", path: safePath.relativePath, policy: manifestFile.policy });
      continue;
    }

    if (local) {
      if (manifestFile.policy === "enforce" || options.repair === true) {
        entries.push({
          action: "backup_replace",
          path: safePath.relativePath,
          expectedSha512: manifestFile.sha512.toLowerCase(),
          expectedSizeBytes: manifestFile.sizeBytes,
          policy: manifestFile.policy,
          url: manifestFile.url,
        });
        downloadsBytes += manifestFile.sizeBytes;
      } else {
        // seed-if-missing: a locally present file is the user's own — never overwrite.
        entries.push({ action: "keep_local", path: safePath.relativePath, policy: manifestFile.policy });
      }
      continue;
    }

    // Missing locally.
    entries.push({
      action: manifestFile.policy === "enforce" ? "download_install" : "download_seed",
      path: safePath.relativePath,
      expectedSha512: manifestFile.sha512.toLowerCase(),
      expectedSizeBytes: manifestFile.sizeBytes,
      policy: manifestFile.policy,
      url: manifestFile.url,
    });
    downloadsBytes += manifestFile.sizeBytes;
  }

  let toQuarantine = 0;
  for (const localFile of scannedFiles) {
    const key = localFile.relativePath.toLowerCase();
    if (manifestPathKeys.has(key)) continue;

    if (/^mods\/[^/]+\.jar$/i.test(localFile.relativePath)) {
      toQuarantine += 1;
      entries.push({
        action: "quarantine_mod",
        path: localFile.relativePath,
        quarantinePath: `.launcher/disabled/${localFile.relativePath}`,
      });
    } else {
      entries.push({ action: "extra_leave", path: localFile.relativePath });
    }
  }

  const count = (action: PlanAction) => entries.filter((entry) => entry.action === action).length;

  return {
    packId: manifest.pack.id,
    packVersion: manifest.pack.version,
    targetRoot: jail.targetRoot,
    entries,
    summary: {
      manifestFiles: manifest.files.length,
      installed: count("none"),
      toInstall: count("download_install"),
      toSeed: count("download_seed"),
      toReplace: count("backup_replace"),
      toQuarantine,
      keptLocal: count("keep_local"),
      extrasLeft: count("extra_leave"),
      downloadsBytes,
    },
  };
}
