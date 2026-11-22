var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __esm = (fn, res, err) => function __init() {
  if (err) throw err[0];
  try {
    return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
  } catch (e) {
    throw err = [e], e;
  }
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/main/minecraft/javaManager.ts
var javaManager_exports = {};
__export(javaManager_exports, {
  JavaManagerError: () => JavaManagerError,
  ensureJava: () => ensureJava
});
function javaExecutable(javaHome) {
  return process.platform === "win32" ? import_node_path.default.join(javaHome, "bin", "java.exe") : import_node_path.default.join(javaHome, "bin", "java");
}
function parseMajor(versionName) {
  const match = /^(\d+)/.exec(versionName.trim());
  if (!match) return void 0;
  const major = Number(match[1]);
  return Number.isInteger(major) ? major : void 0;
}
async function resolveManagedJava(javaDir, requiredMajor, candidates) {
  for (const target of candidates) {
    const candidatePath = javaExecutable(import_node_path.default.join(javaDir, target));
    if (!(0, import_node_fs.existsSync)(candidatePath)) continue;
    const info = await resolveJavaGuarded(candidatePath);
    if (info?.majorVersion === requiredMajor) {
      return {
        javaPath: candidatePath,
        version: info.version ?? String(info.majorVersion),
        majorVersion: info.majorVersion,
        runtimeTarget: target
      };
    }
  }
  return void 0;
}
async function resolveJavaGuarded(javaPath) {
  const { stat: stat5 } = await import("node:fs/promises");
  try {
    const fileStat = await stat5(javaPath);
    if (!fileStat.isFile() || fileStat.size < 16384) return void 0;
  } catch {
    return void 0;
  }
  const timeout = new Promise((resolve) => setTimeout(() => resolve(void 0), 15e3).unref());
  const info = await Promise.race([(0, import_installer.resolveJava)(javaPath), timeout]);
  return info ?? void 0;
}
async function ensureJava(options) {
  const { javaDir, requiredMajor, signal, onProgress } = options;
  const candidates = TARGET_CANDIDATES[requiredMajor] ?? [`java-runtime-${requiredMajor}`];
  onProgress?.(`\u041F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 Java ${requiredMajor}`);
  const existing = await resolveManagedJava(javaDir, requiredMajor, candidates);
  if (existing) return existing;
  for (const target of candidates) {
    onProgress?.(`\u0417\u0430\u0433\u0440\u0443\u0437\u043A\u0430 Java ${requiredMajor} (${target})`);
    let manifest;
    try {
      manifest = await (0, import_installer.fetchJavaRuntimeManifest)({ target });
    } catch (error) {
      throw new JavaManagerError(
        `\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u043F\u043E\u043B\u0443\u0447\u0438\u0442\u044C \u043C\u0430\u043D\u0438\u0444\u0435\u0441\u0442 Java runtime "${target}": ${error instanceof Error ? error.message : String(error)}`,
        "install_failed"
      );
    }
    const manifestMajor = parseMajor(manifest.version?.name ?? "");
    if (manifestMajor !== void 0 && manifestMajor !== requiredMajor) {
      continue;
    }
    const destination = import_node_path.default.resolve(javaDir, target);
    if (!destination.startsWith(import_node_path.default.resolve(javaDir))) {
      throw new JavaManagerError("\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 \u043F\u0443\u0442\u044C \u0443\u0441\u0442\u0430\u043D\u043E\u0432\u043A\u0438 Java.", "install_failed");
    }
    await installJavaRuntime(manifest, destination, signal, (done, total) => {
      onProgress?.(`\u0417\u0430\u0433\u0440\u0443\u0437\u043A\u0430 Java ${requiredMajor}`, Math.round(done / Math.max(1, total) * 100));
    });
    const javaPath = javaExecutable(destination);
    const info = await resolveJavaGuarded(javaPath);
    if (!info) {
      throw new JavaManagerError(`\u0423\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D\u043D\u0430\u044F Java \u043D\u0435 \u0437\u0430\u043F\u0443\u0441\u043A\u0430\u0435\u0442\u0441\u044F: ${javaPath}`, "verify_failed");
    }
    if (info.majorVersion !== requiredMajor) {
      throw new JavaManagerError(
        `\u0423\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D\u043D\u0430\u044F Java ${info.majorVersion} \u043D\u0435 \u0441\u043E\u043E\u0442\u0432\u0435\u0442\u0441\u0442\u0432\u0443\u0435\u0442 \u0442\u0440\u0435\u0431\u0443\u0435\u043C\u043E\u0439 ${requiredMajor}.`,
        "version_mismatch"
      );
    }
    return {
      javaPath,
      version: info.version ?? String(info.majorVersion),
      majorVersion: info.majorVersion,
      runtimeTarget: target
    };
  }
  throw new JavaManagerError(
    `Mojang \u043D\u0435 \u043F\u0440\u0435\u0434\u043E\u0441\u0442\u0430\u0432\u043B\u044F\u0435\u0442 Java ${requiredMajor} runtime (\u043F\u0440\u043E\u0431\u043E\u0432\u0430\u043B\u0438: ${candidates.join(", ")}).`,
    "no_suitable_runtime"
  );
}
function assertInsideJavaDir(javaDir, target) {
  const resolved = import_node_path.default.resolve(target);
  if (resolved !== import_node_path.default.resolve(javaDir) && !resolved.startsWith(import_node_path.default.resolve(javaDir) + import_node_path.default.sep)) {
    throw new JavaManagerError(`\u041F\u0443\u0442\u044C \u0432\u043D\u0435 \u043A\u0430\u0442\u0430\u043B\u043E\u0433\u0430 Java: ${target}`, "install_failed");
  }
}
async function installJavaRuntime(manifest, destination, signal, onProgress) {
  const entries = Object.entries(manifest.files);
  const fileEntries = entries.filter(([, entry]) => entry.type === "file" && entry.downloads?.raw);
  const totalFiles = fileEntries.length;
  let completed = 0;
  await (0, import_promises.mkdir)(destination, { recursive: true });
  for (const [relativePath, entry] of entries) {
    if (signal?.aborted) throw new JavaManagerError("\u0423\u0441\u0442\u0430\u043D\u043E\u0432\u043A\u0430 Java \u043E\u0442\u043C\u0435\u043D\u0435\u043D\u0430.", "install_failed");
    const absolutePath = import_node_path.default.join(destination, relativePath);
    assertInsideJavaDir(destination, absolutePath);
    if (entry.type === "directory") {
      await (0, import_promises.mkdir)(absolutePath, { recursive: true });
    }
  }
  const queue = [...fileEntries];
  const errors = [];
  async function worker() {
    for (; ; ) {
      if (signal?.aborted) throw new JavaManagerError("\u0423\u0441\u0442\u0430\u043D\u043E\u0432\u043A\u0430 Java \u043E\u0442\u043C\u0435\u043D\u0435\u043D\u0430.", "install_failed");
      const next = queue.shift();
      if (!next) return;
      const [relativePath, entry] = next;
      try {
        await downloadRuntimeFile(destination, relativePath, entry, signal);
        completed += 1;
        onProgress(completed, totalFiles);
      } catch (error) {
        errors.push({ relativePath, error });
        queue.length = 0;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL_DOWNLOADS, totalFiles) }, () => worker()));
  if (errors.length > 0) {
    const first = errors[0];
    throw new JavaManagerError(
      `\u041E\u0448\u0438\u0431\u043A\u0430 \u043F\u0440\u0438 \u0437\u0430\u0433\u0440\u0443\u0437\u043A\u0435 Java (${first.relativePath}): ${first.error instanceof Error ? first.error.message : String(first.error)}`,
      "install_failed"
    );
  }
  for (const [relativePath, entry] of entries) {
    if (entry.type !== "link" || !entry.target) continue;
    const linkPath = import_node_path.default.join(destination, relativePath);
    const targetPath = import_node_path.default.join(destination, entry.target);
    assertInsideJavaDir(destination, linkPath);
    assertInsideJavaDir(destination, targetPath);
    if ((0, import_node_fs.existsSync)(linkPath)) continue;
    try {
      await (0, import_promises.symlink)(targetPath, linkPath, "junction");
    } catch {
      try {
        await (0, import_promises.rm)(linkPath, { force: true });
        const { copyFile: copyFile2 } = await import("node:fs/promises");
        await copyFile2(targetPath, linkPath);
      } catch {
      }
    }
  }
}
async function downloadRuntimeFile(destination, relativePath, entry, signal) {
  const raw = entry.downloads.raw;
  const absolutePath = import_node_path.default.join(destination, relativePath);
  assertInsideJavaDir(destination, absolutePath);
  await (0, import_promises.mkdir)(import_node_path.default.dirname(absolutePath), { recursive: true });
  if ((0, import_node_fs.existsSync)(absolutePath)) {
    const fileStat = await import("node:fs/promises").then((fs) => fs.stat(absolutePath));
    if (fileStat.isFile() && fileStat.size === raw.size && await sha1File(absolutePath) === raw.sha1) {
      return;
    }
  }
  const tempPath = `${absolutePath}.${Date.now()}-${Math.random().toString(16).slice(2)}.part`;
  let lastError;
  for (let attempt = 1; attempt <= FILE_ATTEMPTS; attempt++) {
    if (signal?.aborted) throw new JavaManagerError("\u0423\u0441\u0442\u0430\u043D\u043E\u0432\u043A\u0430 Java \u043E\u0442\u043C\u0435\u043D\u0435\u043D\u0430.", "install_failed");
    try {
      const timeoutSignal = AbortSignal.timeout(FILE_TIMEOUT_MS);
      const combined = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
      const response = await fetch(raw.url, { signal: combined, redirect: "follow" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      if (response.url && new URL(response.url).protocol !== "https:") throw new Error("non-https redirect");
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length !== raw.size) throw new Error(`\u0440\u0430\u0437\u043C\u0435\u0440 ${buffer.length} != ${raw.size}`);
      const sha1 = (0, import_node_crypto.createHash)("sha1").update(buffer).digest("hex");
      if (sha1 !== raw.sha1) throw new Error(`SHA-1 mismatch (${sha1} != ${raw.sha1})`);
      await (0, import_promises.writeFile)(tempPath, buffer);
      await (0, import_promises.rm)(absolutePath, { force: true });
      await (0, import_promises.rename)(tempPath, absolutePath);
      if (entry.executable && process.platform !== "win32") {
        await (0, import_promises.chmod)(absolutePath, 493).catch(() => void 0);
      }
      return;
    } catch (error) {
      lastError = error;
      await (0, import_promises.rm)(tempPath, { force: true }).catch(() => void 0);
      if (signal?.aborted) break;
      if (attempt < FILE_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, FILE_RETRY_DELAY_MS * attempt));
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
async function sha1File(filePath) {
  const { readFile: readFile2 } = await import("node:fs/promises");
  return (0, import_node_crypto.createHash)("sha1").update(await readFile2(filePath)).digest("hex");
}
var import_node_fs, import_promises, import_node_crypto, import_node_path, import_installer, JavaManagerError, TARGET_CANDIDATES, FILE_TIMEOUT_MS, FILE_ATTEMPTS, FILE_RETRY_DELAY_MS, PARALLEL_DOWNLOADS;
var init_javaManager = __esm({
  "src/main/minecraft/javaManager.ts"() {
    import_node_fs = require("node:fs");
    import_promises = require("node:fs/promises");
    import_node_crypto = require("node:crypto");
    import_node_path = __toESM(require("node:path"));
    import_installer = require("@xmcl/installer");
    JavaManagerError = class extends Error {
      constructor(message, kind) {
        super(message);
        this.kind = kind;
        this.name = "JavaManagerError";
      }
      kind;
    };
    TARGET_CANDIDATES = {
      8: ["jre-legacy"],
      16: ["java-runtime-alpha"],
      17: ["java-runtime-beta", "java-runtime-gamma"],
      21: ["java-runtime-delta"],
      25: ["java-runtime-epsilon"]
    };
    FILE_TIMEOUT_MS = 12e4;
    FILE_ATTEMPTS = 4;
    FILE_RETRY_DELAY_MS = 1e3;
    PARALLEL_DOWNLOADS = 8;
  }
});

// src/main/minecraft/gameInstaller.ts
var gameInstaller_exports = {};
__export(gameInstaller_exports, {
  GameInstallError: () => GameInstallError,
  ensureGameReady: () => ensureGameReady
});
function taskProgressHandler(onProgress) {
  return {
    onUpdate: (task) => {
      if (task.total > 0) {
        onProgress?.(task.name || "\u0417\u0430\u0433\u0440\u0443\u0437\u043A\u0430 Minecraft", Math.round(task.progress / task.total * 100));
      }
    },
    onFailed: (_task, error) => {
      onProgress?.(`\u041E\u0448\u0438\u0431\u043A\u0430: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
}
async function findVersionMeta(minecraftVersion) {
  const list = await (0, import_installer2.getVersionList)();
  const meta = list.versions.find((version) => version.id === minecraftVersion);
  if (!meta) {
    throw new GameInstallError(`\u0412\u0435\u0440\u0441\u0438\u044F Minecraft ${minecraftVersion} \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u0430 \u0432 \u043E\u0444\u0438\u0446\u0438\u0430\u043B\u044C\u043D\u043E\u043C \u0441\u043F\u0438\u0441\u043A\u0435.`, "vanilla");
  }
  return meta;
}
async function ensureVanilla(options) {
  const meta = await findVersionMeta(options.minecraftVersion);
  try {
    const task = (0, import_installer2.installTask)(meta, options.minecraftDir, { side: "client" });
    await task.startAndWait(taskProgressHandler(options.onProgress));
  } catch (error) {
    throw new GameInstallError(
      `\u0423\u0441\u0442\u0430\u043D\u043E\u0432\u043A\u0430 Minecraft ${options.minecraftVersion} \u043D\u0435 \u0443\u0434\u0430\u043B\u0430\u0441\u044C: ${error instanceof Error ? error.message : String(error)}`,
      "vanilla"
    );
  }
}
async function ensureFabric(options) {
  try {
    const loaderArtifact = await (0, import_installer2.getFabricLoaderArtifact)(options.minecraftVersion, options.loaderVersion);
    return await (0, import_installer2.installFabric)(loaderArtifact, options.minecraftDir, { side: "client" });
  } catch (error) {
    throw new GameInstallError(
      `\u0423\u0441\u0442\u0430\u043D\u043E\u0432\u043A\u0430 Fabric ${options.loaderVersion} \u0434\u043B\u044F ${options.minecraftVersion} \u043D\u0435 \u0443\u0434\u0430\u043B\u0430\u0441\u044C: ${error instanceof Error ? error.message : String(error)}`,
      "loader"
    );
  }
}
async function ensureForge(options) {
  if (!options.javaPath) {
    throw new GameInstallError("\u0414\u043B\u044F \u0443\u0441\u0442\u0430\u043D\u043E\u0432\u043A\u0438 Forge \u0442\u0440\u0435\u0431\u0443\u0435\u0442\u0441\u044F \u043F\u0443\u0442\u044C \u043A Java.", "loader");
  }
  try {
    return await (0, import_installer2.installForge)(
      { version: options.loaderVersion, mcversion: options.minecraftVersion },
      options.minecraftDir,
      {
        java: options.javaPath,
        side: "client",
        // Prefer the https maven mirror first; DEFAULT_FORGE_MAVEN is plain http.
        mavenHost: ["https://maven.minecraftforge.net"]
      }
    );
  } catch (error) {
    throw new GameInstallError(
      `\u0423\u0441\u0442\u0430\u043D\u043E\u0432\u043A\u0430 Forge ${options.loaderVersion} \u0434\u043B\u044F ${options.minecraftVersion} \u043D\u0435 \u0443\u0434\u0430\u043B\u0430\u0441\u044C: ${error instanceof Error ? error.message : String(error)}`,
      "loader"
    );
  }
}
async function ensureGameReady(options) {
  options.onProgress?.(`\u041F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 Minecraft ${options.minecraftVersion}`);
  const versionMeta = await findVersionMeta(options.minecraftVersion);
  let installedVersionId;
  try {
    await import_core.Version.parse(options.minecraftDir, options.minecraftVersion);
    installedVersionId = options.minecraftVersion;
  } catch {
    await ensureVanilla(options);
    installedVersionId = options.minecraftVersion;
  }
  if (options.loaderType === "fabric") {
    const fabricId = `fabric-loader-${options.loaderVersion}-${options.minecraftVersion}`;
    try {
      await import_core.Version.parse(options.minecraftDir, fabricId);
    } catch {
      options.onProgress?.(`\u0423\u0441\u0442\u0430\u043D\u043E\u0432\u043A\u0430 Fabric ${options.loaderVersion}`);
      installedVersionId = await ensureFabric(options);
    }
  } else {
    const forgeId = `${options.minecraftVersion}-forge-${options.loaderVersion}`;
    const hasForge = await hasLocalVersion(options.minecraftDir, forgeId);
    if (!hasForge) {
      options.onProgress?.(`\u0423\u0441\u0442\u0430\u043D\u043E\u0432\u043A\u0430 Forge ${options.loaderVersion} (\u043C\u043E\u0436\u0435\u0442 \u0437\u0430\u043D\u044F\u0442\u044C \u043D\u0435\u0441\u043A\u043E\u043B\u044C\u043A\u043E \u043C\u0438\u043D\u0443\u0442)`);
      installedVersionId = await ensureForge(options);
    }
  }
  try {
    const resolved = await import_core.Version.parse(options.minecraftDir, installedVersionId);
    options.onProgress?.("\u041F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 \u0431\u0438\u0431\u043B\u0438\u043E\u0442\u0435\u043A \u0438 \u0440\u0435\u0441\u0443\u0440\u0441\u043E\u0432");
    const task = (0, import_installer2.installDependenciesTask)(resolved, { side: "client" });
    await task.startAndWait(taskProgressHandler(options.onProgress));
    return { versionId: resolved.id, resolvedVersion: resolved };
  } catch (error) {
    if (error instanceof GameInstallError) throw error;
    throw new GameInstallError(
      `\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0443\u0441\u0442\u0430\u043D\u043E\u0432\u0438\u0442\u044C \u0437\u0430\u0432\u0438\u0441\u0438\u043C\u043E\u0441\u0442\u0438 \u0438\u0433\u0440\u044B: ${error instanceof Error ? error.message : String(error)}`,
      "dependencies"
    );
  }
}
async function hasLocalVersion(minecraftDir, versionId) {
  try {
    await import_core.Version.parse(minecraftDir, versionId);
    return true;
  } catch {
    return false;
  }
}
var import_installer2, import_core, GameInstallError;
var init_gameInstaller = __esm({
  "src/main/minecraft/gameInstaller.ts"() {
    import_installer2 = require("@xmcl/installer");
    import_core = require("@xmcl/core");
    GameInstallError = class extends Error {
      constructor(message, kind) {
        super(message);
        this.kind = kind;
        this.name = "GameInstallError";
      }
      kind;
    };
  }
});

// src/main/sync/pathJail.ts
function createTargetJail(targetRoot) {
  if (targetRoot.trim().length === 0) {
    throw new PathJailError("invalid_target_root", "Target root must not be empty.", "");
  }
  const pathApi = selectPathApi(targetRoot);
  const normalizedTargetRoot = pathApi.resolve(targetRoot);
  const jail = {
    targetRoot: normalizedTargetRoot,
    resolve(relativePath) {
      return resolveTargetPath(pathApi, normalizedTargetRoot, relativePath);
    },
    resolveAll(relativePaths) {
      const seen = /* @__PURE__ */ new Set();
      const safePaths = [];
      for (const relativePath of relativePaths) {
        const safePath = resolveTargetPath(pathApi, normalizedTargetRoot, relativePath);
        const duplicateKey = safePath.relativePath.toLowerCase();
        if (seen.has(duplicateKey)) {
          throw new PathJailError(
            "duplicate_path",
            `Duplicate target path after normalization: ${safePath.relativePath}`,
            relativePath
          );
        }
        seen.add(duplicateKey);
        safePaths.push(safePath);
      }
      return safePaths;
    },
    join(base, relativePath) {
      const inner = resolveTargetPath(pathApi, base.absolutePath, relativePath);
      const absolutePath = inner.absolutePath;
      if (!isInsideTargetRoot(pathApi, normalizedTargetRoot, absolutePath)) {
        throw new PathJailError("path_traversal", `Path escapes target root: ${relativePath}`, relativePath);
      }
      return {
        relativePath: `${base.relativePath}/${inner.relativePath}`,
        absolutePath
      };
    }
  };
  return jail;
}
function resolveTargetPath(pathApi, targetRoot, targetRelativePath) {
  const relativePath = normalizeTargetRelativePath(targetRelativePath);
  const absolutePath = pathApi.resolve(targetRoot, ...relativePath.value.split("/"));
  if (!isInsideTargetRoot(pathApi, targetRoot, absolutePath)) {
    throw new PathJailError("path_traversal", `Path escapes target root: ${targetRelativePath}`, targetRelativePath);
  }
  return { relativePath: relativePath.value, absolutePath };
}
function normalizeTargetRelativePath(targetRelativePath) {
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
  const normalizedSegments = [];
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
function selectPathApi(targetRoot) {
  if (WINDOWS_DRIVE_PATH.test(targetRoot) || UNC_PATH.test(targetRoot) || targetRoot.includes("\\")) {
    return import_node_path2.default.win32;
  }
  if (targetRoot.startsWith("/")) {
    return import_node_path2.default.posix;
  }
  return import_node_path2.default;
}
function isInsideTargetRoot(pathApi, targetRoot, absolutePath) {
  const relativeFromRoot = pathApi.relative(targetRoot, absolutePath);
  return relativeFromRoot.length > 0 && !relativeFromRoot.startsWith("..") && !pathApi.isAbsolute(relativeFromRoot);
}
var import_node_path2, WINDOWS_DRIVE_PATH, WINDOWS_DRIVE_PREFIX, UNC_PATH, PathJailError;
var init_pathJail = __esm({
  "src/main/sync/pathJail.ts"() {
    import_node_path2 = __toESM(require("node:path"));
    WINDOWS_DRIVE_PATH = /^[a-zA-Z]:(?:[\\/]|$)/;
    WINDOWS_DRIVE_PREFIX = /^[a-zA-Z]:/;
    UNC_PATH = /^(?:\\\\|\/\/)[^\\/]+[\\/][^\\/]+/;
    PathJailError = class extends Error {
      constructor(kind, message, relativePath) {
        super(message);
        this.kind = kind;
        this.relativePath = relativePath;
        this.name = "PathJailError";
      }
      kind;
      relativePath;
    };
  }
});

// src/main/sync/hash.ts
async function sha512File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = (0, import_node_crypto2.createHash)("sha512");
    const stream = (0, import_node_fs2.createReadStream)(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}
function isSha512Hex(value) {
  return SHA512_HEX.test(value);
}
var import_node_crypto2, import_node_fs2, SHA512_HEX;
var init_hash = __esm({
  "src/main/sync/hash.ts"() {
    import_node_crypto2 = require("node:crypto");
    import_node_fs2 = require("node:fs");
    SHA512_HEX = /^[a-f0-9]{128}$/i;
  }
});

// src/main/sync/manifest.ts
function findManagedScope(relativePath) {
  if (/^mods\/[^/]+\.jar$/i.test(relativePath)) return "mods";
  if (/^config\//i.test(relativePath)) return "config";
  if (/^resourcepacks\//i.test(relativePath)) return "resourcepacks";
  if (/^shaderpacks\//i.test(relativePath)) return "shaderpacks";
  return null;
}
var MANIFEST_MAX_BYTES;
var init_manifest = __esm({
  "src/main/sync/manifest.ts"() {
    init_hash();
    MANIFEST_MAX_BYTES = 8 * 1024 * 1024;
  }
});

// src/main/sync/scanner.ts
async function scanGameDir(targetRoot, options = {}) {
  const jail = options.jail ?? createTargetJail(targetRoot);
  const scopedRoots = ["mods", "config", "resourcepacks", "shaderpacks"];
  const files = [];
  for (const scopedRoot of scopedRoots) {
    const absolute = import_node_path3.default.join(jail.targetRoot, scopedRoot);
    for (const candidate of await walkManagedDir(absolute)) {
      const relativePath = toForwardSlash(import_node_path3.default.relative(jail.targetRoot, candidate));
      if (!findManagedScope(relativePath)) continue;
      const safePath = jail.resolve(relativePath);
      const fileStat = await (0, import_promises2.stat)(safePath.absolutePath);
      files.push({
        relativePath: safePath.relativePath,
        absolutePath: safePath.absolutePath,
        safePath,
        sha512: options.skipHashes ? "" : await sha512File(safePath.absolutePath),
        sizeBytes: fileStat.size
      });
    }
  }
  files.sort((left, right) => left.relativePath.localeCompare(right.relativePath, "en", { sensitivity: "base" }));
  return { targetRoot: jail.targetRoot, files };
}
async function walkManagedDir(directory) {
  let entries;
  try {
    entries = await (0, import_promises2.readdir)(directory, { withFileTypes: true });
  } catch (error) {
    if (isNotFoundError(error)) return [];
    throw error;
  }
  const results = [];
  for (const entry of entries) {
    const absolute = import_node_path3.default.join(directory, entry.name);
    if (entry.isDirectory()) {
      results.push(...await walkManagedDir(absolute));
    } else if (entry.isFile()) {
      results.push(absolute);
    }
  }
  return results;
}
function toForwardSlash(value) {
  return value.split(import_node_path3.default.sep).join("/");
}
function isNotFoundError(error) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}
var import_promises2, import_node_path3;
var init_scanner = __esm({
  "src/main/sync/scanner.ts"() {
    import_promises2 = require("node:fs/promises");
    import_node_path3 = __toESM(require("node:path"));
    init_pathJail();
    init_hash();
    init_manifest();
  }
});

// src/main/sync/planner.ts
async function buildPlan(options) {
  const manifest = options.manifest;
  const jail = options.jail ?? createTargetJail(options.gameDir);
  const manifestSafePaths = jail.resolveAll(manifest.files.map((file) => file.path));
  const scannedFiles = options.scan ?? (await scanGameDir(jail.targetRoot, { jail })).files;
  const localByPath = /* @__PURE__ */ new Map();
  for (const localFile of scannedFiles) {
    localByPath.set(localFile.relativePath.toLowerCase(), localFile);
  }
  const entries = [];
  const manifestPathKeys = /* @__PURE__ */ new Set();
  let downloadsBytes = 0;
  if (manifestSafePaths.length !== manifest.files.length) {
    throw new Error("Internal error: jail path count mismatch.");
  }
  for (const [index, manifestFile] of manifest.files.entries()) {
    const safePath = manifestSafePaths[index];
    const pathKey = safePath.relativePath.toLowerCase();
    manifestPathKeys.add(pathKey);
    const local = localByPath.get(pathKey);
    if (local && local.sha512.toLowerCase() === manifestFile.sha512.toLowerCase()) {
      entries.push({ action: "none", path: safePath.relativePath, policy: manifestFile.policy });
      continue;
    }
    if (local) {
      if (manifestFile.policy === "enforce") {
        entries.push({
          action: "backup_replace",
          path: safePath.relativePath,
          expectedSha512: manifestFile.sha512.toLowerCase(),
          expectedSizeBytes: manifestFile.sizeBytes,
          policy: manifestFile.policy,
          url: manifestFile.url
        });
        downloadsBytes += manifestFile.sizeBytes;
      } else {
        entries.push({ action: "keep_local", path: safePath.relativePath, policy: manifestFile.policy });
      }
      continue;
    }
    entries.push({
      action: manifestFile.policy === "enforce" ? "download_install" : "download_seed",
      path: safePath.relativePath,
      expectedSha512: manifestFile.sha512.toLowerCase(),
      expectedSizeBytes: manifestFile.sizeBytes,
      policy: manifestFile.policy,
      url: manifestFile.url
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
        quarantinePath: `.launcher/disabled/${localFile.relativePath}`
      });
    } else {
      entries.push({ action: "extra_leave", path: localFile.relativePath });
    }
  }
  const count = (action) => entries.filter((entry) => entry.action === action).length;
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
      downloadsBytes
    }
  };
}
var init_planner = __esm({
  "src/main/sync/planner.ts"() {
    init_pathJail();
    init_scanner();
  }
});

// src/main/sync/verifiedCache.ts
async function ensureFilesInVerifiedCache(options) {
  const cacheRoot = import_node_path4.default.resolve(options.cacheRoot);
  await (0, import_promises3.mkdir)(cacheRoot, { recursive: true });
  const downloader = options.downloader ?? defaultDownloader;
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const resolved = /* @__PURE__ */ new Map();
  let cacheHits = 0;
  let downloads = 0;
  for (const request of options.requests) {
    if (options.signal?.aborted) {
      throw new VerifiedCacheError("Download cancelled", "download_failed", request.path, request.url);
    }
    const expectedSha = normalizeSha(request.sha512, request.path);
    const cachePath = getVerifiedCachePath(cacheRoot, expectedSha);
    const tempPath = import_node_path4.default.join(cacheRoot, `${expectedSha}.${Date.now()}-${Math.random().toString(16).slice(2)}.part`);
    if (await isUsableCacheHit(cachePath, request.sizeBytes, expectedSha)) {
      cacheHits += 1;
      resolved.set(request.path, cachePath);
      continue;
    }
    let lastError;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        await (0, import_promises3.rm)(tempPath, { force: true });
        await downloader.download({
          url: request.url,
          destinationPath: tempPath,
          sizeBytes: request.sizeBytes,
          signal: options.signal,
          onProgress: (fetched) => options.onDownloadProgress?.({
            path: request.path,
            bytesTotal: request.sizeBytes,
            bytesFetched: fetched
          })
        });
        await verifyFile(tempPath, request.sizeBytes, expectedSha);
        await (0, import_promises3.rm)(cachePath, { force: true });
        await (0, import_promises3.rename)(tempPath, cachePath);
        resolved.set(request.path, cachePath);
        downloads += 1;
        lastError = void 0;
        break;
      } catch (error) {
        lastError = error;
        await (0, import_promises3.rm)(tempPath, { force: true }).catch(() => void 0);
        if (options.signal?.aborted || attempt === maxAttempts) break;
        await delay(RETRY_BASE_DELAY_MS * attempt);
      }
    }
    if (lastError !== void 0) {
      if (lastError instanceof VerifiedCacheError) throw lastError;
      throw new VerifiedCacheError(
        `Failed to download ${request.path} after ${maxAttempts} attempts`,
        "download_failed",
        request.path,
        request.url,
        lastError
      );
    }
  }
  return { resolved, cacheHits, downloads };
}
function getVerifiedCachePath(cacheRoot, sha512) {
  const normalizedSha = normalizeSha(sha512, "");
  const cachePath = import_node_path4.default.resolve(cacheRoot, normalizedSha);
  if (import_node_path4.default.dirname(cachePath) !== import_node_path4.default.resolve(cacheRoot)) {
    throw new VerifiedCacheError("Resolved cache path escaped cache root.", "cache_root_escape");
  }
  return cachePath;
}
async function isUsableCacheHit(cachePath, expectedSizeBytes, expectedSha512) {
  try {
    await verifyFile(cachePath, expectedSizeBytes, expectedSha512);
    return true;
  } catch (error) {
    if (error instanceof VerifiedCacheError && (error.kind === "size_mismatch" || error.kind === "hash_mismatch")) {
      await (0, import_promises3.rm)(cachePath, { force: true }).catch(() => void 0);
      return false;
    }
    if (isNotFoundError2(error)) return false;
    throw error;
  }
}
async function verifyFile(filePath, expectedSizeBytes, expectedSha512) {
  let fileStat;
  try {
    fileStat = await (0, import_promises3.stat)(filePath);
  } catch (error) {
    if (isNotFoundError2(error)) {
      throw new VerifiedCacheError(`File is missing: ${filePath}`, "hash_mismatch", filePath, void 0, error);
    }
    throw error;
  }
  if (!fileStat.isFile()) {
    throw new VerifiedCacheError(`Cache path is not a file: ${filePath}`, "hash_mismatch", filePath);
  }
  if (fileStat.size !== expectedSizeBytes) {
    throw new VerifiedCacheError(
      `Size mismatch for ${filePath}: expected ${expectedSizeBytes}, received ${fileStat.size}.`,
      "size_mismatch",
      filePath
    );
  }
  const actualSha = await sha512File(filePath);
  if (actualSha !== expectedSha512) {
    throw new VerifiedCacheError(
      `SHA-512 mismatch for ${filePath}: expected ${expectedSha512}, received ${actualSha}.`,
      "hash_mismatch",
      filePath
    );
  }
}
function normalizeSha(sha512, requestPath) {
  if (!isSha512Hex(sha512)) {
    throw new VerifiedCacheError(`Expected SHA-512 must be 128 hex characters (path: ${requestPath}).`, "invalid_sha512", requestPath);
  }
  return sha512.toLowerCase();
}
function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function isNotFoundError2(error) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}
var import_node_fs3, import_promises3, import_node_path4, import_node_stream, import_promises4, VerifiedCacheError, DEFAULT_MAX_ATTEMPTS, RETRY_BASE_DELAY_MS, defaultDownloader;
var init_verifiedCache = __esm({
  "src/main/sync/verifiedCache.ts"() {
    import_node_fs3 = require("node:fs");
    import_promises3 = require("node:fs/promises");
    import_node_path4 = __toESM(require("node:path"));
    import_node_stream = require("node:stream");
    import_promises4 = require("node:stream/promises");
    init_hash();
    VerifiedCacheError = class extends Error {
      constructor(message, kind, path8, url, cause) {
        super(message);
        this.kind = kind;
        this.path = path8;
        this.url = url;
        this.cause = cause;
        this.name = "VerifiedCacheError";
      }
      kind;
      path;
      url;
      cause;
    };
    DEFAULT_MAX_ATTEMPTS = 3;
    RETRY_BASE_DELAY_MS = 750;
    defaultDownloader = {
      async download({ url, destinationPath, sizeBytes, onProgress, signal }) {
        let parsed;
        try {
          parsed = new URL(url);
        } catch (error) {
          throw new VerifiedCacheError(`Invalid download URL: ${url}`, "unsafe_url", void 0, url, error);
        }
        if (parsed.protocol !== "https:") {
          throw new VerifiedCacheError(`Only https:// downloads are allowed: ${url}`, "unsafe_url", void 0, url);
        }
        let response;
        try {
          response = await fetch(parsed, { signal, redirect: "follow" });
        } catch (error) {
          throw new VerifiedCacheError(`Network error fetching ${url}`, "download_failed", void 0, url, error);
        }
        if (response.url && new URL(response.url).protocol !== "https:") {
          throw new VerifiedCacheError(`Download URL downgraded to non-https: ${response.url}`, "unsafe_url", void 0, url);
        }
        if (!response.ok) {
          throw new VerifiedCacheError(`HTTP ${response.status} for ${url}`, "download_failed", void 0, url);
        }
        const contentLength = Number(response.headers.get("content-length") ?? "0");
        if (contentLength > sizeBytes) {
          throw new VerifiedCacheError(
            `Server returned more data than expected (${contentLength} > ${sizeBytes}) for ${url}`,
            "size_mismatch",
            void 0,
            url
          );
        }
        if (!response.body) {
          throw new VerifiedCacheError(`Empty response body for ${url}`, "download_failed", void 0, url);
        }
        let received = 0;
        const reader = import_node_stream.Readable.fromWeb(response.body);
        const counter = new import_node_stream.Transform({
          transform(chunk, _enc, callback) {
            received += chunk.length;
            if (received > sizeBytes) {
              callback(
                new VerifiedCacheError(
                  `Downloaded more than expected (${received} > ${sizeBytes}) for ${url}`,
                  "size_mismatch",
                  void 0,
                  url
                )
              );
              return;
            }
            onProgress?.(received);
            callback(null, chunk);
          }
        });
        try {
          await (0, import_promises4.pipeline)(reader, counter, (0, import_node_fs3.createWriteStream)(destinationPath));
        } catch (error) {
          if (error instanceof VerifiedCacheError) throw error;
          throw new VerifiedCacheError(`Download stream failed for ${url}`, "download_failed", void 0, url, error);
        }
      }
    };
  }
});

// src/main/sync/transaction.ts
function createTransactionId(now = /* @__PURE__ */ new Date()) {
  const safeTimestamp = now.toISOString().replace(/[:.]/g, "-");
  const token = Math.random().toString(16).slice(2, 10);
  return `tx_${safeTimestamp}_${token}`;
}
async function createTransaction(plan, transactionId) {
  const jail = createTargetJail(plan.targetRoot);
  const id = transactionId ?? createTransactionId();
  const startedAt = (/* @__PURE__ */ new Date()).toISOString();
  const journalSafePath = jail.resolve(`.launcher/transactions/${id}.json`);
  const journal = {
    id,
    startedAt,
    status: "started",
    targetRoot: jail.targetRoot,
    packId: plan.packId,
    packVersion: plan.packVersion,
    plannedOperations: plan.entries.filter((entry) => entry.action !== "none" && entry.action !== "extra_leave" && entry.action !== "keep_local").map((entry) => ({ type: entry.action, path: entry.path })),
    completedOperations: [],
    backupRecords: [],
    quarantineRecords: []
  };
  await writeJournalFile(journalSafePath.absolutePath, journal);
  return { journal, journalPath: journalSafePath.absolutePath, jail, transactionId: id };
}
async function recordOperation(created, type, path8) {
  const updated = {
    ...created.journal,
    completedOperations: [
      ...created.journal.completedOperations,
      { type, path: path8, at: (/* @__PURE__ */ new Date()).toISOString() }
    ]
  };
  await writeJournalFile(created.journalPath, updated);
  created.journal = updated;
  return updated;
}
async function recordBackup(created, path8, backupPath) {
  const updated = {
    ...created.journal,
    backupRecords: [...created.journal.backupRecords, { path: path8, backupPath }]
  };
  await writeJournalFile(created.journalPath, updated);
  created.journal = updated;
}
async function recordQuarantine(created, from, to) {
  const updated = {
    ...created.journal,
    quarantineRecords: [...created.journal.quarantineRecords, { from, to }]
  };
  await writeJournalFile(created.journalPath, updated);
  created.journal = updated;
}
async function markTransaction(created, status, error) {
  const updated = {
    ...created.journal,
    status,
    completedAt: (/* @__PURE__ */ new Date()).toISOString(),
    error: error instanceof Error ? { name: error.name, message: error.message } : error !== void 0 ? { name: "Error", message: String(error) } : void 0
  };
  await writeJournalFile(created.journalPath, updated);
  created.journal = updated;
  return updated;
}
async function writeJournalFile(journalPath, journal) {
  await (0, import_promises5.mkdir)(import_node_path5.default.dirname(journalPath), { recursive: true });
  await (0, import_promises5.writeFile)(journalPath, `${JSON.stringify(journal, null, 2)}
`, "utf8");
}
var import_promises5, import_node_path5;
var init_transaction = __esm({
  "src/main/sync/transaction.ts"() {
    import_promises5 = require("node:fs/promises");
    import_node_path5 = __toESM(require("node:path"));
    init_pathJail();
  }
});

// src/main/sync/mutation.ts
async function assertContainedMutationPath(targetRoot, absolutePath) {
  const resolvedTargetRoot = import_node_path6.default.resolve(targetRoot);
  const parentPath = import_node_path6.default.dirname(absolutePath);
  const [realRoot, realParent] = await Promise.all([(0, import_promises6.realpath)(resolvedTargetRoot), (0, import_promises6.realpath)(parentPath)]);
  if (!isInside(realRoot, realParent) && realParent !== realRoot) {
    throw new UnsafeMutationError(`Mutation parent resolves outside target root: ${absolutePath}`, absolutePath);
  }
  try {
    const fileStat = await (0, import_promises6.lstat)(absolutePath);
    if (fileStat.isSymbolicLink()) {
      const realFile = await (0, import_promises6.realpath)(absolutePath);
      if (!isInside(realRoot, realFile)) {
        throw new UnsafeMutationError(`Mutation target resolves outside target root: ${absolutePath}`, absolutePath);
      }
    }
    if (!fileStat.isFile() && !fileStat.isDirectory()) {
      throw new UnsafeMutationError(`Mutation target is not a regular file: ${absolutePath}`, absolutePath);
    }
  } catch (error) {
    if (error instanceof UnsafeMutationError) throw error;
    if (!isNotFoundError3(error)) throw error;
  }
}
async function backupFileForReplace(options) {
  const backupSafePath = options.jail.resolve(`.launcher/backups/${options.transactionId}/${options.sourceRelativePath}`);
  await (0, import_promises6.mkdir)(import_node_path6.default.dirname(backupSafePath.absolutePath), { recursive: true });
  await assertContainedMutationPath(options.jail.targetRoot, backupSafePath.absolutePath);
  const sourceSafe = options.jail.resolve(options.sourceRelativePath);
  await assertContainedMutationPath(options.jail.targetRoot, sourceSafe.absolutePath);
  await (0, import_promises6.copyFile)(sourceSafe.absolutePath, backupSafePath.absolutePath);
  return { backupRelativePath: backupSafePath.relativePath };
}
async function copyVerifiedFileIntoPlace(options) {
  const targetSafe = options.jail.resolve(options.targetRelativePath);
  await (0, import_promises6.mkdir)(import_node_path6.default.dirname(targetSafe.absolutePath), { recursive: true });
  await assertContainedMutationPath(options.jail.targetRoot, targetSafe.absolutePath);
  const sourceStat = await (0, import_promises6.lstat)(options.sourceAbsolutePath);
  if (!sourceStat.isFile()) {
    throw new UnsafeMutationError(`Cache source is not a regular file: ${options.sourceAbsolutePath}`, options.sourceAbsolutePath);
  }
  await (0, import_promises6.copyFile)(options.sourceAbsolutePath, targetSafe.absolutePath);
}
async function quarantineFile(options) {
  const fromSafe = options.jail.resolve(options.fromRelativePath);
  const toSafe = options.jail.resolve(options.toRelativePath);
  await assertContainedMutationPath(options.jail.targetRoot, fromSafe.absolutePath);
  await (0, import_promises6.mkdir)(import_node_path6.default.dirname(toSafe.absolutePath), { recursive: true });
  await assertContainedMutationPath(options.jail.targetRoot, toSafe.absolutePath);
  await (0, import_promises6.copyFile)(fromSafe.absolutePath, toSafe.absolutePath);
  await (0, import_promises6.rm)(fromSafe.absolutePath, { force: true });
}
async function restoreBackup(options) {
  const backupSafe = options.jail.resolve(options.backupRelativePath);
  const targetSafe = options.jail.resolve(options.targetRelativePath);
  await (0, import_promises6.mkdir)(import_node_path6.default.dirname(targetSafe.absolutePath), { recursive: true });
  await assertContainedMutationPath(options.jail.targetRoot, targetSafe.absolutePath);
  await (0, import_promises6.copyFile)(backupSafe.absolutePath, targetSafe.absolutePath);
}
function isInside(root, candidate) {
  const relative = import_node_path6.default.relative(root, candidate);
  return relative.length === 0 || !relative.startsWith("..") && !import_node_path6.default.isAbsolute(relative);
}
function isNotFoundError3(error) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}
var import_promises6, import_node_path6, UnsafeMutationError;
var init_mutation = __esm({
  "src/main/sync/mutation.ts"() {
    import_promises6 = require("node:fs/promises");
    import_node_path6 = __toESM(require("node:path"));
    UnsafeMutationError = class extends Error {
      constructor(message, absolutePath) {
        super(message);
        this.absolutePath = absolutePath;
        this.name = "UnsafeMutationError";
      }
      absolutePath;
    };
  }
});

// src/main/sync/finalVerification.ts
async function verifyFinalManifestState(manifest, targetRoot, options = {}) {
  const jail = createTargetJail(targetRoot);
  const safePaths = jail.resolveAll(manifest.files.map((file) => file.path));
  if (safePaths.length !== manifest.files.length) {
    throw new Error("Internal error: jail path count mismatch.");
  }
  const issues = [];
  for (const [index, file] of manifest.files.entries()) {
    const safePath = safePaths[index];
    if (options.skipPaths?.has(safePath.relativePath)) {
      continue;
    }
    try {
      await assertContainedMutationPath(jail.targetRoot, safePath.absolutePath);
      const fileStat = await (0, import_promises7.stat)(safePath.absolutePath);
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
        message: error instanceof Error ? error.message : String(error)
      });
    }
  }
  if (issues.length > 0) {
    throw new FinalVerificationError(issues);
  }
}
var import_promises7, FinalVerificationError;
var init_finalVerification = __esm({
  "src/main/sync/finalVerification.ts"() {
    import_promises7 = require("node:fs/promises");
    init_hash();
    init_pathJail();
    init_mutation();
    FinalVerificationError = class extends Error {
      constructor(issues) {
        super(
          `Final verification failed for ${issues.length} file(s):
` + issues.map((issue) => `  - ${issue.path}: ${issue.message}`).join("\n")
        );
        this.issues = issues;
        this.name = "FinalVerificationError";
      }
      issues;
    };
  }
});

// src/main/sync/syncEngine.ts
var syncEngine_exports = {};
__export(syncEngine_exports, {
  readInstanceState: () => readInstanceState,
  saveInstanceState: () => saveInstanceState,
  syncInstance: () => syncInstance
});
async function syncInstance(options) {
  const { manifest } = options;
  options.onStage?.("plan", "\u041F\u043B\u0430\u043D\u0438\u0440\u043E\u0432\u0430\u043D\u0438\u0435 \u0438\u0437\u043C\u0435\u043D\u0435\u043D\u0438\u0439 \u0441\u0431\u043E\u0440\u043A\u0438");
  const plan = await buildPlan({ manifest, gameDir: options.gameDir });
  const rawManifestSha = (0, import_node_crypto3.createHash)("sha512").update(options.manifestRaw, "utf8").digest("hex");
  const downloadEntries = plan.entries.filter(
    (entry) => entry.action === "download_install" || entry.action === "download_seed" || entry.action === "backup_replace"
  );
  let resolvedCache = /* @__PURE__ */ new Map();
  let cacheHits = 0;
  let downloads = 0;
  if (downloadEntries.length > 0) {
    options.onStage?.("download", `\u0417\u0430\u0433\u0440\u0443\u0437\u043A\u0430 \u0444\u0430\u0439\u043B\u043E\u0432: ${downloadEntries.length}`);
    const result = await ensureFilesInVerifiedCache({
      cacheRoot: options.cacheRoot,
      requests: downloadEntries.map((entry) => ({
        path: entry.path,
        url: entry.url,
        sha512: entry.expectedSha512,
        sizeBytes: entry.expectedSizeBytes
      })),
      downloader: options.downloader,
      signal: options.signal,
      onDownloadProgress: options.onDownloadProgress
    });
    resolvedCache = result.resolved;
    cacheHits = result.cacheHits;
    downloads = result.downloads;
  }
  const jail = createTargetJail(plan.targetRoot);
  const transaction = await createTransaction(plan);
  const changedFiles = [];
  const quarantinedFiles = [];
  try {
    options.onStage?.("apply", "\u041F\u0440\u0438\u043C\u0435\u043D\u0435\u043D\u0438\u0435 \u0438\u0437\u043C\u0435\u043D\u0435\u043D\u0438\u0439");
    for (const entry of plan.entries) {
      if (entry.action !== "quarantine_mod") continue;
      const to = entry.quarantinePath;
      await quarantineFile({ jail, fromRelativePath: entry.path, toRelativePath: to });
      quarantinedFiles.push(entry.path);
      await recordQuarantine(transaction, entry.path, to);
      await recordOperation(transaction, "quarantine_mod", entry.path);
    }
    for (const entry of plan.entries) {
      if (entry.action !== "backup_replace") continue;
      const backup = await backupFileForReplace({
        jail,
        transactionId: transaction.transactionId,
        sourceRelativePath: entry.path
      });
      await recordBackup(transaction, entry.path, backup.backupRelativePath);
      await recordOperation(transaction, "backup", entry.path);
    }
    for (const entry of plan.entries) {
      if (entry.action === "download_install" || entry.action === "backup_replace") {
        const cachePath = resolvedCache.get(entry.path);
        if (!cachePath) throw new Error(`No verified cache entry for ${entry.path}`);
        await copyVerifiedFileIntoPlace({ jail, sourceAbsolutePath: cachePath, targetRelativePath: entry.path });
        changedFiles.push(entry.path);
        await recordOperation(transaction, entry.action, entry.path);
      } else if (entry.action === "download_seed") {
        const cachePath = resolvedCache.get(entry.path);
        if (!cachePath) throw new Error(`No verified cache entry for ${entry.path}`);
        const exists = await fileExists(jail.resolve(entry.path).absolutePath);
        if (!exists) {
          await copyVerifiedFileIntoPlace({ jail, sourceAbsolutePath: cachePath, targetRelativePath: entry.path });
          changedFiles.push(entry.path);
          await recordOperation(transaction, "download_seed", entry.path);
        }
      }
    }
    options.onStage?.("verify", "\u041F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 \u0443\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D\u043D\u044B\u0445 \u0444\u0430\u0439\u043B\u043E\u0432");
    const keepLocalPaths = new Set(plan.entries.filter((entry) => entry.action === "keep_local").map((entry) => entry.path));
    await verifyFinalManifestState(manifest, plan.targetRoot, { skipPaths: keepLocalPaths });
    await markTransaction(transaction, "completed");
  } catch (error) {
    await markTransaction(transaction, "failed", error).catch(() => void 0);
    try {
      for (const backup of [...transaction.journal.backupRecords].reverse()) {
        await restoreBackup({ jail, backupRelativePath: backup.backupPath, targetRelativePath: backup.path });
      }
      for (const record of [...transaction.journal.quarantineRecords].reverse()) {
        await quarantineFile({ jail, fromRelativePath: record.to, toRelativePath: record.from });
      }
      await markTransaction(transaction, "rolled_back");
    } catch (rollbackError) {
      await markTransaction(transaction, "failed", rollbackError).catch(() => void 0);
    }
    throw error;
  }
  const state = {
    packId: manifest.pack.id,
    packVersion: manifest.pack.version,
    minecraftVersion: manifest.pack.minecraftVersion,
    loaderType: manifest.pack.loader.type,
    loaderVersion: manifest.pack.loader.version,
    versionId: options.versionId,
    javaMajor: manifest.pack.javaMajor,
    manifestSha512: rawManifestSha,
    appliedAt: (/* @__PURE__ */ new Date()).toISOString(),
    disabledFiles: quarantinedFiles
  };
  await saveInstanceState(plan.targetRoot, state);
  return {
    plan,
    changedFiles,
    quarantinedFiles,
    cacheHits,
    downloads,
    state
  };
}
async function readInstanceState(gameDir) {
  try {
    const raw = await (0, import_promises8.readFile)(import_node_path7.default.join(gameDir, STATE_FILE), "utf8");
    const parsed = JSON.parse(raw);
    if (typeof parsed.packId !== "string" || typeof parsed.packVersion !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}
async function saveInstanceState(gameDir, state) {
  await (0, import_promises8.mkdir)(gameDir, { recursive: true });
  await (0, import_promises8.writeFile)(import_node_path7.default.join(gameDir, STATE_FILE), `${JSON.stringify(state, null, 2)}
`, "utf8");
}
async function fileExists(absolutePath) {
  try {
    const fileStat = await (0, import_promises9.stat)(absolutePath);
    return fileStat.isFile();
  } catch {
    return false;
  }
}
var import_promises8, import_node_crypto3, import_promises9, import_node_path7, STATE_FILE;
var init_syncEngine = __esm({
  "src/main/sync/syncEngine.ts"() {
    import_promises8 = require("node:fs/promises");
    import_node_crypto3 = require("node:crypto");
    import_promises9 = require("node:fs/promises");
    import_node_path7 = __toESM(require("node:path"));
    init_pathJail();
    init_planner();
    init_verifiedCache();
    init_transaction();
    init_mutation();
    init_finalVerification();
    STATE_FILE = "state.json";
  }
});

// src/main/minecraft/gameLauncher.ts
var gameLauncher_exports = {};
__export(gameLauncher_exports, {
  launchGame: () => launchGame
});
function launchGame(options) {
  const minMemory = options.minMemoryMb ?? Math.min(options.maxMemoryMb, 1024);
  const promise = (0, import_core2.launch)({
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
    spawn: import_node_child_process.spawn
  });
  return promise.then((proc) => {
    const watcher = (0, import_core2.createMinecraftProcessWatcher)(proc);
    return { process: proc, watcher, pid: proc.pid ?? 0 };
  });
}
var import_node_child_process, import_core2;
var init_gameLauncher = __esm({
  "src/main/minecraft/gameLauncher.ts"() {
    import_node_child_process = require("node:child_process");
    import_core2 = require("@xmcl/core");
  }
});

// scripts/smoke-entry.ts
var smoke_entry_exports = {};
__export(smoke_entry_exports, {
  runSmoke: () => runSmoke
});
module.exports = __toCommonJS(smoke_entry_exports);
async function runSmoke(options) {
  const path8 = await import("node:path");
  const { mkdir: mkdir6, readFile: readFile2, rm: rm4, writeFile: writeFile4 } = await import("node:fs/promises");
  const { createHash: createHash4 } = await import("node:crypto");
  const { ensureJava: ensureJava2 } = await Promise.resolve().then(() => (init_javaManager(), javaManager_exports));
  const { ensureGameReady: ensureGameReady2 } = await Promise.resolve().then(() => (init_gameInstaller(), gameInstaller_exports));
  const { syncInstance: syncInstance2 } = await Promise.resolve().then(() => (init_syncEngine(), syncEngine_exports));
  const { launchGame: launchGame2 } = await Promise.resolve().then(() => (init_gameLauncher(), gameLauncher_exports));
  const gameDir = path8.join(options.root, "instances", "smoke", "game");
  await mkdir6(gameDir, { recursive: true });
  const log = options.log;
  log("[1/4] \u0417\u0430\u0433\u0440\u0443\u0437\u043A\u0430 Java 21 \u0438\u0437 \u043E\u0444\u0438\u0446\u0438\u0430\u043B\u044C\u043D\u043E\u0433\u043E runtime Mojang\u2026");
  const java = await ensureJava2({
    javaDir: path8.join(options.root, "java"),
    requiredMajor: 21,
    onProgress: (message, percent) => log(`      ${message}${percent !== void 0 ? ` ${percent}%` : ""}`)
  });
  log(`      Java \u0433\u043E\u0442\u043E\u0432\u0430: ${java.javaPath} (${java.version})`);
  log("[2/4] \u0423\u0441\u0442\u0430\u043D\u043E\u0432\u043A\u0430 Minecraft 1.21.1 + Fabric 0.16.9\u2026");
  const { versionId } = await ensureGameReady2({
    minecraftDir: path8.join(options.root, "minecraft"),
    minecraftVersion: "1.21.1",
    loaderType: "fabric",
    loaderVersion: "0.16.9",
    javaPath: java.javaPath,
    onProgress: (message, percent) => log(`      ${message}${percent !== void 0 ? ` ${percent}%` : ""}`)
  });
  log(`      \u0412\u0435\u0440\u0441\u0438\u044F \u0433\u043E\u0442\u043E\u0432\u0430: ${versionId}`);
  log("[3/4] \u0421\u0438\u043D\u0445\u0440\u043E\u043D\u0438\u0437\u0430\u0446\u0438\u044F \u0444\u0430\u0439\u043B\u043E\u0432 \u0441\u0431\u043E\u0440\u043A\u0438 (\u0440\u0435\u0430\u043B\u044C\u043D\u0430\u044F https-\u0437\u0430\u0433\u0440\u0443\u0437\u043A\u0430 + SHA-512)\u2026");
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
      recommendedRamMb: 4096
    },
    files: [
      {
        path: "config/smoke-test.md",
        sha512: createHash4("sha512").update(buffer).digest("hex"),
        sizeBytes: buffer.length,
        url,
        policy: "enforce"
      }
    ]
  };
  await syncInstance2({
    gameDir,
    manifestRaw: JSON.stringify(manifest),
    manifest,
    cacheRoot: path8.join(options.root, "cache"),
    versionId,
    onStage: (stage, message) => log(`      ${stage}: ${message}`)
  });
  const synced = await readFile2(path8.join(gameDir, "config", "smoke-test.md"), "utf8");
  if (synced.length !== buffer.length) throw new Error("Synced content size mismatch");
  log(`      \u0424\u0430\u0439\u043B config/smoke-test.md \u0443\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D (${buffer.length} \u0431\u0430\u0439\u0442, SHA-512 \u043F\u0440\u043E\u0432\u0435\u0440\u0435\u043D)`);
  await rm4(path8.join(gameDir, "config", "smoke-test.md"), { force: true });
  if (options.skipLaunch) {
    log("[4/4] \u0417\u0430\u043F\u0443\u0441\u043A \u0438\u0433\u0440\u044B \u043F\u0440\u043E\u043F\u0443\u0449\u0435\u043D (KROFN_SMOKE_NO_LAUNCH=1).");
    return { javaPath: java.javaPath, versionId, gameDir, synced: true };
  }
  log("[4/4] \u0417\u0430\u043F\u0443\u0441\u043A Minecraft (\u043E\u043A\u043D\u043E \u0438\u0433\u0440\u044B \u043F\u043E\u044F\u0432\u0438\u0442\u0441\u044F \u043D\u0430 \u043A\u043E\u0440\u043E\u0442\u043A\u043E\u0435 \u0432\u0440\u0435\u043C\u044F)\u2026");
  const launched = await launchGame2({
    minecraftDir: path8.join(options.root, "minecraft"),
    gameDir,
    versionId,
    javaPath: java.javaPath,
    profile: { name: "KrofneSmokeTest", id: "00000000-0000-3000-8000-000000000001" },
    maxMemoryMb: 2048
  });
  log(`      \u041F\u0440\u043E\u0446\u0435\u0441\u0441 \u0437\u0430\u043F\u0443\u0449\u0435\u043D, pid=${launched.pid}. \u041E\u0436\u0438\u0434\u0430\u043D\u0438\u0435 \u043E\u043A\u043D\u0430 \u0438\u0433\u0440\u044B (\u0434\u043E 4 \u043C\u0438\u043D\u0443\u0442)\u2026`);
  await new Promise((resolve, reject) => {
    let settled = false;
    launched.watcher.on("minecraft-window-ready", () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    });
    launched.watcher.on("minecraft-exit", (event) => {
      if (!settled) {
        settled = true;
        reject(new Error(`\u0418\u0433\u0440\u0430 \u0437\u0430\u0432\u0435\u0440\u0448\u0438\u043B\u0430\u0441\u044C \u0434\u043E \u043F\u043E\u044F\u0432\u043B\u0435\u043D\u0438\u044F \u043E\u043A\u043D\u0430: \u043A\u043E\u0434 ${event.code}. Crash report: ${event.crashReportLocation}`));
      }
    });
    launched.watcher.on("error", (error) => {
      if (!settled) {
        settled = true;
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
    setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error("\u041E\u043A\u043D\u043E \u0438\u0433\u0440\u044B \u043D\u0435 \u0437\u0430\u0444\u0438\u043A\u0441\u0438\u0440\u043E\u0432\u0430\u043D\u043E \u0437\u0430 4 \u043C\u0438\u043D\u0443\u0442\u044B"));
      }
    }, 24e4).unref();
  });
  log("      Minecraft \u0437\u0430\u043F\u0443\u0449\u0435\u043D \u2014 \u043E\u043A\u043D\u043E \u0433\u043E\u0442\u043E\u0432\u043E. \u0417\u0430\u043A\u0440\u044B\u0432\u0430\u0435\u043C \u043F\u0440\u043E\u0446\u0435\u0441\u0441\u2026");
  launched.process.kill();
  await new Promise((resolve) => {
    launched.process.once("exit", () => resolve());
    setTimeout(resolve, 15e3).unref();
  });
  log("      \u041F\u0440\u043E\u0446\u0435\u0441\u0441 \u0438\u0433\u0440\u044B \u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u043E \u0437\u0430\u0432\u0435\u0440\u0448\u0451\u043D.");
  void writeFile4;
  return { javaPath: java.javaPath, versionId, gameDir, synced: true };
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  runSmoke
});
