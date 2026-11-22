// Final state verification — adapted from PackGuard (https://github.com/KROFN/packguard)
// packages/core executor finalVerification, MIT License, Copyright (c) 2026 KROFN.

import { stat } from "node:fs/promises";
import { sha512File } from "./hash";
import { createTargetJail } from "./pathJail";
import { assertContainedMutationPath } from "./mutation";
import type { PackManifestV2 } from "./manifest";

export interface FinalVerificationIssue {
  path: string;
  expectedSha512: string;
  message: string;
}

export class FinalVerificationError extends Error {
  constructor(public readonly issues: FinalVerificationIssue[]) {
    super(
      `Final verification failed for ${issues.length} file(s):\n` +
        issues.map((issue) => `  - ${issue.path}: ${issue.message}`).join("\n"),
    );
    this.name = "FinalVerificationError";
  }
}

export async function verifyFinalManifestState(
  manifest: PackManifestV2,
  targetRoot: string,
  options: { /** Paths deliberately left as-is (seed-if-missing kept local); skipped from hash check. */
    skipPaths?: ReadonlySet<string> } = {},
): Promise<void> {
  const jail = createTargetJail(targetRoot);
  const safePaths = jail.resolveAll(manifest.files.map((file) => file.path));
  if (safePaths.length !== manifest.files.length) {
    throw new Error("Internal error: jail path count mismatch.");
  }
  const issues: FinalVerificationIssue[] = [];

  for (const [index, file] of manifest.files.entries()) {
    const safePath = safePaths[index]!;
    if (options.skipPaths?.has(safePath.relativePath)) {
      continue;
    }
    try {
      await assertContainedMutationPath(jail.targetRoot, safePath.absolutePath);
      const fileStat = await stat(safePath.absolutePath);
      if (!fileStat.isFile()) {
        issues.push({ path: safePath.relativePath, expectedSha512: file.sha512, message: "Expected path to be a regular file." });
        continue;
      }
      const actualSha = await sha512File(safePath.absolutePath);
      if (actualSha !== file.sha512.toLowerCase()) {
        issues.push({ path: safePath.relativePath, expectedSha512: file.sha512.toLowerCase(), message: "SHA-512 does not match manifest." });
      }
    } catch (error) {
      issues.push({
        path: safePath.relativePath,
        expectedSha512: file.sha512.toLowerCase(),
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  if (issues.length > 0) {
    throw new FinalVerificationError(issues);
  }
}
