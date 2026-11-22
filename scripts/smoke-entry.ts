// Real-world smoke entry: bundled with esbuild (externals: @xmcl/*, electron),
// then run with plain Node. See scripts/smoke.mjs.
export async function runSmoke(options: {
  root: string;
  skipLaunch: boolean;
  log: (line: string) => void;
}): Promise<{ javaPath: string; versionId: string; gameDir: string; synced: boolean }> {
  const path = await import("node:path");
  const { mkdir, readFile, rm, writeFile } = await import("node:fs/promises");
  const { createHash } = await import("node:crypto");
  const { ensureJava } = await import("../src/main/minecraft/javaManager");
  const { ensureGameReady } = await import("../src/main/minecraft/gameInstaller");
  const { syncInstance } = await import("../src/main/sync/syncEngine");
  const { launchGame } = await import("../src/main/minecraft/gameLauncher");

  const gameDir = path.join(options.root, "instances", "smoke", "game");
  await mkdir(gameDir, { recursive: true });
  const log = options.log;

  // 1) Java 21 via Mojang runtime (java-runtime-delta).
  log("[1/4] Загрузка Java 21 из официального runtime Mojang…");
  const java = await ensureJava({
    javaDir: path.join(options.root, "java"),
    requiredMajor: 21,
    onProgress: (message, percent) => log(`      ${message}${percent !== undefined ? ` ${percent}%` : ""}`),
  });
  log(`      Java готова: ${java.javaPath} (${java.version})`);

  // 2) Vanilla 1.21.1 + Fabric 0.16.9 + зависимости.
  log("[2/4] Установка Minecraft 1.21.1 + Fabric 0.16.9…");
  const { versionId } = await ensureGameReady({
    minecraftDir: path.join(options.root, "minecraft"),
    minecraftVersion: "1.21.1",
    loaderType: "fabric",
    loaderVersion: "0.16.9",
    javaPath: java.javaPath,
    onProgress: (message, percent) => log(`      ${message}${percent !== undefined ? ` ${percent}%` : ""}`),
  });
  log(`      Версия готова: ${versionId}`);

  // 3) Real pack-file sync over https (a small public file as a stand-in mod asset).
  log("[3/4] Синхронизация файлов сборки (реальная https-загрузка + SHA-512)…");
  const url = "https://raw.githubusercontent.com/git/git/v2.44.0/README.md";
  const response = await fetch(url);
  if (!response.ok) throw new Error(`fetch ${url} -> ${response.status}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  const manifest = {
    schemaVersion: 2,
    pack: {
      id: "smoke",
      name: "Smoke",
      version: "0.0.1",
      minecraftVersion: "1.21.1",
      loader: { type: "fabric", version: "0.16.9" },
      javaMajor: 21,
      recommendedRamMb: 4096,
    },
    files: [
      {
        path: "config/smoke-test.md",
        sha512: createHash("sha512").update(buffer).digest("hex"),
        sizeBytes: buffer.length,
        url,
        policy: "enforce",
      },
    ],
  };
  await syncInstance({
    gameDir,
    manifestRaw: JSON.stringify(manifest),
    manifest,
    cacheRoot: path.join(options.root, "cache"),
    versionId,
    onStage: (stage, message) => log(`      ${stage}: ${message}`),
  });
  const synced = await readFile(path.join(gameDir, "config", "smoke-test.md"), "utf8");
  if (synced.length !== buffer.length) throw new Error("Synced content size mismatch");
  log(`      Файл config/smoke-test.md установлен (${buffer.length} байт, SHA-512 проверен)`);
  await rm(path.join(gameDir, "config", "smoke-test.md"), { force: true }); // don't ship junk into the game

  // 4) Launch.
  if (options.skipLaunch) {
    log("[4/4] Запуск игры пропущен (KROFN_SMOKE_NO_LAUNCH=1).");
    return { javaPath: java.javaPath, versionId, gameDir, synced: true };
  }
  log("[4/4] Запуск Minecraft (окно игры появится на короткое время)…");
  const launched = await launchGame({
    minecraftDir: path.join(options.root, "minecraft"),
    gameDir,
    versionId,
    javaPath: java.javaPath,
    profile: { name: "KrofneSmokeTest", id: "00000000-0000-3000-8000-000000000001" },
    maxMemoryMb: 2048,
  });
  log(`      Процесс запущен, pid=${launched.pid}. Ожидание окна игры (до 4 минут)…`);

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    launched.watcher.on("minecraft-window-ready", () => {
      if (!settled) { settled = true; resolve(); }
    });
    launched.watcher.on("minecraft-exit", (event) => {
      if (!settled) {
        settled = true;
        reject(new Error(`Игра завершилась до появления окна: код ${event.code}. Crash report: ${event.crashReportLocation}`));
      }
    });
    launched.watcher.on("error", (error) => {
      if (!settled) { settled = true; reject(error instanceof Error ? error : new Error(String(error))); }
    });
    setTimeout(() => {
      if (!settled) { settled = true; reject(new Error("Окно игры не зафиксировано за 4 минуты")); }
    }, 240000).unref();
  });

  log("      Minecraft запущен — окно готово. Закрываем процесс…");
  launched.process.kill();
  await new Promise<void>((resolve) => {
    launched.process.once("exit", () => resolve());
    setTimeout(resolve, 15000).unref();
  });
  log("      Процесс игры корректно завершён.");
  void writeFile; // keep import used
  return { javaPath: java.javaPath, versionId, gameDir, synced: true };
}

// Forge smoke: MC 1.20.1 + Forge 47.2.0 with managed Java 17 (java-runtime-beta).
export async function runForgeSmoke(options: { root: string; log: (line: string) => void }): Promise<{ versionId: string }> {
  const path = await import("node:path");
  const { mkdir } = await import("node:fs/promises");
  const { ensureJava } = await import("../src/main/minecraft/javaManager");
  const { ensureGameReady } = await import("../src/main/minecraft/gameInstaller");
  const log = options.log;

  const java = await ensureJava({
    javaDir: path.join(options.root, "java"),
    requiredMajor: 17,
    onProgress: (message, percent) => log(`      ${message}${percent !== undefined ? ` ${percent}%` : ""}`),
  });
  log(`      Java 17 готова: ${java.javaPath} (${java.version})`);

  log("Установка Minecraft 1.20.1 + Forge 47.2.0…");
  const { versionId } = await ensureGameReady({
    minecraftDir: path.join(options.root, "minecraft"),
    minecraftVersion: "1.20.1",
    loaderType: "forge",
    loaderVersion: "47.2.0",
    javaPath: java.javaPath,
    onProgress: (message, percent) => log(`      ${message}${percent !== undefined ? ` ${percent}%` : ""}`),
  });
  log(`      Версия готова: ${versionId}`);
  void mkdir;

  if (process.env["KROFN_SMOKE_FORGE_LAUNCH"] === "1") {
    log("Запуск Forge-версии Minecraft (окно появится на короткое время)…");
    const { launchGame } = await import("../src/main/minecraft/gameLauncher");
    const gameDir = path.join(options.root, "instances", "forge-smoke", "game");
    await mkdir(gameDir, { recursive: true });
    const launched = await launchGame({
      minecraftDir: path.join(options.root, "minecraft"),
      gameDir,
      versionId,
      javaPath: java.javaPath,
      profile: { name: "KrofneSmokeTest", id: "00000000-0000-3000-8000-000000000001" },
      maxMemoryMb: 2048,
    });
    log(`      Процесс запущен, pid=${launched.pid}. Ожидание окна игры…`);
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      launched.watcher.on("minecraft-window-ready", () => { if (!settled) { settled = true; resolve(); } });
      launched.watcher.on("minecraft-exit", (event) => {
        if (!settled) {
          settled = true;
          reject(new Error(`Игра завершилась до окна: код ${event.code}. Crash: ${event.crashReportLocation}`));
        }
      });
      launched.watcher.on("error", (error) => { if (!settled) { settled = true; reject(error); } });
      setTimeout(() => { if (!settled) { settled = true; reject(new Error("Окно не зафиксировано за 4 минуты")); } }, 240000).unref();
    });
    log("      Minecraft (Forge) запущен — окно готово. Закрываем…");
    launched.process.kill();
    await new Promise<void>((resolve) => { launched.process.once("exit", () => resolve()); setTimeout(resolve, 15000).unref(); });
  }
  return { versionId };
}
