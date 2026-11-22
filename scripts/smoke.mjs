#!/usr/bin/env node
// Real-world smoke check: downloads Mojang Java 21 + Minecraft 1.21.1 +
// Fabric 0.16.9, syncs a pack file over https with SHA-512 verification and
// launches the actual game (window will appear briefly, then closes).
//
// Usage:
//   node scripts/smoke.mjs [--root <dir>] [--no-launch]
//
// Default scratch root: %TEMP%/krofn-smoke (about 1 GB after full run).

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const bundle = path.join(here, "smoke-bundle.cjs");

const args = process.argv.slice(2);
const rootArg = args.indexOf("--root");
const root = rootArg >= 0 ? path.resolve(args[rootArg + 1]) : path.join(os.tmpdir(), "krofn-smoke", "data");
const noLaunch = args.includes("--no-launch") || process.env["KROFN_SMOKE_NO_LAUNCH"] === "1";
const forge = args.includes("--forge") || process.env["KROFN_SMOKE_FORGE"] === "1";

if (!existsSync(bundle)) {
  console.error("Сначала соберите бандл: npx esbuild scripts/smoke-entry.ts --bundle --platform=node --format=cjs \"--external:@xmcl/*\" --external:electron --outfile=scripts/smoke-bundle.cjs");
  process.exit(1);
}

mkdirSync(root, { recursive: true });
console.log(`KROFN Launcher smoke test\n  root: ${root}\n  launch: ${noLaunch ? "нет" : "да"}\n`);

const result = spawnSync(process.execPath, [path.join(here, "smoke-main.cjs")], {
  env: { ...process.env, KROFN_SMOKE_ROOT: root, KROFN_SMOKE_NO_LAUNCH: noLaunch ? "1" : "", KROFN_SMOKE_FORGE: forge ? "1" : "" },
  stdio: "inherit",
  timeout: 30 * 60 * 1000,
});

if (result.error) {
  console.error(`Ошибка запуска: ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
