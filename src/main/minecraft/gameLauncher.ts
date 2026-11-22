// Launch Minecraft via @xmcl/core with an isolated per-instance gameDir and
// an offline (local) profile. The child process is detached so the launcher
// can exit without killing the game.

import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { launch, createMinecraftProcessWatcher, type LaunchOption, type MinecraftProcessWatcher } from "@xmcl/core";

export interface LaunchGameOptions {
  /** Shared root with versions/, libraries/, assets/. */
  minecraftDir: string;
  /** Instance game dir (mods/, config/, saves/, options.txt). */
  gameDir: string;
  versionId: string;
  javaPath: string;
  profile: { name: string; id: string };
  maxMemoryMb: number;
  minMemoryMb?: number;
  extraJvmArgs?: string[];
}

export interface LaunchedGame {
  process: ChildProcess;
  watcher: MinecraftProcessWatcher;
  pid: number;
}

export function launchGame(options: LaunchGameOptions): Promise<LaunchedGame> {
  const minMemory = options.minMemoryMb ?? Math.min(options.maxMemoryMb, 1024);

  const promise = launch({
    gamePath: options.gameDir,
    resourcePath: options.minecraftDir,
    version: options.versionId,
    javaPath: options.javaPath,
    gameProfile: { name: options.profile.name, id: options.profile.id },
    // Offline launches conventionally pass accessToken "0"; the server in
    // offline-mode does not verify it.
    accessToken: "0",
    userType: "mojang",
    launcherName: "KROFN-Launcher",
    launcherBrand: "KROFN Launcher",
    maxMemory: options.maxMemoryMb,
    minMemory,
    extraJVMArgs: options.extraJvmArgs ?? [],
    extraExecOption: { detached: true },
    // Node's overloaded spawn signature doesn't structurally match the
    // single-signature LaunchOption.spawn; the runtime call is identical.
    spawn: spawn as unknown as LaunchOption["spawn"],
  });

  return promise.then((proc) => {
    const watcher = createMinecraftProcessWatcher(proc);
    return { process: proc, watcher, pid: proc.pid ?? 0 };
  });
}
