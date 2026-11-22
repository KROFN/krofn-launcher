# Third-party components and attribution

## PackGuard (KROFN) — MIT

Several safety modules of this launcher are adapted from
[PackGuard](https://github.com/KROFN/packguard) `packages/core`
(v0.1.0-alpha.0, MIT License, Copyright (c) 2026 KROFN):

- `src/main/sync/pathJail.ts` — adapted from `path-jail/targetJail.ts`
  (path traversal / UNC / drive / NUL-byte / duplicate-path protection).
- `src/main/sync/hash.ts` — adapted from `hash/sha512.ts`.
- `src/main/sync/verifiedCache.ts` — adapted from `cache/verifiedCache.ts`
  (download → verify size+SHA-512 → atomic rename; temp files never become active).
- `src/main/sync/transaction.ts` — adapted from `transaction/transactionJournal.ts`.
- `src/main/sync/mutation.ts` — adapted from `backup/backupStore.ts` and
  `executor/operations.ts` (realpath containment re-checks before mutations,
  backup-before-replace).
- `src/main/sync/finalVerification.ts` — adapted from `executor/finalVerification.ts`.
- Manifest v2 (`src/main/sync/manifest.ts`) is a documented evolution of the
  PackGuard v1 manifest (`docs/reference/MANIFEST_V1.md`): same path-safety
  rules, extended scopes (`config/**`, `resourcepacks/**`, `shaderpacks/**`),
  per-file `policy` (`enforce` / `seed-if-missing`), `javaMajor`/`recommendedRamMb`.
  PackGuard v0.1-alpha applied only `mods/*.jar`; the planner/applier here
  additionally implement mod quarantine (move to `.launcher/disabled/`), which
  was explicitly unimplemented in PackGuard v0.1.

Each adapted file carries a header comment with this attribution.

## XMCL libraries — MIT

- [@xmcl/core](https://github.com/Voxelum/x-minecraft-launcher) 2.13.0 — version parsing and game launch.
- [@xmcl/installer](https://github.com/Voxelum/x-minecraft-launcher) 5.4.0 — vanilla/loader/Java installation.
- [@xmcl/user](https://github.com/Voxelum/x-minecraft-launcher) 4.2.0 — offline UUID (`getOfflineUUID`).

Pinned to 5.4.0/2.13.0/4.2.0: the newer installer v6 changed to a low-level workflow
API and its npm release (`@xmcl/unzip@2.2.0`) shipped a broken `package.json`
(`main: ./index.ts`, `workspace:^*` dependency), so the documented classic API
line is used instead. @xmcl/user is pinned to 4.2.0 because 4.4.x pulls a nested
undici 7, whose `request()` rejects the `throwOnError` option that
@xmcl/installer 5.4.0 always passes — and in a packaged Electron app the first
`require("undici")` (from @xmcl/user, imported early for the offline UUID)
caches the nested v7 copy for every @xmcl package, crashing the Java manifest
fetch with `invalid throwOnError`. 4.2.0 depends on the same undici 6.0.1 as the
rest of the stack, so one copy serves all packages.

## lucide-react — ISC

[Icon set](https://lucide.dev) used for the renderer UI icons (monoline SVG).

## Electron, React, Vite — MIT

Standard toolchain (electron, electron-builder, electron-vite, vite, react).
